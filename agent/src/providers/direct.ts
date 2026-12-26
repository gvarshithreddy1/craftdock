import { config } from '../config.js';
import type { ModSide, ServerLoader } from '../db.js';
import type { ModDownloadableVersion } from './types.js';

const GITHUB_REPO_RE = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)(?:\/releases(?:\/tag\/([^/?#]+))?)?\/?$/i;

export async function resolveDirectOrGitHubUrl(
  inputUrl: string,
  loader: ServerLoader,
  mcVersion: string,
  side: ModSide = 'both',
  customName?: string
): Promise<ModDownloadableVersion> {
  const trimmed = inputUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Please enter a valid https:// URL to a .jar file or GitHub repository.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }

  // GitHub repository or release page -> query GitHub Releases API for the best .jar asset
  const ghMatch = trimmed.match(GITHUB_REPO_RE);
  if (ghMatch && !trimmed.toLowerCase().endsWith('.jar')) {
    const [, owner, rawRepo, tag] = ghMatch;
    const repo = rawRepo.replace(/\.git$/, '');
    const apiUrl = tag
      ? `https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`
      : `https://api.github.com/repos/${owner}/${repo}/releases/latest`;

    const res = await fetch(apiUrl, {
      headers: {
        'User-Agent': config.userAgent,
        Accept: 'application/vnd.github+json',
      },
    });
    if (!res.ok) {
      throw new Error(
        `GitHub release lookup failed (${res.status}) for ${owner}/${repo}. Make sure the repo has a published release with a .jar asset.`
      );
    }
    const release = (await res.json()) as {
      id: number;
      tag_name: string;
      name: string;
      assets: Array<{ name: string; browser_download_url: string }>;
    };

    const jarAssets = (release.assets || []).filter(
      (a) =>
        a.name.toLowerCase().endsWith('.jar') &&
        !/(sources|javadoc|dev|api)\.jar$/i.test(a.name)
    );
    if (jarAssets.length === 0) {
      throw new Error(`No downloadable .jar asset found in GitHub release ${release.tag_name}.`);
    }

    // Prefer an asset matching loader and/or mcVersion
    const scored = jarAssets
      .map((a) => {
        const lower = a.name.toLowerCase();
        let score = 0;
        if (lower.includes(loader)) score += 4;
        if (mcVersion && lower.includes(mcVersion)) score += 3;
        return { asset: a, score };
      })
      .sort((a, b) => b.score - a.score);

    const best = scored[0].asset;
    return {
      source: 'github',
      externalId: `${owner}/${repo}`,
      slug: repo.toLowerCase(),
      name: customName?.trim() || `${repo} (${owner})`,
      versionId: String(release.id),
      versionNumber: release.tag_name || release.name || 'latest',
      fileName: best.name,
      downloadUrl: best.browser_download_url,
      iconUrl: `https://github.com/${owner}.png?size=96`,
      side: loader === 'paper' ? 'server' : side,
      dependencies: [],
    };
  }

  // Direct .jar URL
  const pathSegment = decodeURIComponent(parsed.pathname.split('/').pop() || 'custom-mod.jar');
  const fileName = pathSegment.toLowerCase().endsWith('.jar')
    ? pathSegment
    : `${pathSegment.replace(/[^a-zA-Z0-9._-]+/g, '-') || 'custom-mod'}.jar`;

  const displayName =
    customName?.trim() || fileName.replace(/\.jar$/i, '').replace(/[-_]+/g, ' ');

  return {
    source: 'direct',
    externalId: trimmed,
    slug: fileName.replace(/\.jar$/i, '').toLowerCase(),
    name: displayName,
    versionId: 'direct',
    versionNumber: 'direct',
    fileName,
    downloadUrl: trimmed,
    iconUrl: null,
    side: loader === 'paper' ? 'server' : side,
    dependencies: [],
  };
}
