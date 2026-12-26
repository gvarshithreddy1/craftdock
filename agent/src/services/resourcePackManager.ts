import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import type { InstalledModRow, ServerRow } from '../db.js';
import { buildZipBuffer, listZipEntryNames, readAllZipEntries, type ZipInputEntry } from '../utils/zip.js';
import { readServerProperties, writeServerProperties } from './configManager.js';

const MODRINTH_BASE = 'https://api.modrinth.com/v2';
const MANIFEST_NAME = 'craftdock-resourcepacks.json';
const MERGED_PACK_NAME = 'craftdock-merged-pack.zip';

export interface CompanionResourcePackEntry {
  modId: string;
  modName: string;
  externalId: string;
  fileName: string;
  url: string;
  sha1: string;
  localFile: string;
  addedAt: string;
}

interface ResourcePackManifest {
  managedByCraftDock: boolean;
  packs: CompanionResourcePackEntry[];
  checkedModIds: string[];
  mergedSha1?: string | null;
}

interface ModrinthVersionRecord {
  id: string;
  version_number: string;
  version_type: string;
  loaders: string[];
  files: Array<{
    url: string;
    filename: string;
    primary: boolean;
    hashes?: { sha1?: string; sha512?: string };
  }>;
  dependencies?: Array<{
    project_id?: string | null;
    dependency_type?: string;
  }>;
}

function getManifestPath(serverDir: string): string {
  return path.join(serverDir, MANIFEST_NAME);
}

function getResourcePacksDir(serverDir: string): string {
  return path.join(serverDir, 'resourcepacks');
}

