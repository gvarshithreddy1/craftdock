import { config } from '../config.js';
import type { ModDownloadableVersion, ModSearchItem, SearchQuery } from './types.js';

const BASE = 'https://api.spiget.org/v2';

function headers(): Record<string, string> {
  return { 'User-Agent': config.userAgent, Accept: 'application/json' };
}

interface SpigetResource {
  id: number;
  name: string;
  tag: string;
  downloads: number;
  external?: boolean;
  premium?: boolean;
  file?: { type?: string; externalUrl?: string };
  icon?: { url?: string };
  version?: { id?: number };
}

export async function searchSpigot(q: SearchQuery): Promise<ModSearchItem[]> {
  const limit = q.limit ?? 20;
  const page = Math.floor((q.offset ?? 0) / limit) + 1;
  const endpoint = q.query?.trim()
    ? `${BASE}/search/resources/${encodeURIComponent(q.query.trim())}?size=${limit}&page=${page}&sort=-downloads`
    : `${BASE}/resources/free?size=${limit}&page=${page}&sort=-downloads`;

  const res = await fetch(endpoint, { headers: headers() });
  if (res.status === 404) return [];
  if (!res.ok) {
    throw new Error(`SpigotMC/Spiget search failed (${res.status}): ${await res.text()}`);
  }
  const items = (await res.json()) as SpigetResource[];

  return items
    .filter((r) => !r.premium)
    .map((r) => ({
      source: 'spigot',
      externalId: String(r.id),
      slug: `spigot-${r.id}`,
      name: r.name,
      summary: r.tag || '',
      author: 'SpigotMC',
      downloads: r.downloads || 0,
      iconUrl: r.icon?.url ? `https://www.spigotmc.org/${r.icon.url}` : null,
      pageUrl: `https://www.spigotmc.org/resources/${r.id}/`,
      side: 'server',
      categories: ['plugin'],
    }));
}

export async function getSpigotLatestVersion(resourceId: string): Promise<ModDownloadableVersion> {
  const res = await fetch(`${BASE}/resources/${encodeURIComponent(resourceId)}`, {
    headers: headers(),
  });
  if (!res.ok) {
    throw new Error(`SpigotMC lookup failed (${res.status}) for resource ${resourceId}`);
  }
  const r = (await res.json()) as SpigetResource;
  if (r.premium) {
    throw new Error(`"${r.name}" is a paid SpigotMC resource and cannot be auto-downloaded.`);
  }

  let versionNumber = String(r.version?.id || 'latest');
  if (r.version?.id) {
    const vRes = await fetch(
      `${BASE}/resources/${encodeURIComponent(resourceId)}/versions/${r.version.id}`,
      { headers: headers() }
    );
    if (vRes.ok) {
      const vData = (await vRes.json()) as { name?: string };
      if (vData.name) versionNumber = vData.name;
    }
  }

  const safeName = r.name.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  const downloadUrl =
    r.external && r.file?.externalUrl && r.file.externalUrl.endsWith('.jar')
      ? r.file.externalUrl
      : `${BASE}/resources/${encodeURIComponent(resourceId)}/download`;

  return {
    source: 'spigot',
    externalId: String(r.id),
    slug: `spigot-${r.id}`,
    name: r.name,
    versionId: String(r.version?.id || 'latest'),
    versionNumber,
    fileName: `${safeName || `spigot-${r.id}`}-${versionNumber}.jar`,
    downloadUrl,
    iconUrl: r.icon?.url ? `https://www.spigotmc.org/${r.icon.url}` : null,
    side: 'server',
    dependencies: [],
  };
}
