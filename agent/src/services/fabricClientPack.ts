import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import type { InstalledModRow, ServerRow } from '../db.js';
import { releaseCache } from '../utils/cache.js';
import { buildZipBuffer, readZipTextEntry, type ZipInputEntry } from '../utils/zip.js';
import { getAutoModpackClientModsDir } from './automodpack.js';

const META_TTL_MS = 60 * 60 * 1000; // 1 hour

export interface FabricClientPackInfo {
  loaderVersion: string;
  minRequiredLoader: string | null;
  profileId: string;
  fileName: string;
  includesAutoModpack: boolean;
}

function compareSemver(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : 0));
  const pb = b.split(/[.-]/).map((x) => (/^\d+$/.test(x) ? Number(x) : 0));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function extractMinVersionFromConstraint(constraint: unknown): string | null {
  const values: string[] = [];
  if (typeof constraint === 'string') {
    values.push(constraint);
  } else if (Array.isArray(constraint)) {
    for (const item of constraint) {
      if (typeof item === 'string') values.push(item);
    }
  }

  let highest: string | null = null;
  for (const expr of values) {
    const matches = expr.matchAll(/(?:>=|\^|~|=)?\s*(\d+\.\d+(?:\.\d+)?)/g);
    for (const m of matches) {
      const ver = m[1];
      if (!highest || compareSemver(ver, highest) > 0) {
        highest = ver;
      }
    }
  }
  return highest;
}

/**
 * Inspects fabric.mod.json across installed server & client-only mods to find
 * the highest minimum fabricloader version required.
 */
export function detectMinFabricLoaderFromMods(serverDir: string): string | null {
  const dirs = [path.join(serverDir, 'mods'), getAutoModpackClientModsDir(serverDir)];
  let highest: string | null = null;

  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    let files: string[];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.jar'));
    } catch {
      continue;
    }

    for (const file of files) {
      const jsonText = readZipTextEntry(path.join(dir, file), 'fabric.mod.json');
      if (!jsonText) continue;
      try {
        const parsed = JSON.parse(jsonText) as { depends?: Record<string, unknown> };
        const req = extractMinVersionFromConstraint(parsed.depends?.fabricloader);
        if (req && (!highest || compareSemver(req, highest) > 0)) {
          highest = req;
        }
      } catch {
        // ignore invalid json
      }
    }
  }

  return highest;
}

/**
 * Reads the actual Fabric Loader version the server last booted with from logs/latest.log.
 */
export function detectRunningFabricLoaderFromLogs(serverDir: string): string | null {
  const logPath = path.join(serverDir, 'logs', 'latest.log');
  if (!fs.existsSync(logPath)) return null;
  try {
    const text = fs.readFileSync(logPath, 'utf8');
    const matches = [...text.matchAll(/Loading Minecraft [^\r\n]+ with Fabric Loader ([0-9.]+)/gi)];
    if (matches.length > 0) {
      return matches[matches.length - 1][1];
    }
  } catch {
    // ignore read errors
  }
  return null;
}

export async function fetchLatestFabricLoaderVersion(mcVersion: string): Promise<string | null> {
  const cacheKey = `fabric_loader_latest:${mcVersion}`;
  const cached = releaseCache.get(cacheKey) as string | null | undefined;
  if (cached !== undefined) return cached;

  try {
    const res = await fetch(
      `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}`,
      { headers: { 'User-Agent': config.userAgent } }
    );
    if (!res.ok) throw new Error(`Fabric Meta API error (${res.status})`);
    const list = (await res.json()) as Array<{ loader: { version: string; stable: boolean } }>;
    const stable = list.find((item) => item.loader?.stable)?.loader?.version || list[0]?.loader?.version || null;
    releaseCache.set(cacheKey, stable, META_TTL_MS);
    return stable;
  } catch {
    return null;
  }
}

export async function fetchFabricProfileJson(
  mcVersion: string,
  loaderVersion: string
): Promise<Record<string, unknown>> {
  const cacheKey = `fabric_profile_json:${mcVersion}:${loaderVersion}`;
  const cached = releaseCache.get(cacheKey) as Record<string, unknown> | undefined;
  if (cached) return cached;

  const url = `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`;
  const res = await fetch(url, { headers: { 'User-Agent': config.userAgent } });
  if (!res.ok) {
    throw new Error(`Could not fetch Fabric profile JSON (${res.status}) for ${mcVersion} / ${loaderVersion}`);
  }
  const profile = (await res.json()) as Record<string, unknown>;
  releaseCache.set(cacheKey, profile, META_TTL_MS);
  return profile;
}

function slugifyFileName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'craftdock-server'
  );
}

export async function resolveFabricClientPackInfo(
  server: ServerRow,
  serverDir: string,
  hasAutoModpack: boolean
): Promise<FabricClientPackInfo | null> {
  if (server.loader !== 'fabric') return null;

  const minRequiredLoader = detectMinFabricLoaderFromMods(serverDir);
  const runningLoader = detectRunningFabricLoaderFromLogs(serverDir);
  const latestLoader = await fetchLatestFabricLoaderVersion(server.mc_version);

  // Pick the highest version among running server loader, required mod loader, and latest stable loader
  let loaderVersion = runningLoader || latestLoader || minRequiredLoader || '0.20.1';
  if (minRequiredLoader && compareSemver(minRequiredLoader, loaderVersion) > 0) {
    loaderVersion = latestLoader && compareSemver(latestLoader, minRequiredLoader) >= 0
      ? latestLoader
      : minRequiredLoader;
  }

  const profileId = `fabric-loader-${loaderVersion}-${server.mc_version}`;
  const fileName = `${slugifyFileName(server.name)}-fabric-${server.mc_version}-client-pack.zip`;

  return {
    loaderVersion,
    minRequiredLoader,
    profileId,
    fileName,
    includesAutoModpack: Boolean(server.automodpack_enabled && hasAutoModpack),
  };
}