function loadManifest(serverDir: string): ResourcePackManifest {
  const p = getManifestPath(serverDir);
  if (!fs.existsSync(p)) {
    return { managedByCraftDock: false, packs: [], checkedModIds: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<ResourcePackManifest>;
    return {
      managedByCraftDock: Boolean(parsed.managedByCraftDock),
      packs: Array.isArray(parsed.packs) ? parsed.packs : [],
      checkedModIds: Array.isArray(parsed.checkedModIds) ? parsed.checkedModIds : [],
      mergedSha1: parsed.mergedSha1 ?? null,
    };
  } catch {
    return { managedByCraftDock: false, packs: [], checkedModIds: [] };
  }
}

function saveManifest(serverDir: string, manifest: ResourcePackManifest): void {
  fs.mkdirSync(serverDir, { recursive: true });
  fs.writeFileSync(getManifestPath(serverDir), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
}

function normalizeBaseVersion(v: string): string {
  return v.toLowerCase().replace(/(?:[+-](?:mod|data|dp|rp|resource|fabric|forge|neoforge|quilt))+$/gi, '');
}

/**
 * Returns true if the installed .jar is a datapack-wrapped mod (has data/ + pack.mcmeta,
 * and no assets/ directory of its own — e.g. Guns++, Gamingbarn's Guns, Modern Guns).
 */
export function isDatapackModWithoutAssets(jarPath: string): boolean {
  if (!fs.existsSync(jarPath)) return false;
  const entries = listZipEntryNames(jarPath);
  if (entries.length === 0) return false;

  const hasData = entries.some((e) => e.startsWith('data/'));
  const hasPackMcmeta = entries.includes('pack.mcmeta');
  const hasAssets = entries.some((e) => e.startsWith('assets/') && !e.endsWith('/'));
  return hasData && hasPackMcmeta && !hasAssets;
}

function pickResourcePackFileFromVersion(
  ver: ModrinthVersionRecord
): { url: string; filename: string; sha1: string } | null {
  const zipFiles = ver.files.filter((f) => f.filename.toLowerCase().endsWith('.zip'));
  if (zipFiles.length === 0) return null;

  // If this version is explicitly for the "minecraft" (resourcepack) loader, pick primary zip
  if (ver.loaders.includes('minecraft')) {
    const chosen = zipFiles.find((f) => f.primary) || zipFiles[0];
    return {
      url: chosen.url,
      filename: chosen.filename,
      sha1: chosen.hashes?.sha1 || '',
    };
  }

  // For datapack versions bundling both -dp.zip and -rp.zip, pick the resource pack file
  const rpCandidate = zipFiles.find((f) => {
    const lower = f.filename.toLowerCase();
    const looksLikeRp =
      /(?:[-_.\s]rp(?:\b|\.zip)|resource|texture|assets)/i.test(lower) &&
      !/(?:[-_.\s]dp(?:\b|\.zip)|[-_.\s]data(?:\b|\.zip))/i.test(lower);
    return looksLikeRp;
  });

  if (rpCandidate) {
    return {
      url: rpCandidate.url,
      filename: rpCandidate.filename,
      sha1: rpCandidate.hashes?.sha1 || '',
    };
  }

  return null;
}

async function fetchModrinthVersionsForProject(
  projectId: string,
  mcVersion: string
): Promise<ModrinthVersionRecord[]> {
  const url = new URL(`${MODRINTH_BASE}/project/${encodeURIComponent(projectId)}/version`);
  if (mcVersion) {
    url.searchParams.set('game_versions', JSON.stringify([mcVersion]));
  }
  const res = await fetch(url, { headers: { 'User-Agent': config.userAgent } });
  if (!res.ok) return [];
  return (await res.json()) as ModrinthVersionRecord[];
}

/**
 * Searches Modrinth for a companion resource pack for a Modrinth mod/datapack:
 * 1. Sibling "minecraft" (resourcepack) version on the same project matching version number / MC version
 * 2. Sibling "datapack" version with an attached *-rp.zip / *Resources*.zip file
 * 3. Referenced dependency project whose project_type === 'resourcepack'
 */
async function findModrinthCompanionResourcePack(
  projectId: string,
  mcVersion: string,
  installedVersionNumber: string
): Promise<{ url: string; filename: string; sha1: string } | null> {
  try {
    let versions = await fetchModrinthVersionsForProject(projectId, mcVersion);
    if (versions.length === 0) {
      versions = await fetchModrinthVersionsForProject(projectId, '');
    }

    const targetBase = normalizeBaseVersion(installedVersionNumber);

    // 1. Prefer explicit "minecraft" resourcepack loader versions
    const rpVersions = versions.filter((v) => v.loaders.includes('minecraft'));
    const sortedRp = [
      ...rpVersions.filter((v) => normalizeBaseVersion(v.version_number) === targetBase),
      ...rpVersions.filter((v) => normalizeBaseVersion(v.version_number) !== targetBase),
    ];
    for (const v of sortedRp) {
      const picked = pickResourcePackFileFromVersion(v);
      if (picked) return picked;
    }

    // 2. Next check datapack versions with bundled resource pack zips (e.g. Guns++ 5.7.3)
    const dpVersions = versions.filter((v) => v.loaders.includes('datapack'));
    const sortedDp = [
      ...dpVersions.filter((v) => normalizeBaseVersion(v.version_number) === targetBase),
      ...dpVersions.filter((v) => normalizeBaseVersion(v.version_number) !== targetBase),
    ];
    for (const v of sortedDp) {
      const picked = pickResourcePackFileFromVersion(v);
      if (picked) return picked;
    }

    // 3. Check if the installed version references a separate Modrinth resourcepack dependency
    const matchingModVer = versions.find(
      (v) => v.version_number === installedVersionNumber || normalizeBaseVersion(v.version_number) === targetBase
    );
    const depIds = (matchingModVer?.dependencies || [])
      .map((d) => d.project_id)
      .filter((id): id is string => Boolean(id));

    for (const depId of depIds) {
      try {
        const projRes = await fetch(`${MODRINTH_BASE}/project/${encodeURIComponent(depId)}`, {
          headers: { 'User-Agent': config.userAgent },
        });
        if (!projRes.ok) continue;
        const proj = (await projRes.json()) as { project_type?: string };
        if (proj.project_type !== 'resourcepack') continue;

        const depVers = await fetchModrinthVersionsForProject(depId, mcVersion);
        for (const dv of depVers) {
          const picked = pickResourcePackFileFromVersion(dv);
          if (picked) return picked;
        }
      } catch {
        // ignore individual dependency lookup errors
      }
    }
  } catch {
    // ignore network errors
  }
  return null;
}

function buildPublicMergedPackUrl(serverId: string): string {
  const host = config.publicHost || '127.0.0.1';
  const isDomain = /[a-z]/i.test(host) && host !== 'localhost';
  if (isDomain) {
    return `https://${host}/api/servers/public/${encodeURIComponent(serverId)}/resource-pack`;
  }
  return `http://${host}:${config.port}/api/servers/public/${encodeURIComponent(serverId)}/resource-pack`;
}

function mergeResourcePackZips(zipPaths: string[], outPath: string): string {
  const mergedFiles = new Map<string, Buffer>();
  const langJsonMap = new Map<string, Record<string, unknown>>();
  const modelJsonMap = new Map<string, Record<string, unknown>>();
  let bestPackMcmeta: Buffer | null = null;

  for (const zipPath of zipPaths) {
    if (!fs.existsSync(zipPath)) continue;
    const entries = readAllZipEntries(zipPath);
    for (const entry of entries) {
      const lower = entry.name.toLowerCase();
      if (lower === 'pack.mcmeta') {
        if (!bestPackMcmeta) bestPackMcmeta = entry.data;
        continue;
      }

      // Merge language files cleanly across multiple packs
      if (/^assets\/[^/]+\/lang\/[^/]+\.json$/i.test(entry.name)) {
        try {
          const parsed = JSON.parse(entry.data.toString('utf8')) as Record<string, unknown>;
          const prev = langJsonMap.get(entry.name) || {};
          langJsonMap.set(entry.name, { ...prev, ...parsed });
          continue;
        } catch {
          // fallback to raw overwrite
        }
      }

      // Merge vanilla item model "overrides" arrays (e.g. two packs overriding carrot_on_a_stick.json)
      if (/^assets\/minecraft\/models\/item\/[^/]+\.json$/i.test(entry.name)) {
        try {
          const parsed = JSON.parse(entry.data.toString('utf8')) as Record<string, unknown>;
          const prev = modelJsonMap.get(entry.name);
          if (prev && Array.isArray(prev.overrides) && Array.isArray(parsed.overrides)) {
            const combined = [...prev.overrides, ...parsed.overrides];
            modelJsonMap.set(entry.name, { ...prev, ...parsed, overrides: combined });
          } else {
            modelJsonMap.set(entry.name, parsed);
          }
          continue;
        } catch {
          // fallback to raw overwrite
        }
      }

      mergedFiles.set(entry.name, entry.data);
    }
  }

  for (const [name, obj] of langJsonMap.entries()) {
    mergedFiles.set(name, Buffer.from(JSON.stringify(obj, null, 2), 'utf8'));
  }
  for (const [name, obj] of modelJsonMap.entries()) {
    mergedFiles.set(name, Buffer.from(JSON.stringify(obj, null, 2), 'utf8'));
  }

  const zipEntries: ZipInputEntry[] = [];
  if (bestPackMcmeta) {
    zipEntries.push({ name: 'pack.mcmeta', data: bestPackMcmeta, compress: true });
  } else {
    zipEntries.push({
      name: 'pack.mcmeta',
      data: Buffer.from(
        JSON.stringify({
          pack: { pack_format: 34, description: 'CraftDock Combined Companion Resource Pack' },
        }),
        'utf8'
      ),
      compress: true,
    });
  }

  for (const [name, data] of mergedFiles.entries()) {
    const alreadyCompressed = /\.(png|ogg|jpg|jpeg|webp)$/i.test(name);
    zipEntries.push({ name, data, compress: !alreadyCompressed });
  }

  const buffer = buildZipBuffer(zipEntries);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, buffer);
  return crypto.createHash('sha1').update(buffer).digest('hex');
}

function applyManifestToServerProperties(
  serverId: string,
  serverDir: string,
  manifest: ResourcePackManifest
): void {
  const props = readServerProperties(serverDir);
  const existingUrl = (props['resource-pack'] || '').trim();

  if (manifest.packs.length === 0) {
    if (manifest.managedByCraftDock) {
      writeServerProperties(serverDir, {
        'resource-pack': '',
        'resource-pack-sha1': '',
        'require-resource-pack': false,
      });
      manifest.managedByCraftDock = false;
      manifest.mergedSha1 = null;
      saveManifest(serverDir, manifest);
    }
    return;
  }

  // Don't clobber a manually configured custom resource pack if CraftDock hasn't managed it yet
  if (!manifest.managedByCraftDock && existingUrl.length > 0) {
    return;
  }

  if (manifest.packs.length === 1) {
    const pack = manifest.packs[0];
    writeServerProperties(serverDir, {
      'resource-pack': pack.url,
      'resource-pack-sha1': pack.sha1,
      'require-resource-pack': true,
    });
    manifest.managedByCraftDock = true;
    manifest.mergedSha1 = null;
    saveManifest(serverDir, manifest);
    return;
  }

  // Multiple companion resource packs: merge into one combined pack served by CraftDock
  const rpDir = getResourcePacksDir(serverDir);
  const zipPaths = manifest.packs.map((p) => path.join(rpDir, p.localFile));
  const mergedPath = path.join(rpDir, MERGED_PACK_NAME);
  const sha1 = mergeResourcePackZips(zipPaths, mergedPath);

  writeServerProperties(serverDir, {
    'resource-pack': buildPublicMergedPackUrl(serverId),
    'resource-pack-sha1': sha1,
    'require-resource-pack': true,
  });
  manifest.managedByCraftDock = true;
  manifest.mergedSha1 = sha1;
  saveManifest(serverDir, manifest);
}

/**
 * Checks a newly installed mod for a companion resource pack and auto-links it if found.
 */
export async function attachCompanionResourcePackForMod(
  server: ServerRow,
  serverDir: string,
  mod: InstalledModRow
): Promise<CompanionResourcePackEntry | null> {
  if (mod.is_automodpack || mod.source !== 'modrinth' || !mod.external_id) {
    return null;
  }

  const manifest = loadManifest(serverDir);
  if (!manifest.checkedModIds.includes(mod.id)) {
    manifest.checkedModIds.push(mod.id);
  }

  // Only inspect datapack-style mods (data/ + pack.mcmeta, no assets/) to avoid extra API calls for normal mods
  if (!isDatapackModWithoutAssets(mod.install_path)) {
    saveManifest(serverDir, manifest);
    return null;
  }

  const found = await findModrinthCompanionResourcePack(
    mod.external_id,
    server.mc_version,
    mod.version_number
  );
  if (!found) {
    saveManifest(serverDir, manifest);
    return null;
  }

  // Download a local copy so merging works offline if multiple companion packs are ever added
  const rpDir = getResourcePacksDir(serverDir);
  fs.mkdirSync(rpDir, { recursive: true });
  const safeFileName = path.basename(found.filename).replace(/[^a-zA-Z0-9._()+-]/g, '_');
  const localPath = path.join(rpDir, safeFileName);
  let sha1 = found.sha1;

  try {
    const res = await fetch(found.url, {
      headers: { 'User-Agent': config.userAgent },
      redirect: 'follow',
    });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(localPath, buf);
      if (!sha1) {
        sha1 = crypto.createHash('sha1').update(buf).digest('hex');
      }
    }
  } catch {
    // Even if local cache download fails, direct Modrinth CDN URL still works for single-pack servers
  }

  const entry: CompanionResourcePackEntry = {
    modId: mod.id,
    modName: mod.name,
    externalId: mod.external_id,
    fileName: found.filename,
    url: found.url,
    sha1,
    localFile: safeFileName,
    addedAt: new Date().toISOString(),
  };

  manifest.packs = [...manifest.packs.filter((p) => p.modId !== mod.id), entry];
  saveManifest(serverDir, manifest);
  applyManifestToServerProperties(server.id, serverDir, manifest);
  return entry;
}

