import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config.js';
import { getAppSetting, setAppSetting, type InstalledModRow, type ServerRow } from '../db.js';
import { readAllZipEntries } from '../utils/zip.js';
import {
  detectMinFabricLoaderFromMods,
  detectRunningFabricLoaderFromLogs,
  fetchFabricProfileJson,
  fetchLatestFabricLoaderVersion,
} from './fabricClientPack.js';
import { ensureJava21 } from './javaManager.js';
import { getManagedResourcePacks } from './resourcePackManager.js';
import type { CloudRealmState } from './cloudVault.js';

export type ClientLaunchStatus = 'idle' | 'preparing' | 'running' | 'error';

export interface ClientLaunchState {
  serverId: string;
  status: ClientLaunchStatus;
  stage: string;
  detail: string | null;
  progress: number;
  username: string;
  pid: number | null;
  error: string | null;
  updatedAt: string;
}

export interface LauncherProfile {
  username: string;
  uuid: string;
  ramMb: number;
}

interface MojangVersionMeta {
  id: string;
  url: string;
}

interface MojangLibrary {
  name: string;
  url?: string;
  rules?: Array<{
    action: 'allow' | 'disallow';
    os?: { name?: string; arch?: string };
  }>;
  downloads?: {
    artifact?: { path: string; url: string; sha1?: string; size?: number };
    classifiers?: Record<string, { path: string; url: string; sha1?: string }>;
  };
  natives?: Record<string, string>;
}

interface MojangVersionJson {
  id: string;
  mainClass: string;
  assetIndex: { id: string; url: string; sha1?: string };
  downloads: {
    client: { url: string; sha1?: string; size?: number };
  };
  libraries: MojangLibrary[];
  arguments?: {
    game?: Array<string | { rules?: unknown[]; value?: string | string[] }>;
    jvm?: Array<string | { rules?: unknown[]; value?: string | string[] }>;
  };
  minecraftArguments?: string;
}

const launchStates = new Map<string, ClientLaunchState>();
const runningClients = new Map<string, ChildProcess>();

function getCacheRoot(): string {
  return path.join(config.dataDir, 'mc-cache');
}

function getInstancesRoot(): string {
  return path.join(config.dataDir, 'instances');
}

function getExistingDotMinecraftDir(): string {
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || os.homedir(), '.minecraft');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'minecraft');
  }
  return path.join(os.homedir(), '.minecraft');
}

/**
 * Computes standard Minecraft offline UUID (UUID v3 from "OfflinePlayer:<username>").
 */