export async function buildFabricClientPackZip(opts: {
  server: ServerRow;
  serverDir: string;
  connectAddress: string;
  certificateFingerprint: string | null;
  verifiedConnect: boolean;
  installedAutoModpack: InstalledModRow | null;
  fallbackAutoModpackDownload: {
    fileName: string;
    versionNumber: string;
    downloadUrl: string;
  } | null;
}): Promise<{ fileName: string; buffer: Buffer }> {
  const {
    server,
    serverDir,
    connectAddress,
    certificateFingerprint,
    verifiedConnect,
    installedAutoModpack,
    fallbackAutoModpackDownload,
  } = opts;

  const info = await resolveFabricClientPackInfo(
    server,
    serverDir,
    Boolean(installedAutoModpack || fallbackAutoModpackDownload)
  );
  if (!info) {
    throw new Error('Client pack download is currently available for Fabric servers only.');
  }

  const profileJson = await fetchFabricProfileJson(server.mc_version, info.loaderVersion);
  const profileId =
    typeof profileJson.id === 'string' && profileJson.id.trim()
      ? profileJson.id.trim()
      : info.profileId;

  const tlauncherAdditional = {
    activateSkinCapeForUserVersion: true,
    skipHashsumValidation: false,
    tlauncherVersion: 0,
    source: 'local_version_repo',
    jar: server.mc_version,
    skinVersion: false,
  };

  const entries: ZipInputEntry[] = [
    {
      name: `versions/${profileId}/${profileId}.json`,
      data: Buffer.from(JSON.stringify(profileJson, null, 2) + '\n', 'utf8'),
      compress: true,
    },
    {
      name: `versions/${profileId}/TLauncherAdditional.json`,
      data: Buffer.from(JSON.stringify(tlauncherAdditional, null, 2) + '\n', 'utf8'),
      compress: true,
    },
  ];

  // Bundle the exact matching AutoModpack jar into mods/
  let bundledAmpFile: string | null = null;
  if (server.automodpack_enabled) {
    if (installedAutoModpack && fs.existsSync(installedAutoModpack.install_path)) {
      bundledAmpFile = installedAutoModpack.file_name;
      entries.push({
        name: `mods/${installedAutoModpack.file_name}`,
        data: fs.readFileSync(installedAutoModpack.install_path),
        compress: false,
      });
    } else if (fallbackAutoModpackDownload?.downloadUrl) {
      const res = await fetch(fallbackAutoModpackDownload.downloadUrl, {
        headers: { 'User-Agent': config.userAgent },
        redirect: 'follow',
      });
      if (res.ok) {
        const jarBuf = Buffer.from(await res.arrayBuffer());
        bundledAmpFile = fallbackAutoModpackDownload.fileName;
        entries.push({
          name: `mods/${fallbackAutoModpackDownload.fileName}`,
          data: jarBuf,
          compress: false,
        });
      }
    }
  }

  const readmeLines = [
    `CraftDock 1-Click Client Pack — ${server.name}`,
    `============================================================`,
    `Minecraft Version : ${server.mc_version}`,
    `Fabric Loader     : ${info.loaderVersion}`,
    `Launcher Profile  : ${profileId}`,
    bundledAmpFile ? `AutoModpack Mod   : ${bundledAmpFile}` : `AutoModpack Mod   : Not enabled`,
    ``,
    `HOW TO INSTALL (TLauncher & Official Minecraft Launcher)`,
    `------------------------------------------------------------`,
    `1. Extract ALL contents of this .zip directly into your .minecraft folder`,
    `   (it safely merges "versions/" and "mods/" without removing your other files):`,
    `   - Windows : %appdata%\\.minecraft`,
    `   - Linux   : ~/.minecraft`,
    `   - macOS   : ~/Library/Application Support/minecraft`,
    ``,
    `2. Restart TLauncher (or Official Minecraft Launcher).`,
    ``,
    `3. In the Version dropdown, select:`,
    `   ${profileId}`,
    ``,
    `4. Launch Minecraft, open Multiplayer -> Direct Connection (or Add Server),`,
    `   and connect to:`,
    `   ${connectAddress}`,
    ``,
  ];

  if (verifiedConnect) {
    readmeLines.push(
      `   (AutoModpack v5 fingerprint is already embedded in the address above —`,
      `    no manual certificate verification required!)`
    );
  } else if (certificateFingerprint) {
    readmeLines.push(
      `5. On your very first join, Minecraft will show "Certificate Verification".`,
      `   Paste this one-time fingerprint and click Verify:`,
      `   ${certificateFingerprint}`
    );
  }

  readmeLines.push(
    ``,
    `AutoModpack will automatically download all server mods and reload you into the world.`
  );

  entries.push({
    name: 'README.txt',
    data: Buffer.from(readmeLines.join('\n') + '\n', 'utf8'),
    compress: true,
  });

  return {
    fileName: info.fileName,
    buffer: buildZipBuffer(entries),
  };
}
