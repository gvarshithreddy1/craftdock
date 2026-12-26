import type { ModSource, ServerLoader } from '../db.js';
import { searchCache } from '../utils/cache.js';
import type { ModDownloadableVersion, ModSearchItem, SearchQuery } from './types.js';
import { getModrinthLatestVersion, searchModrinth } from './modrinth.js';
import {
  getCurseForgeApiKeyInfo,
  getCurseForgeLatestVersion,
  isCurseForgeConfigured,
  searchCurseForge,
  verifyCurseForgeApiKey,
} from './curseforge.js';
import { getHangarLatestVersion, searchHangar } from './hangar.js';
import { getSpigotLatestVersion, searchSpigot } from './spiget.js';

export type ProviderSourceFilter = 'all' | 'modrinth' | 'curseforge' | 'hangar' | 'spigot';

export interface UnifiedSearchResult {
  items: ModSearchItem[];
  providerStatus: Record<string, { ok: boolean; error?: string; configured: boolean }>;
}

const SEARCH_TTL_MS = 90_000;

function normalizeModKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export async function searchMods(
  source: ProviderSourceFilter,
  query: SearchQuery
): Promise<UnifiedSearchResult> {
  const cfConfigured = isCurseForgeConfigured();
  const cacheKey = `${source}:${query.loader}:${query.mcVersion}:${query.query.trim().toLowerCase()}:${query.limit ?? 20}:${cfConfigured ? 1 : 0}`;
  const cached = searchCache.get(cacheKey) as UnifiedSearchResult | undefined;
  if (cached) return cached;

  const targets: Array<'modrinth' | 'curseforge' | 'hangar' | 'spigot'> =
    source === 'all'
      ? query.loader === 'paper'
        ? ['modrinth', 'hangar', 'spigot']
        : ['modrinth', ...(cfConfigured ? (['curseforge'] as const) : [])]
      : [source];

  const providerStatus: UnifiedSearchResult['providerStatus'] = {
    modrinth: { ok: true, configured: true },
    curseforge: { ok: true, configured: cfConfigured },
    hangar: { ok: true, configured: true },
    spigot: { ok: true, configured: true },
  };

  const results = await Promise.all(
    targets.map(async (target) => {
      try {
        if (target === 'modrinth') return await searchModrinth(query);
        if (target === 'curseforge') return await searchCurseForge(query);
        if (target === 'hangar') return await searchHangar(query);
        if (target === 'spigot') return await searchSpigot(query);
        return [];
      } catch (err) {
        providerStatus[target] = {
          ok: false,
          configured: target === 'curseforge' ? cfConfigured : true,
          error: err instanceof Error ? err.message : String(err),
        };
        return [];
      }
    })
  );

  // Deduplicate cross-provider results preferring Modrinth (richer side metadata & open downloads)
  const seen = new Set<string>();
  const deduped: ModSearchItem[] = [];
  const flat = results.flat().sort((a, b) => {
    if (source === 'all') {
      const scoreA = a.downloads * (a.source === 'modrinth' ? 1.1 : 1);
      const scoreB = b.downloads * (b.source === 'modrinth' ? 1.1 : 1);
      return scoreB - scoreA;
    }
    return b.downloads - a.downloads;
  });

  // First pass: register Modrinth names when merging 'all'
  for (const item of flat) {
    const key = normalizeModKey(item.name);
    if (source === 'all' && seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  const out: UnifiedSearchResult = { items: deduped, providerStatus };
  searchCache.set(cacheKey, out, SEARCH_TTL_MS);
  return out;
}

export async function resolveModVersion(
  source: ModSource,
  externalId: string,
  loader: ServerLoader,
  mcVersion: string
): Promise<ModDownloadableVersion> {
  switch (source) {
    case 'modrinth':
      return getModrinthLatestVersion(externalId, loader, mcVersion);
    case 'curseforge':
      return getCurseForgeLatestVersion(externalId, loader, mcVersion);
    case 'hangar':
      return getHangarLatestVersion(externalId, mcVersion);
    case 'spigot':
      return getSpigotLatestVersion(externalId);
    default:
      throw new Error(`Use direct URL or upload installer for source "${source}"`);
  }
}

export { isCurseForgeConfigured, getCurseForgeApiKeyInfo, verifyCurseForgeApiKey };
