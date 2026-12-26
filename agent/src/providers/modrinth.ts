import { config } from '../config.js';
import type { ModSide, ServerLoader } from '../db.js';
import type { ModDownloadableVersion, ModSearchItem, SearchQuery } from './types.js';

const BASE = 'https://api.modrinth.com/v2';

function headers(): Record<string, string> {
  return { 'User-Agent': config.userAgent, Accept: 'application/json' };
}

function resolveSide(clientSide?: string, serverSide?: string): ModSide {
  const c = clientSide || 'required';
  const s = serverSide || 'required';
  if (s === 'unsupported' && c !== 'unsupported') return 'client';
  if (c === 'unsupported' && s !== 'unsupported') return 'server';
  return 'both';
}

export async function searchModrinth(q: SearchQuery): Promise<ModSearchItem[]> {
  const projectType = q.loader === 'paper' ? 'plugin' : 'mod';
  const facets: string[][] = [[`project_type:${projectType}`]];
  if (q.loader) facets.push([`categories:${q.loader}`]);
  if (q.mcVersion) facets.push([`versions:${q.mcVersion}`]);

  const url = new URL(`${BASE}/search`);
  url.searchParams.set('query', q.query || '');
  url.searchParams.set('facets', JSON.stringify(facets));
  url.searchParams.set('limit', String(q.limit ?? 20));
  url.searchParams.set('offset', String(q.offset ?? 0));

  const res = await fetch(url, { headers: headers() });
  if (!res.ok) {
    throw new Error(`Modrinth search failed (${res.status}): ${await res.text()}`);
  }
  const data = (await res.json()) as {
    hits: Array<{
      project_id: string;
      slug: string;
      title: string;
      description: string;
      author: string;
      downloads: number;
      icon_url: string | null;
      client_side?: string;
      server_side?: string;
      categories?: string[];
    }>;
  };

  return data.hits.map((hit) => ({
    source: 'modrinth',
    externalId: hit.project_id,
    slug: hit.slug,
    name: hit.title,
    summary: hit.description,
    author: hit.author,
    downloads: hit.downloads,
    iconUrl: hit.icon_url || null,
    pageUrl: `https://modrinth.com/${projectType}/${hit.slug}`,
    side: resolveSide(hit.client_side, hit.server_side),
    categories: hit.categories || [],
  }));
}

export async function getModrinthLatestVersion(
  projectIdOrSlug: string,
  loader: ServerLoader,
  mcVersion: string,
  opts?: { preferLatestIncludingBeta?: boolean }
): Promise<ModDownloadableVersion> {
  const projRes = await fetch(`${BASE}/project/${encodeURIComponent(projectIdOrSlug)}`, {
    headers: headers(),
  });
  if (!projRes.ok) {
    throw new Error(`Modrinth project lookup failed (${projRes.status}) for ${projectIdOrSlug}`);
  }
  const project = (await projRes.json()) as {
    id: string;
    slug: string;
    title: string;
    icon_url: string | null;
    client_side?: string;
    server_side?: string;
  };

  const verUrl = new URL(`${BASE}/project/${encodeURIComponent(project.id)}/version`);
  const loaders = loader === 'paper' ? ['paper', 'purpur', 'spigot', 'bukkit'] : [loader];
  verUrl.searchParams.set('loaders', JSON.stringify(loaders));
  if (mcVersion) {
    verUrl.searchParams.set('game_versions', JSON.stringify([mcVersion]));
  }

  let verRes = await fetch(verUrl, { headers: headers() });
  if (!verRes.ok) {
    throw new Error(`Modrinth version lookup failed (${verRes.status}) for ${project.slug}`);
  }
  let versions = (await verRes.json()) as Array<{
    id: string;
    version_number: string;
    version_type: string;
    files: Array<{ url: string; filename: string; primary: boolean }>;
    dependencies: Array<{ project_id: string | null; dependency_type: string }>;
  }>;

  // Fallback for plugins (Paper often matches minor versions like 1.21 when running 1.21.4)
  if (versions.length === 0 && loader === 'paper') {
    const fallbackUrl = new URL(`${BASE}/project/${encodeURIComponent(project.id)}/version`);
    fallbackUrl.searchParams.set('loaders', JSON.stringify(loaders));
    verRes = await fetch(fallbackUrl, { headers: headers() });
    if (verRes.ok) {
      versions = (await verRes.json()) as typeof versions;
    }
  }

  if (versions.length === 0) {
    throw new Error(
      `No compatible Modrinth release of "${project.title}" found for ${loader} ${mcVersion}`
    );
  }

  const chosen = opts?.preferLatestIncludingBeta
    ? versions.find((v) => v.version_type === 'release' || v.version_type === 'beta') || versions[0]
    : versions.find((v) => v.version_type === 'release') || versions[0];
  const file = chosen.files.find((f) => f.primary) || chosen.files[0];
  if (!file) {
    throw new Error(`Modrinth version ${chosen.id} has no downloadable file`);
  }

  const deps = (chosen.dependencies || [])
    .filter((d) => d.project_id && d.dependency_type === 'required')
    .map((d) => ({
      source: 'modrinth' as const,
      externalId: d.project_id as string,
      required: true,
    }));

  return {
    source: 'modrinth',
    externalId: project.id,
    slug: project.slug,
    name: project.title,
    versionId: chosen.id,
    versionNumber: chosen.version_number,
    fileName: file.filename,
    downloadUrl: file.url,
    iconUrl: project.icon_url || null,
    side: resolveSide(project.client_side, project.server_side),
    dependencies: deps,
  };
}