export function computeOfflineUuid(username: string): string {
  const md5 = crypto.createHash('md5').update(`OfflinePlayer:${username}`, 'utf8').digest();
  md5[6] = (md5[6] & 0x0f) | 0x30; // version 3
  md5[8] = (md5[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = md5.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function getLauncherProfile(): LauncherProfile {
  const username = (getAppSetting('launcher_username') || 'Player').trim() || 'Player';
  const ramMb = Math.max(1024, Math.min(16384, Number(getAppSetting('launcher_ram_mb') || 4096)));
  return {
    username,
    uuid: computeOfflineUuid(username),
    ramMb,
  };
}

export function saveLauncherProfile(patch: { username?: string; ramMb?: number }): LauncherProfile {
  if (patch.username !== undefined) {
    const clean = patch.username.trim().replace(/[^A-Za-z0-9_]/g, '').slice(0, 16);
    if (clean.length < 2) {
      throw new Error('Username must be 2–16 letters, numbers, or underscores.');
    }
    setAppSetting('launcher_username', clean);
  }
  if (patch.ramMb !== undefined) {
    const clamped = Math.max(1024, Math.min(16384, Math.round(patch.ramMb)));
    setAppSetting('launcher_ram_mb', String(clamped));
  }
  return getLauncherProfile();
}

export function getClientLaunchState(serverId: string): ClientLaunchState {
  const existing = launchStates.get(serverId);
  if (existing) return existing;
  const profile = getLauncherProfile();
  return {
    serverId,
    status: 'idle',
    stage: 'Ready to play',
    detail: null,
    progress: 0,
    username: profile.username,
    pid: null,
    error: null,
    updatedAt: new Date().toISOString(),
  };
}

function setLaunchState(
  serverId: string,
  patch: Partial<Omit<ClientLaunchState, 'serverId' | 'updatedAt'>>
): void {
  const prev = getClientLaunchState(serverId);
  launchStates.set(serverId, {
    ...prev,
    ...patch,
    serverId,
    updatedAt: new Date().toISOString(),
  });
}

function getMojangOsName(): 'linux' | 'osx' | 'windows' {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'osx';
  return 'linux';
}

function ruleMatches(rules?: Array<{ action: 'allow' | 'disallow'; os?: { name?: string; arch?: string } }>): boolean {
  if (!rules || rules.length === 0) return true;
  const osName = getMojangOsName();
  const arch = process.arch === 'x64' ? 'x86_64' : process.arch;
  let allowed = false;

  for (const rule of rules) {
    let matches = true;
    if (rule.os?.name && rule.os.name !== osName) matches = false;
    if (rule.os?.arch && !arch.includes(rule.os.arch)) matches = false;
    if (matches) {
      allowed = rule.action === 'allow';
    }
  }
  return allowed;
}

function mavenNameToPath(mavenName: string): string {
  const parts = mavenName.split(':');
  const group = parts[0].replace(/\./g, '/');
  const artifact = parts[1];
  const version = parts[2];
  const classifier = parts[3] ? `-${parts[3]}` : '';
  return `${group}/${artifact}/${version}/${artifact}-${version}${classifier}.jar`;
}

async function ensureCachedFile(
  destPath: string,
  url: string,
  opts?: { sha1?: string; fallbackLocalPath?: string }
): Promise<void> {
  if (fs.existsSync(destPath) && fs.statSync(destPath).size > 0) {
    return;
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });

  // Fast reuse from existing local .minecraft cache if present (saves hundreds of MB on first launch)
  if (opts?.fallbackLocalPath && fs.existsSync(opts.fallbackLocalPath)) {
    try {
      fs.copyFileSync(opts.fallbackLocalPath, destPath);
      return;
    } catch {
      // fall through to download
    }
  }

  const res = await fetch(url, {
    headers: { 'User-Agent': config.userAgent },
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`Failed to download ${path.basename(destPath)} (HTTP ${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const tmpPath = `${destPath}.${process.pid}.${Math.random().toString(36).slice(2, 6)}.part`;
  fs.writeFileSync(tmpPath, buf);
  fs.renameSync(tmpPath, destPath);
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

async function fetchMojangVersionJson(mcVersion: string): Promise<MojangVersionJson> {
  const cacheFile = path.join(getCacheRoot(), 'versions', mcVersion, `${mcVersion}.json`);
  if (fs.existsSync(cacheFile)) {
    return JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as MojangVersionJson;
  }

  const manifestRes = await fetch(
    'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
    { headers: { 'User-Agent': config.userAgent } }
  );
  if (!manifestRes.ok) {
    throw new Error(`Could not fetch Mojang version manifest (${manifestRes.status})`);
  }
  const manifest = (await manifestRes.json()) as { versions: MojangVersionMeta[] };
  const entry = manifest.versions.find((v) => v.id === mcVersion);
  if (!entry) {
    throw new Error(`Minecraft version ${mcVersion} was not found in Mojang's manifest.`);
  }

  const verRes = await fetch(entry.url, { headers: { 'User-Agent': config.userAgent } });
  if (!verRes.ok) {
    throw new Error(`Could not fetch Mojang metadata for ${mcVersion} (${verRes.status})`);
  }
  const verJson = (await verRes.json()) as MojangVersionJson;
  fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify(verJson, null, 2), 'utf8');
  return verJson;
}

async function syncInstanceModsAndPacks(
  server: ServerRow,
  serverDir: string,
  instanceDir: string,
  installedMods: InstalledModRow[],
  cloudState?: CloudRealmState | null,
  onProgress?: (detail: string) => void
): Promise<{ modCount: number; packNames: string[] }> {
  const instanceModsDir = path.join(instanceDir, 'mods');
  fs.mkdirSync(instanceModsDir, { recursive: true });

  const wantedFiles = new Set<string>();
  let modCount = 0;

  if (cloudState && cloudState.mods.length > 0) {
    // Behind-the-scenes cloud sync: download any missing mods from the active realm manifest
    const clientMods = cloudState.mods.filter((m) => {
      if (m.side === 'server') return false;
      if (m.isAutoModpack && !cloudState.autoModpackEnabled) return false;
      return true;
    });
    for (const mod of clientMods) {
      const dest = path.join(instanceModsDir, mod.fileName);
      wantedFiles.add(mod.fileName);
      modCount += 1;
      if (!fs.existsSync(dest) || fs.statSync(dest).size === 0) {
        onProgress?.(`Downloading ${mod.name} (${mod.versionNumber})...`);
        await ensureCachedFile(dest, mod.downloadUrl);
      }
    }
  } else {
    // Sync all client-required mods (both + client); skip AutoModpack unless legacy AutoModpack is enabled
    for (const mod of installedMods) {
      if (mod.side === 'server') continue;
      if (mod.is_automodpack && !server.automodpack_enabled) continue;
      if (!mod.install_path || !fs.existsSync(mod.install_path)) continue;
      const dest = path.join(instanceModsDir, mod.file_name);
      wantedFiles.add(mod.file_name);
      modCount += 1;
      const srcStat = fs.statSync(mod.install_path);
      const needsCopy = !fs.existsSync(dest) || fs.statSync(dest).size !== srcStat.size;
      if (needsCopy) {
        onProgress?.(`Syncing ${mod.name}...`);
        fs.copyFileSync(mod.install_path, dest);
      }
    }
  }

  // Remove stale CraftDock-synced jars no longer on the server
  for (const existing of fs.readdirSync(instanceModsDir)) {
    if (existing.endsWith('.jar') && !wantedFiles.has(existing)) {
      try {
        fs.unlinkSync(path.join(instanceModsDir, existing));
      } catch {
        // ignore
      }
    }
  }

  // Sync managed companion resource packs (e.g. Guns++ 3D models) and pre-enable in options.txt
  const instanceRpDir = path.join(instanceDir, 'resourcepacks');
  const packNames: string[] = [];

  if (cloudState && cloudState.resourcePacks.length > 0) {
    fs.mkdirSync(instanceRpDir, { recursive: true });
    for (const rp of cloudState.resourcePacks) {
      const safeName = path.basename(rp.fileName).replace(/[^a-zA-Z0-9._()+-]/g, '_');
      const dest = path.join(instanceRpDir, safeName);
      if (!fs.existsSync(dest) || fs.statSync(dest).size === 0) {
        onProgress?.(`Downloading resource pack ${rp.fileName}...`);
        await ensureCachedFile(dest, rp.url);
      }
      packNames.push(`file/${safeName}`);
    }
  } else {
    const managedPacks = getManagedResourcePacks(serverDir);
    if (managedPacks.length > 0) {
      fs.mkdirSync(instanceRpDir, { recursive: true });
      for (const rp of managedPacks) {
        const src = path.join(serverDir, 'resourcepacks', rp.localFile);
        if (!fs.existsSync(src)) continue;
        const dest = path.join(instanceRpDir, rp.localFile);
        if (!fs.existsSync(dest) || fs.statSync(dest).size !== fs.statSync(src).size) {
          fs.copyFileSync(src, dest);
        }
        packNames.push(`file/${rp.localFile}`);
      }
    }
  }

  // Ensure companion resource packs are enabled in options.txt so they work immediately
  if (packNames.length > 0) {
    const optionsPath = path.join(instanceDir, 'options.txt');
    let lines: string[] = [];
    if (fs.existsSync(optionsPath)) {
      lines = fs.readFileSync(optionsPath, 'utf8').split(/\r?\n/);
    }
    const rpLineIdx = lines.findIndex((l) => l.startsWith('resourcePacks:'));
    if (rpLineIdx === -1) {
      const list = ['vanilla', 'fabric', ...packNames];
      lines.push(`resourcePacks:${JSON.stringify(list)}`);
    } else {
      try {
        const raw = lines[rpLineIdx].slice('resourcePacks:'.length);
        const current = JSON.parse(raw) as string[];
        let changed = false;
        for (const p of packNames) {
          if (!current.includes(p)) {
            current.push(p);
            changed = true;
          }
        }
        if (changed) {
          lines[rpLineIdx] = `resourcePacks:${JSON.stringify(current)}`;
        }
      } catch {
        // leave user's existing options.txt untouched if malformed
      }
    }
    fs.writeFileSync(optionsPath, lines.join('\n').replace(/\n*$/, '\n'), 'utf8');
  }

  return { modCount, packNames };
}

/**
 * Launches Minecraft directly for a CraftDock server (auto-downloads Java 21, Minecraft JAR,
 * libraries, assets, Fabric Loader, syncs all mods + resource packs, and connects straight to the server!).
 */
export async function launchMinecraftClient(opts: {
  server: ServerRow;
  serverDir: string;
  installedMods: InstalledModRow[];
  cloudState?: CloudRealmState | null;
  connectAddress?: string;
  username?: string;
  ramMb?: number;
}): Promise<ClientLaunchState> {
  const { server, serverDir, installedMods, cloudState } = opts;

  const existingProc = runningClients.get(server.id);
  if (existingProc && !existingProc.killed) {
    return getClientLaunchState(server.id);
  }
  const currentState = getClientLaunchState(server.id);
  if (currentState.status === 'preparing') {
    return currentState;
  }

  const profile = getLauncherProfile();
  const username = (opts.username || profile.username).trim() || 'Player';
  const uuid = computeOfflineUuid(username);
  const ramMb = opts.ramMb || profile.ramMb;
  const connectAddress = opts.connectAddress || `127.0.0.1:${server.port}`;

  setLaunchState(server.id, {
    status: 'preparing',
    stage: 'Preparing Minecraft client...',
    detail: `Player: ${username} · ${server.loader.toUpperCase()} ${server.mc_version}`,
    progress: 4,
    username,
    pid: null,
    error: null,
  });

  // Run async preparation + spawn so the HTTP endpoint returns immediately with 'preparing'
  void (async () => {
    try {
      const cacheRoot = getCacheRoot();
      const dotMc = getExistingDotMinecraftDir();
      const instanceDir = path.join(getInstancesRoot(), server.id);
      const nativesDir = path.join(instanceDir, 'natives');
      fs.mkdirSync(instanceDir, { recursive: true });
      fs.mkdirSync(nativesDir, { recursive: true });

      // 1. Ensure Java 21
      const javaInfo = await ensureJava21((stage, detail, pct) => {
        setLaunchState(server.id, {
          stage,
          detail,
          progress: 5 + Math.round(pct * 0.1),
        });
      });

      // 2. Fetch Mojang version metadata & client JAR
      setLaunchState(server.id, {
        stage: `Resolving Minecraft ${server.mc_version}...`,
        detail: 'Fetching Mojang version manifest',
        progress: 16,
      });
      const verJson = await fetchMojangVersionJson(server.mc_version);

      const clientJarPath = path.join(cacheRoot, 'versions', server.mc_version, `${server.mc_version}.jar`);
      setLaunchState(server.id, {
        stage: `Downloading Minecraft ${server.mc_version}...`,
        detail: `${server.mc_version}.jar`,
        progress: 20,
      });
      await ensureCachedFile(clientJarPath, verJson.downloads.client.url, {
        sha1: verJson.downloads.client.sha1,
        fallbackLocalPath: path.join(dotMc, 'versions', server.mc_version, `${server.mc_version}.jar`),
      });

      // 3. Resolve Fabric Loader profile if Fabric server
      let mainClass = verJson.mainClass;
      const extraJvmArgs: string[] = [];
      const fabricLibs: Array<{ path: string; url: string }> = [];

      if (server.loader === 'fabric') {
        const minReq = detectMinFabricLoaderFromMods(serverDir);
        const runningLoader = detectRunningFabricLoaderFromLogs(serverDir);
        const latestLoader = await fetchLatestFabricLoaderVersion(server.mc_version);
        const loaderVersion = runningLoader || latestLoader || minReq || '0.20.1';

        setLaunchState(server.id, {
          stage: `Preparing Fabric Loader ${loaderVersion}...`,
          detail: `Matching server loader (${server.mc_version})`,
          progress: 26,
        });

        const fabricProfile = (await fetchFabricProfileJson(server.mc_version, loaderVersion)) as {
          mainClass?: string;
          arguments?: { jvm?: string[] };
          libraries?: Array<{ name: string; url?: string }>;
        };
        if (fabricProfile.mainClass) mainClass = fabricProfile.mainClass;
        if (Array.isArray(fabricProfile.arguments?.jvm)) {
          for (const a of fabricProfile.arguments.jvm) {
            if (typeof a === 'string') extraJvmArgs.push(a);
          }
        }
        for (const lib of fabricProfile.libraries || []) {
          const relPath = mavenNameToPath(lib.name);
          const base = (lib.url || 'https://maven.fabricmc.net/').replace(/\/+$/, '');
          fabricLibs.push({ path: relPath, url: `${base}/${relPath}` });
        }
      }

      // 4. Download Mojang + Fabric libraries (deduplicating by group:artifact, Fabric overrides Mojang!)
      const libMap = new Map<string, { relPath: string; url: string; sha1?: string; isNative?: boolean }>();
      const osName = getMojangOsName();

      for (const lib of verJson.libraries) {
        if (!ruleMatches(lib.rules)) continue;
        const coordKey = lib.name.split(':').slice(0, 2).join(':') + (lib.name.split(':')[3] ? ':' + lib.name.split(':')[3] : '');
        if (lib.downloads?.artifact) {
          libMap.set(coordKey, {
            relPath: lib.downloads.artifact.path,
            url: lib.downloads.artifact.url,
            sha1: lib.downloads.artifact.sha1,
          });
        } else {
          const relPath = mavenNameToPath(lib.name);
          const base = (lib.url || 'https://libraries.minecraft.net/').replace(/\/+$/, '');
          libMap.set(coordKey, { relPath, url: `${base}/${relPath}` });
        }

        // Legacy native classifier jars (older MC versions)
        const nativeKey = lib.natives?.[osName]?.replace('${arch}', process.arch === 'x64' ? '64' : '32');
        const nativeInfo = nativeKey ? lib.downloads?.classifiers?.[nativeKey] : undefined;
        if (nativeInfo) {
          libMap.set(`${coordKey}:native`, {
            relPath: nativeInfo.path,
            url: nativeInfo.url,
            sha1: nativeInfo.sha1,
            isNative: true,
          });
        }
      }

      // Fabric libraries take precedence over Mojang libraries (e.g. ASM 9.10.1 vs older ASM)
      for (const fl of fabricLibs) {
        const segs = fl.path.split('/');
        const artifact = segs[segs.length - 3] || fl.path;
        const group = segs.slice(0, segs.length - 3).join('.');
        libMap.set(`${group}:${artifact}`, { relPath: fl.path, url: fl.url });
      }

      const libEntries = Array.from(libMap.values());
      const classpathItems: string[] = [];
      let libsDone = 0;

      setLaunchState(server.id, {
        stage: 'Downloading game & loader libraries...',
        detail: `0 / ${libEntries.length} libraries`,
        progress: 30,
      });

      await runPool(libEntries, 10, async (entry) => {
        const dest = path.join(cacheRoot, 'libraries', entry.relPath);
        await ensureCachedFile(dest, entry.url, {
          sha1: entry.sha1,
          fallbackLocalPath: path.join(dotMc, 'libraries', entry.relPath),
        });
        if (entry.isNative) {
          for (const zEntry of readAllZipEntries(dest)) {
            if (zEntry.name.startsWith('META-INF/') || zEntry.name.endsWith('/')) continue;
            const outNative = path.join(nativesDir, path.basename(zEntry.name));
            if (!fs.existsSync(outNative)) {
              fs.writeFileSync(outNative, zEntry.data);
            }
          }
        } else {
          classpathItems.push(dest);
        }
        libsDone += 1;
        if (libsDone % 5 === 0 || libsDone === libEntries.length) {
          setLaunchState(server.id, {
            stage: 'Downloading game & loader libraries...',
            detail: `${libsDone} / ${libEntries.length} libraries`,
            progress: 30 + Math.round((libsDone / libEntries.length) * 24),
          });
        }
      });

      classpathItems.push(clientJarPath);

      // 5. Download Minecraft Assets (sounds, textures, languages)
      const assetIndexPath = path.join(cacheRoot, 'assets', 'indexes', `${verJson.assetIndex.id}.json`);
      await ensureCachedFile(assetIndexPath, verJson.assetIndex.url, {
        sha1: verJson.assetIndex.sha1,
        fallbackLocalPath: path.join(dotMc, 'assets', 'indexes', `${verJson.assetIndex.id}.json`),
      });

      const assetIndex = JSON.parse(fs.readFileSync(assetIndexPath, 'utf8')) as {
        objects: Record<string, { hash: string; size: number }>;
      };
      const uniqueHashes = Array.from(new Set(Object.values(assetIndex.objects).map((o) => o.hash)));
      const missingHashes = uniqueHashes.filter((h) => {
        const p = path.join(cacheRoot, 'assets', 'objects', h.slice(0, 2), h);
        return !fs.existsSync(p);
      });

      if (missingHashes.length > 0) {
        let assetsDone = 0;
        let lastUpdate = 0;
        setLaunchState(server.id, {
          stage: 'Syncing Minecraft assets (first run)...',
          detail: `0 / ${missingHashes.length} files`,
          progress: 56,
        });

        await runPool(missingHashes, 16, async (hash) => {
          const prefix = hash.slice(0, 2);
          const dest = path.join(cacheRoot, 'assets', 'objects', prefix, hash);
          await ensureCachedFile(dest, `https://resources.download.minecraft.net/${prefix}/${hash}`, {
            fallbackLocalPath: path.join(dotMc, 'assets', 'objects', prefix, hash),
          });
          assetsDone += 1;
          const now = Date.now();
          if (now - lastUpdate >= 200 || assetsDone === missingHashes.length) {
            lastUpdate = now;
            setLaunchState(server.id, {
              stage: 'Syncing Minecraft assets (first run)...',
              detail: `${assetsDone} / ${missingHashes.length} files`,
              progress: 56 + Math.round((assetsDone / missingHashes.length) * 28),
            });
          }
        });
      }

      // 6. Sync server + client mods and companion resource packs behind the scenes (no AutoModpack needed!)
      setLaunchState(server.id, {
        stage: 'Syncing mods & resource packs...',
        detail: `${server.name} instance`,
        progress: 88,
      });
      const { modCount, packNames } = await syncInstanceModsAndPacks(
        server,
        serverDir,
        instanceDir,
        installedMods,
        cloudState,
        (detail) => setLaunchState(server.id, { detail, progress: 91 })
      );

      // 7. Spawn Minecraft Client directly into multiplayer server!
      const cpSep = process.platform === 'win32' ? ';' : ':';
      const jvmArgs: string[] = [
        `-Xms${Math.min(1024, ramMb)}M`,
        `-Xmx${ramMb}M`,
        `-Djava.library.path=${nativesDir}`,
        '-Dminecraft.launcher.brand=CraftDock',
        '-Dminecraft.launcher.version=1.0.0',
        ...extraJvmArgs,
      ];
      if (process.platform === 'darwin') {
        jvmArgs.push('-XstartOnFirstThread');
      }
      jvmArgs.push('-cp', classpathItems.join(cpSep), mainClass);

      const gameArgs: string[] = [
        '--username',
        username,
        '--version',
        `craftdock-${server.loader}-${server.mc_version}`,
        '--gameDir',
        instanceDir,
        '--assetsDir',
        path.join(cacheRoot, 'assets'),
        '--assetIndex',
        verJson.assetIndex.id,
        '--uuid',
        uuid,
        '--accessToken',
        '0',
        '--userType',
        'legacy',
        '--versionType',
        'CraftDock',
      ];

      // Auto-connect straight into the realm if address is provided (MC 1.20+ Quick Play)
      const cleanConnect = connectAddress.split('#')[0].trim();
      if (cleanConnect) {
        gameArgs.push('--quickPlayMultiplayer', cleanConnect);
      }

      setLaunchState(server.id, {
        stage: 'Launching Minecraft...',
        detail: `${modCount} mods${packNames.length ? ` · ${packNames.length} resource pack(s)` : ''} · Connecting to ${cleanConnect}`,
        progress: 96,
      });

      const child = spawn(javaInfo.javaPath, [...jvmArgs, ...gameArgs], {
        cwd: instanceDir,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: false,
      });

      runningClients.set(server.id, child);

      setLaunchState(server.id, {
        status: 'running',
        stage: 'Minecraft is running',
        detail: `Playing as ${username} on ${cleanConnect}`,
        progress: 100,
        pid: child.pid ?? null,
        error: null,
      });

      let lastErrChunk = '';
      child.stderr?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8').trim();
        if (text) lastErrChunk = text.slice(-260);
      });

      child.on('exit', (code) => {
        runningClients.delete(server.id);
        if (code && code !== 0 && code !== 143) {
          setLaunchState(server.id, {
            status: 'error',
            stage: 'Minecraft closed with an error',
            detail: lastErrChunk || `Exit code ${code}`,
            progress: 0,
            pid: null,
            error: lastErrChunk || `Minecraft exited with code ${code}`,
          });
        } else {
          setLaunchState(server.id, {
            status: 'idle',
            stage: 'Ready to play',
            detail: null,
            progress: 0,
            pid: null,
            error: null,
          });
        }
      });

      child.on('error', (err) => {
        runningClients.delete(server.id);
        setLaunchState(server.id, {
          status: 'error',
          stage: 'Failed to launch Minecraft',
          detail: err.message,
          progress: 0,
          pid: null,
          error: err.message,
        });
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLaunchState(server.id, {
        status: 'error',
        stage: 'Launch failed',
        detail: msg,
        progress: 0,
        pid: null,
        error: msg,
      });
    }
  })();

  return getClientLaunchState(server.id);
}

export function stopMinecraftClient(serverId: string): void {
  const proc = runningClients.get(serverId);
  if (proc && !proc.killed) {
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  runningClients.delete(serverId);
  setLaunchState(serverId, {
    status: 'idle',
    stage: 'Ready to play',
    detail: null,
    progress: 0,
    pid: null,
    error: null,
  });
}
