import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export interface WorldInfo {
  exists: boolean;
  levelName: string;
  spawnX: number;
  spawnY: number;
  spawnZ: number;
  day: number;
  timeOfDay: number; // 0..24000
  isNight: boolean;
  raining: boolean;
  thundering: boolean;
}

/**
 * Minimal zero-dependency Minecraft NBT reader (big-endian gzipped level.dat)
 * extracting Data.{LevelName, SpawnX, SpawnY, SpawnZ, DayTime, raining, thundering}.
 */
function parseNbtRoot(buf: Buffer): Record<string, unknown> {
  let offset = 0;
  const readByte = () => buf.readInt8(offset++);
  const readUShort = () => {
    const v = buf.readUInt16BE(offset);
    offset += 2;
    return v;
  };
  const readShort = () => {
    const v = buf.readInt16BE(offset);
    offset += 2;
    return v;
  };
  const readInt = () => {
    const v = buf.readInt32BE(offset);
    offset += 4;
    return v;
  };
  const readLong = () => {
    const v = buf.readBigInt64BE(offset);
    offset += 8;
    return Number(v);
  };
  const readFloat = () => {
    const v = buf.readFloatBE(offset);
    offset += 4;
    return v;
  };
  const readDouble = () => {
    const v = buf.readDoubleBE(offset);
    offset += 8;
    return v;
  };
  const readString = () => {
    const len = readUShort();
    const s = buf.subarray(offset, offset + len).toString('utf8');
    offset += len;
    return s;
  };

  const readPayload = (tagType: number): unknown => {
    switch (tagType) {
      case 1:
        return readByte();
      case 2:
        return readShort();
      case 3:
        return readInt();
      case 4:
        return readLong();
      case 5:
        return readFloat();
      case 6:
        return readDouble();
      case 7: {
        const len = readInt();
        offset += len;
        return null;
      }
      case 8:
        return readString();
      case 9: {
        const elemType = readByte();
        const len = readInt();
        const arr: unknown[] = [];
        for (let i = 0; i < len; i++) arr.push(readPayload(elemType));
        return arr;
      }
      case 10: {
        const obj: Record<string, unknown> = {};
        while (offset < buf.length) {
          const t = readByte();
          if (t === 0) break;
          const name = readString();
          obj[name] = readPayload(t);
        }
        return obj;
      }
      case 11: {
        const len = readInt();
        const arr: number[] = [];
        for (let i = 0; i < len; i++) arr.push(readInt());
        return arr;
      }
      case 12: {
        const len = readInt();
        offset += len * 8;
        return null;
      }
      default:
        throw new Error(`Unknown NBT tag ${tagType}`);
    }
  };

  const rootType = readByte();
  if (rootType !== 10) return {};
  readString(); // root name
  return readPayload(10) as Record<string, unknown>;
}

export function readWorldInfo(serverDir: string): WorldInfo {
  const fallback: WorldInfo = {
    exists: false,
    levelName: 'world',
    spawnX: 0,
    spawnY: 64,
    spawnZ: 0,
    day: 0,
    timeOfDay: 1000,
    isNight: false,
    raining: false,
    thundering: false,
  };

  const levelDat = path.join(serverDir, 'world', 'level.dat');
  if (!fs.existsSync(levelDat)) return fallback;

  try {
    const raw = fs.readFileSync(levelDat);
    const uncompressed =
      raw[0] === 0x1f && raw[1] === 0x8b ? zlib.gunzipSync(raw) : raw;
    const root = parseNbtRoot(uncompressed);
    const data = (root.Data || root) as Record<string, unknown>;

    // Minecraft 26.x / 1.21.9+ may store spawn under `spawn.pos` int-array OR legacy SpawnX/Y/Z
    const spawnCompound = data.spawn as Record<string, unknown> | undefined;
    const spawnPos = Array.isArray(spawnCompound?.pos) ? (spawnCompound?.pos as number[]) : null;

    const spawnX = spawnPos ? spawnPos[0] : Number(data.SpawnX ?? 0);
    const spawnY = spawnPos ? spawnPos[1] : Number(data.SpawnY ?? 64);
    const spawnZ = spawnPos ? spawnPos[2] : Number(data.SpawnZ ?? 0);

    const dayTime = Math.max(0, Number(data.DayTime ?? 1000));
    const day = Math.floor(dayTime / 24000);
    const timeOfDay = dayTime % 24000;

    return {
      exists: true,
      levelName: String(data.LevelName || 'world'),
      spawnX,
      spawnY,
      spawnZ,
      day,
      timeOfDay,
      isNight: timeOfDay >= 13000 && timeOfDay < 23000,
      raining: Boolean(data.raining),
      thundering: Boolean(data.thundering),
    };
  } catch {
    return fallback;
  }
}
