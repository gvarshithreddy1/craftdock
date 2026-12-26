import fs from 'node:fs';
import zlib from 'node:zlib';

export interface ZipInputEntry {
  name: string;
  data: Buffer;
  /** Store uncompressed (e.g. for already-compressed .jar files) or deflate */
  compress?: boolean;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { dosTime, dosDate };
}

/**
 * Creates a standard PKZIP archive buffer in pure Node.js (zero external deps).
 */
export function buildZipBuffer(entries: ZipInputEntry[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  const { dosTime, dosDate } = dosDateTime(new Date());

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, '').replace(/\\/g, '/');
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const raw = entry.data;
    const crc = crc32(raw);

    const shouldCompress = entry.compress ?? !cleanName.toLowerCase().endsWith('.jar');
    let method = 0;
    let payload = raw;
    if (shouldCompress && raw.length > 0) {
      const deflated = zlib.deflateRawSync(raw, { level: 6 });
      if (deflated.length < raw.length) {
        method = 8;
        payload = deflated;
      }
    }

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirSize = centralParts.reduce((acc, b) => acc + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

/**
 * Lists all entry names in a .jar / .zip file without decompressing entries.
 */
export function listZipEntryNames(filePath: string): string[] {
  const names: string[] = [];
  try {
    const buf = fs.readFileSync(filePath);
    const minPos = Math.max(0, buf.length - 65557);
    let eocdPos = -1;
    for (let i = buf.length - 22; i >= minPos; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos === -1) return names;

    const totalEntries = buf.readUInt16LE(eocdPos + 10);
    let cdOffset = buf.readUInt32LE(eocdPos + 16);

    for (let i = 0; i < totalEntries; i++) {
      if (cdOffset + 46 > buf.length || buf.readUInt32LE(cdOffset) !== 0x02014b50) break;
      const nameLen = buf.readUInt16LE(cdOffset + 28);
      const extraLen = buf.readUInt16LE(cdOffset + 30);
      const commentLen = buf.readUInt16LE(cdOffset + 32);
      names.push(buf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8'));
      cdOffset += 46 + nameLen + extraLen + commentLen;
    }
  } catch {
    // ignore corrupt or unreadable archives
  }
  return names;
}

/**
 * Reads all non-directory entries from a .zip / .jar file.
 */
export function readAllZipEntries(filePath: string): Array<{ name: string; data: Buffer }> {
  const result: Array<{ name: string; data: Buffer }> = [];
  try {
    const buf = fs.readFileSync(filePath);
    const minPos = Math.max(0, buf.length - 65557);
    let eocdPos = -1;
    for (let i = buf.length - 22; i >= minPos; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos === -1) return result;

    const totalEntries = buf.readUInt16LE(eocdPos + 10);
    let cdOffset = buf.readUInt32LE(eocdPos + 16);

    for (let i = 0; i < totalEntries; i++) {
      if (cdOffset + 46 > buf.length || buf.readUInt32LE(cdOffset) !== 0x02014b50) break;
      const method = buf.readUInt16LE(cdOffset + 10);
      const compSize = buf.readUInt32LE(cdOffset + 20);
      const nameLen = buf.readUInt16LE(cdOffset + 28);
      const extraLen = buf.readUInt16LE(cdOffset + 30);
      const commentLen = buf.readUInt16LE(cdOffset + 32);
      const localOffset = buf.readUInt32LE(cdOffset + 42);
      const entryName = buf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');
      cdOffset += 46 + nameLen + extraLen + commentLen;

      if (entryName.endsWith('/')) continue;
      if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) continue;
      const localNameLen = buf.readUInt16LE(localOffset + 26);
      const localExtraLen = buf.readUInt16LE(localOffset + 28);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      if (dataStart + compSize > buf.length) continue;

      const slice = buf.subarray(dataStart, dataStart + compSize);
      if (method === 0) {
        result.push({ name: entryName, data: Buffer.from(slice) });
      } else if (method === 8) {
        result.push({ name: entryName, data: zlib.inflateRawSync(slice) });
      }
    }
  } catch {
    // ignore corrupt or unreadable archives
  }
  return result;
}

/**
 * Extracts a single UTF-8 text entry (e.g. "fabric.mod.json") from a .jar / .zip file.
 */
export function readZipTextEntry(filePath: string, targetName: string): string | null {
  try {
    const buf = fs.readFileSync(filePath);
    // Find End of Central Directory (search backwards from end, up to 65KB comment)
    const minPos = Math.max(0, buf.length - 65557);
    let eocdPos = -1;
    for (let i = buf.length - 22; i >= minPos; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos === -1) return null;

    const totalEntries = buf.readUInt16LE(eocdPos + 10);
    let cdOffset = buf.readUInt32LE(eocdPos + 16);

    for (let i = 0; i < totalEntries; i++) {
      if (cdOffset + 46 > buf.length || buf.readUInt32LE(cdOffset) !== 0x02014b50) break;
      const method = buf.readUInt16LE(cdOffset + 10);
      const compSize = buf.readUInt32LE(cdOffset + 20);
      const nameLen = buf.readUInt16LE(cdOffset + 28);
      const extraLen = buf.readUInt16LE(cdOffset + 30);
      const commentLen = buf.readUInt16LE(cdOffset + 32);
      const localOffset = buf.readUInt32LE(cdOffset + 42);
      const entryName = buf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');

      if (entryName === targetName) {
        if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
          return null;
        }
        const localNameLen = buf.readUInt16LE(localOffset + 26);
        const localExtraLen = buf.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + localNameLen + localExtraLen;
        if (dataStart + compSize > buf.length) return null;
        const slice = buf.subarray(dataStart, dataStart + compSize);
        if (method === 0) return slice.toString('utf8');
        if (method === 8) return zlib.inflateRawSync(slice).toString('utf8');
        return null;
      }

      cdOffset += 46 + nameLen + extraLen + commentLen;
    }
  } catch {
    // ignore corrupt or unreadable jars
  }
  return null;
}
