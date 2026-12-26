import { config } from '../config.js';
import { getAppSetting, type ServerLoader } from '../db.js';
import type { ModDownloadableVersion, ModSearchItem, SearchQuery } from './types.js';

const BASE = 'https://api.curseforge.com/v1';
const MINECRAFT_GAME_ID = 432;
const MODS_CLASS_ID = 6;
const BUKKIT_PLUGINS_CLASS_ID = 5;

const LOADER_TYPE_MAP: Record<ServerLoader, number> = {
  forge: 1,
  fabric: 4,
  neoforge: 6,
  paper: 0,
};

export function getCurseForgeApiKeyInfo(): { key: string; source: 'db' | 'env' | 'none' } {
  const fromDb = getAppSetting('curseforge_api_key')?.trim();
  if (fromDb) return { key: fromDb, source: 'db' };
  const fromEnv = config.curseforgeApiKey?.trim();
  if (fromEnv) return { key: fromEnv, source: 'env' };
  return { key: '', source: 'none' };
}

export function isCurseForgeConfigured(): boolean {
  return getCurseForgeApiKeyInfo().source !== 'none';
}

export async function verifyCurseForgeApiKey(candidateKey: string): Promise<boolean> {
  const res = await fetch(`${BASE}/games/${MINECRAFT_GAME_ID}`, {
    headers: {
      'x-api-key': candidateKey.trim(),
      Accept: 'application/json',
      'User-Agent': config.userAgent,
    },
  });
  return res.ok;
}

function headers(): Record<string, string> {
  const { key } = getCurseForgeApiKeyInfo();
  if (!key) {
    throw new Error(
      'CurseForge API key is not configured. Add one in Settings → Integrations, or drag-and-drop any .jar file directly.'
    );
  }
  return {
    'x-api-key': key,
    Accept: 'application/json',
    'User-Agent': config.userAgent,
  };
}

export async function searchCurseForge(q: SearchQuery): Promise<ModSearchItem[]> {
  const url = new URL(`${BASE}/mods/search`);
  url.searchParams.set('gameId', String(MINECRAFT_GAME_ID));
  url.searchParams.set(
    'classId',
    String(q.loader === 'paper' ? BUKKIT_PLUGINS_CLASS_ID : MODS_CLASS_ID)
  );
  url.searchParams.set('sortField', '2'); // Popularity
  url.searchParams.set('sortOrder', 'desc');
  url.searchParams.set('pageSize', String(q.limit ?? 20));
  url.searchParams.set('index', String(q.offset ?? 0));
  if (q.query) url.searchParams.set('searchFilter', q.query);
  if (q.mcVersion) url.searchParams.set('gameVersion', q.mcVersion);
  const loaderType = LOADER_TYPE_MAP[q.loader];
  if (loaderType) url.searchParams.set('modLoaderType', String(loaderType));

  const res = await fetch(url, { headers: headers() });
  if (!res.ok) {
    throw new Error(`CurseForge search failed (${res.status}): ${await res.text()}`);
  }
  const body = (await res.json()) as {
    data: Array<{
      id: number;
      slug: string;
      name: string;
      summary: string;
      downloadCount: number;
      authors?: Array<{ name: string }>;
      logo?: { thumbnailUrl?: string; url?: string };
      links?: { websiteUrl?: string };
      categories?: Array<{ name: string }>;
    }>;
  };

  return (body.data || []).map((m) => ({
    source: 'curseforge',
    externalId: String(m.id),
    slug: m.slug,
    name: m.name,
    summary: m.summary || '',
    author: m.authors?.[0]?.name || 'Unknown',
    downloads: m.downloadCount || 0,
    iconUrl: m.logo?.thumbnailUrl || m.logo?.url || null,
    pageUrl: m.links?.websiteUrl || `https://www.curseforge.com/minecraft/mc-mods/${m.slug}`,
    side: q.loader === 'paper' ? 'server' : 'both',
    categories: (m.categories || []).map((c) => c.name),
  }));
}

export async function getCurseForgeLatestVersion(
  modId: string,
  loader: ServerLoader,
  mcVersion: string
): Promise<ModDownloadableVersion> {
  const modRes = await fetch(`${BASE}/mods/${encodeURIComponent(modId)}`, { headers: headers() });
  if (!modRes.ok) {
    throw new Error(`CurseForge mod lookup failed (${modRes.status}) for ${modId}`);
  }
  const modData = ((await modRes.json()) as {
    data: {
      id: number;
      slug: string;
      name: string;
      logo?: { thumbnailUrl?: string; url?: string };
    };
  }).data;

  const filesUrl = new URL(`${BASE}/mods/${encodeURIComponent(modId)}/files`);
  if (mcVersion) filesUrl.searchParams.set('gameVersion', mcVersion);
  const loaderType = LOADER_TYPE_MAP[loader];
  if (loaderType) filesUrl.searchParams.set('modLoaderType', String(loaderType));
  filesUrl.searchParams.set('pageSize', '20');

  const filesRes = await fetch(filesUrl, { headers: headers() });
  if (!filesRes.ok) {
    throw new Error(`CurseForge files lookup failed (${filesRes.status}) for ${modData.name}`);
  }
  const files = ((await filesRes.json()) as {
    data: Array<{
      id: number;
      displayName: string;
      fileName: string;
      releaseType: number;
      downloadUrl: string | null;
      dependencies?: Array<{ modId: number; relationType: number }>;
    }>;
  }).data;

  if (!files || files.length === 0) {
    throw new Error(
      `No compatible CurseForge file for "${modData.name}" on ${loader} ${mcVersion}`
    );
  }

  const chosen = files.find((f) => f.releaseType === 1) || files[0];
  let downloadUrl = chosen.downloadUrl;
  if (!downloadUrl) {
    const urlRes = await fetch(
      `${BASE}/mods/${encodeURIComponent(modId)}/files/${chosen.id}/download-url`,
      { headers: headers() }
    );
    if (urlRes.ok) {
      const urlJson = (await urlRes.json()) as { data?: string };
      downloadUrl = urlJson.data || null;
    }
  }
  if (!downloadUrl) {
    throw new Error(
      `The author of "${modData.name}" disabled third-party API downloads on CurseForge. Download the .jar from CurseForge and drag-and-drop it here, or install from Modrinth.`
    );
  }

  const deps = (chosen.dependencies || [])
    .filter((d) => d.relationType === 3)
    .map((d) => ({
      source: 'curseforge' as const,
      externalId: String(d.modId),
      required: true,
    }));

  return {
    source: 'curseforge',
    externalId: String(modData.id),
    slug: modData.slug,
    name: modData.name,
    versionId: String(chosen.id),
    versionNumber: chosen.displayName,
    fileName: chosen.fileName,
    downloadUrl,
    iconUrl: modData.logo?.thumbnailUrl || modData.logo?.url || null,
    side: loader === 'paper' ? 'server' : 'both',
    dependencies: deps,
  };
}
