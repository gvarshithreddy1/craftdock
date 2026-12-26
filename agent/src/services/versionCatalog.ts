import { config } from '../config.js';
import type { ServerLoader } from '../db.js';
import { releaseCache } from '../utils/cache.js';

export interface VersionEntry {
  version: string;
  tag?: string;
  autoModpack: boolean;
}

export interface VersionCatalog {
  loader: ServerLoader;
  latest: string;
  versions: VersionEntry[];
}

const CATALOG_TTL_MS = 60 * 60 * 1000; // 1 hour
const FALLBACK_VERSIONS = [
  '26.4.1',
  '26.4',
  '26.3',
  '26.2',
  '26.1.2',
  '26.1.1',
  '26.1',
  '1.21.11',
  '1.21.10',
  '1.21.4',
  '1.21.1',
  '1.20.4',
  '1.20.1',
  '1.19.2',
  '1.18.2',
];

async function fetchAutoModpackGameVersions(): Promise<Set<string>> {
  const cached = releaseCache.get('amp_game_versions') as Set<string> | undefined;
  if (cached) return cached;
  try {
    const res = await fetch('https://api.modrinth.com/v2/project/automodpack', {
      headers: { 'User-Agent': config.userAgent },
    });
    if (res.ok) {
      const data = (await res.json()) as { game_versions?: string[] };
      const set = new Set(data.game_versions || []);
      releaseCache.set('amp_game_versions', set, CATALOG_TTL_MS);
      return set;
    }
  } catch {
    // ignore
  }
  return new Set();
}

async function fetchMojangReleases(): Promise<string[]> {
  const res = await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', {
    headers: { 'User-Agent': config.userAgent },
  });
  if (!res.ok) throw new Error(`Mojang manifest error (${res.status})`);
  const data = (await res.json()) as {
    versions: Array<{ id: string; type: string }>;
  };
  return data.versions.filter((v) => v.type === 'release').map((v) => v.id);
}

async function fetchLoaderVersions(loader: ServerLoader): Promise<string[]> {
  try {
    if (loader === 'fabric') {
      const res = await fetch('https://meta.fabricmc.net/v2/versions/game', {
        headers: { 'User-Agent': config.userAgent },
      });
      if (res.ok) {
        const list = (await res.json()) as Array<{ version: string; stable: boolean }>;
        return list.filter((v) => v.stable).map((v) => v.version);
      }
    }

    if (loader === 'paper') {
      const res = await fetch('https://fill.papermc.io/v3/projects/paper', {
        headers: { 'User-Agent': config.userAgent },
      });
      if (res.ok) {
        const data = (await res.json()) as { versions?: Record<string, string[]> };
        const flat = Object.values(data.versions || {}).flat();
        return flat.filter((v) => !/(rc|pre|snapshot)/i.test(v));
      }
    }

    return await fetchMojangReleases();
  } catch {
    return FALLBACK_VERSIONS;
  }
}

export async function getVersionCatalog(loader: ServerLoader): Promise<VersionCatalog> {
  const cacheKey = `version_catalog_v2:${loader}`;
  const cached = releaseCache.get(cacheKey) as VersionCatalog | undefined;
  if (cached) return cached;

  const [allRaw, ampVersions] = await Promise.all([
    fetchLoaderVersions(loader),
    loader === 'paper' ? Promise.resolve(new Set<string>()) : fetchAutoModpackGameVersions(),
  ]);

  const all = allRaw.length > 0 ? allRaw : FALLBACK_VERSIONS;
  const latest = all[0];

  const versions: VersionEntry[] = all.map((version, idx) => {
    let tag: string | undefined;
    if (idx === 0) tag = 'Latest';
    else if (version === '1.21.1') tag = 'Popular Modded';
    else if (version === '1.20.1') tag = 'Classic Modded';

    return {
      version,
      tag,
      autoModpack: loader !== 'paper' && ampVersions.has(version),
    };
  });

  const catalog: VersionCatalog = {
    loader,
    latest,
    versions,
  };

  releaseCache.set(cacheKey, catalog, CATALOG_TTL_MS);
  return catalog;
}