/**
 * Removes any companion resource pack linked to an uninstalled mod and updates server.properties.
 */
export function detachCompanionResourcePackForMod(
  serverId: string,
  serverDir: string,
  modId: string
): boolean {
  const manifest = loadManifest(serverDir);
  const removed = manifest.packs.find((p) => p.modId === modId);
  manifest.checkedModIds = manifest.checkedModIds.filter((id) => id !== modId);
  if (!removed) {
    saveManifest(serverDir, manifest);
    return false;
  }

  manifest.packs = manifest.packs.filter((p) => p.modId !== modId);
  const localPath = path.join(getResourcePacksDir(serverDir), removed.localFile);
  if (fs.existsSync(localPath)) {
    try {
      fs.unlinkSync(localPath);
    } catch {
      // ignore
    }
  }
  saveManifest(serverDir, manifest);
  applyManifestToServerProperties(serverId, serverDir, manifest);
  return true;
}

/**
 * Reconciles already-installed mods on a server (e.g. before server start) so any existing
 * datapack-mods automatically get their companion resource packs linked.
 */
export async function reconcileServerResourcePacks(
  server: ServerRow,
  serverDir: string,
  installedMods: InstalledModRow[]
): Promise<CompanionResourcePackEntry[]> {
  const manifest = loadManifest(serverDir);
  const installedIds = new Set(installedMods.map((m) => m.id));

  // Prune any packs for mods that were removed outside CraftDock
  const beforeLen = manifest.packs.length;
  manifest.packs = manifest.packs.filter((p) => installedIds.has(p.modId));
  if (manifest.packs.length !== beforeLen) {
    saveManifest(serverDir, manifest);
    applyManifestToServerProperties(server.id, serverDir, manifest);
  }

  const newlyAttached: CompanionResourcePackEntry[] = [];
  for (const mod of installedMods) {
    if (manifest.checkedModIds.includes(mod.id)) continue;
    const attached = await attachCompanionResourcePackForMod(server, serverDir, mod);
    if (attached) newlyAttached.push(attached);
  }
  return newlyAttached;
}

export function getManagedResourcePacks(serverDir: string): CompanionResourcePackEntry[] {
  return loadManifest(serverDir).packs;
}

export function getMergedResourcePackFile(serverDir: string): { fileName: string; filePath: string } | null {
  const manifest = loadManifest(serverDir);
  if (manifest.packs.length === 0) return null;

  const rpDir = getResourcePacksDir(serverDir);
  if (manifest.packs.length === 1) {
    const p = path.join(rpDir, manifest.packs[0].localFile);
    if (fs.existsSync(p)) {
      return { fileName: manifest.packs[0].fileName, filePath: p };
    }
    return null;
  }

  const mergedPath = path.join(rpDir, MERGED_PACK_NAME);
  if (!fs.existsSync(mergedPath)) {
    const zipPaths = manifest.packs.map((p) => path.join(rpDir, p.localFile));
    mergeResourcePackZips(zipPaths, mergedPath);
  }
  return fs.existsSync(mergedPath)
    ? { fileName: MERGED_PACK_NAME, filePath: mergedPath }
    : null;
}
