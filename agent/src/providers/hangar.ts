import { config } from '../config.js';
import type { ModDownloadableVersion, ModSearchItem, SearchQuery } from './types.js';

const BASE = 'https://hangar.papermc.io/api/v1';

function headers(): Record<string, string> {
  return { 'User-Agent': config.userAgent, Accept: 'application/json' };
}

export async function searchHangar(q: SearchQuery): Promise<ModSearchItem[]> {
  const url = new URL(`${BASE}/projects`);
  if (q.query) url.searchParams.set('q', q.query);
  url.searchParams.set('platform', 'PAPER');
  url.searchParams.set('limit', String(q.limit ?? 20));
  url.searchParams.set('offset', String(q.offset ?? 0));
  url.searchParams.set('sort', '-downloads');

  const res = await fetch(url, { headers: headers() });
  if (!res.ok) {
    throw new Error(`Hangar search failed (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as {
    result: Array<{
      name: string;
      namespace: { owner: string; slug: string };
      description: string;
      avatarUrl?: string;
      category?: string;
      stats?: { downloads?: number };
    }>;
  };

  return (data.result || []).map((p) => ({
    source: 'hangar',
    externalId: `${p.namespace.owner}/${p.namespace.slug}`,
    slug: p.namespace.slug,
    name: p.name,
    summary: p.description || '',
    author: p.namespace.owner,
    downloads: p.stats?.downloads || 0,
    iconUrl: p.avatarUrl || null,
    pageUrl: `https://hangar.papermc.io/${p.namespace.owner}/${p.namespace.slug}`,
    side: 'server',
    categories: p.category ? [p.category] : ['plugin'],
  }));
}

export async function getHangarLatestVersion(
  ownerSlashSlug: string,
  mcVersion: string
): Promise<ModDownloadableVersion> {
  const slug = ownerSlashSlug.includes('/') ? ownerSlashSlug.split('/')[1] : ownerSlashSlug;

  const projRes = await fetch(`${BASE}/projects/${encodeURIComponent(slug)}`, {
    headers: headers(),
  });
  if (!projRes.ok) {
    throw new Error(`Hangar project lookup failed (${projRes.status}) for ${slug}`);
  }
  const proj = (await projRes.json()) as {
    name: string;
    namespace: { owner: string; slug: string };
    avatarUrl?: string;
  };

  const verUrl = new URL(`${BASE}/projects/${encodeURIComponent(slug)}/versions`);
  verUrl.searchParams.set('platform', 'PAPER');
  verUrl.searchParams.set('limit', '15');

  const verRes = await fetch(verUrl, { headers: headers() });
  if (!verRes.ok) {
    throw new Error(`Hangar version lookup failed (${verRes.status}) for ${slug}`);
  }
  const verData = (await verRes.json()) as {
    result: Array<{
      id: number;
      name: string;
      platformDependencies?: { PAPER?: string[] };
      downloads?: {
        PAPER?: {
          downloadUrl?: string | null;
          externalUrl?: string | null;
          fileInfo?: { name?: string };
        };
      };
    }>;
  };

  const versions = verData.result || [];
  const matching =
    versions.find((v) =>
      (v.platformDependencies?.PAPER || []).some(
        (dep) => dep === mcVersion || dep.startsWith(mcVersion)
      )
    ) || versions[0];

  const dl = matching?.downloads?.PAPER;
  const downloadUrl = dl?.downloadUrl || dl?.externalUrl;
  if (!matching || !downloadUrl) {
    throw new Error(`No downloadable Paper build found on Hangar for "${proj.name}"`);
  }

  const fileName = dl?.fileInfo?.name || `${proj.namespace.slug}-${matching.name}.jar`;

  return {
    source: 'hangar',
    externalId: `${proj.namespace.owner}/${proj.namespace.slug}`,
    slug: proj.namespace.slug,
    name: proj.name,
    versionId: String(matching.id),
    versionNumber: matching.name,
    fileName,
    downloadUrl,
    iconUrl: proj.avatarUrl || null,
    side: 'server',
    dependencies: [],
  };
}
