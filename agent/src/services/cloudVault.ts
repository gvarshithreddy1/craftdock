import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config.js';
import {
  deleteAppSetting,
  getAppSetting,
  setAppSetting,
  type InstalledModRow,
  type ModSide,
  type ModSource,
  type ServerLoader,
  type ServerRow,
} from '../db.js';
import { getManagedResourcePacks } from './resourcePackManager.js';

const GITHUB_API = 'https://api.github.com';
const HOST_LOCK_STALE_MS = 3 * 60 * 1000; // 3 minutes without heartbeat = stale lock

// Authoritative UTC clock offset derived from GitHub's HTTP `Date` response header.
// Eliminates false lock expirations when a friend's PC or VM has a skewed system clock / timezone.
let githubClockOffsetMs = 0;

function recordGitHubServerClock(res: Response): number {
  const dateHeader = res.headers.get('date');
  if (dateHeader) {
    const serverMs = Date.parse(dateHeader);
    if (Number.isFinite(serverMs)) {
      githubClockOffsetMs = serverMs - Date.now();
      return serverMs;
    }
  }
  return Date.now() + githubClockOffsetMs;
}

function nowAuthoritativeMs(): number {
  return Date.now() + githubClockOffsetMs;
}

function isLoopbackAddress(addr: string | null | undefined): boolean {
  const clean = (addr || '').trim().toLowerCase();
  if (!clean) return true;
  return (
    clean.startsWith('127.') ||
    clean.startsWith('localhost') ||
    clean.startsWith('0.0.0.0') ||
    clean.startsWith('[::1]')
  );
}

export interface CloudVaultConfig {
  configured: boolean;
  repo: string;
  publicAddress: string;
}

export interface CloudRealmModSpec {
  source: ModSource;
  externalId: string;
  slug: string;
  name: string;
  versionNumber: string;
  fileName: string;
  downloadUrl: string;
  side: ModSide;
  isAutoModpack: boolean;
}

export interface CloudActiveHost {
  username: string;
  address: string;
  startedAt: string;
  heartbeatAt: string;
}

export interface CloudRealmState {
  realmId: string;
  name: string;
  loader: ServerLoader;
  mcVersion: string;
  ramMb: number;
  difficulty: string;
  maxPlayers: number;
  motd: string;
  onlineMode: boolean;
  autoModpackEnabled: boolean;
  geminiEnabled: boolean;
  mods: CloudRealmModSpec[];
  resourcePacks: Array<{ fileName: string; url: string; sha1: string }>;
  activeHost: CloudActiveHost | null;
  latestWorldTag: string | null;
  latestWorldUpdatedAt: string | null;
  latestWorldBy: string | null;
  updatedAt: string;
}

export interface CloudRealmSummary extends CloudRealmState {
  hostIsLive: boolean;
}

function getVaultCredentials(): { repo: string; token: string; publicAddress: string } | null {
  const repo = (getAppSetting('cloud_vault_repo') || '').trim();
  const token = (getAppSetting('cloud_vault_token') || '').trim();
  const publicAddress = (getAppSetting('cloud_vault_public_address') || '').trim();
  if (!repo || !token) return null;
  return { repo, token, publicAddress };
}

export function getCloudVaultConfig(): CloudVaultConfig {
  const repo = (getAppSetting('cloud_vault_repo') || '').trim();
  const token = (getAppSetting('cloud_vault_token') || '').trim();
  const publicAddress = (getAppSetting('cloud_vault_public_address') || '').trim();
  return {
    configured: Boolean(repo && token),
    repo,
    publicAddress,
  };
}

function ghHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': config.userAgent,
    ...extra,
  };
}

export async function verifyAndSaveCloudVault(input: {
  repo: string;
  token?: string;
  publicAddress?: string;
}): Promise<CloudVaultConfig> {
  const rawRepo = input.repo.trim();
  const ghUrlMatch = rawRepo.match(/^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
  const cleanRepo = (ghUrlMatch ? ghUrlMatch[1] : rawRepo)
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  if (input.publicAddress !== undefined) {
    setAppSetting('cloud_vault_public_address', input.publicAddress.trim());
  }

  if (!cleanRepo) {
    deleteAppSetting('cloud_vault_repo');
    deleteAppSetting('cloud_vault_token');
    return getCloudVaultConfig();
  }

  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanRepo)) {
    throw new Error(
      'Paste your full GitHub repository link (e.g. https://github.com/yourname/craftdock-sync).'
    );
  }

  const token = (input.token ?? getAppSetting('cloud_vault_token') ?? '').trim();
  if (!token) {
    throw new Error('A GitHub Personal Access Token (with Contents Read/Write) is required.');
  }

  const res = await fetch(`${GITHUB_API}/repos/${cleanRepo}`, {
    headers: ghHeaders(token),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(
      `GitHub rejected repo "${cleanRepo}" (${res.status}): ${body?.message || 'Check repo name and token permissions.'}`
    );
  }

  setAppSetting('cloud_vault_repo', cleanRepo);
  setAppSetting('cloud_vault_token', token);
  return getCloudVaultConfig();
}

/**
 * 1-Click Automated GitHub Setup:
 * Given ONLY a GitHub token, detects the authenticated user, checks if `<user>/craftdock-sync`
 * already exists, creates it as a PRIVATE repo automatically if missing, and saves Cloud Sync config!
 */
export async function autoSetupGitHubCloudVault(input: {
  token: string;
  repoName?: string;
  publicAddress?: string;
}): Promise<{
  config: CloudVaultConfig;
  githubUser: string;
  createdNewRepo: boolean;
  repoUrl: string;
}> {
  const token = input.token.trim();
  if (!token) {
    throw new Error('Paste your GitHub token first.');
  }

  // 1. Verify token & fetch GitHub username
  const userRes = await fetch(`${GITHUB_API}/user`, {
    headers: ghHeaders(token),
  });
  if (!userRes.ok) {
    const body = (await userRes.json().catch(() => null)) as { message?: string } | null;
    throw new Error(
      `GitHub rejected this token (${userRes.status}): ${body?.message || 'Check that you copied the full token.'}`
    );
  }
  const userData = (await userRes.json()) as { login?: string };
  const login = userData.login?.trim();
  if (!login) {
    throw new Error('Could not determine your GitHub username from this token.');
  }

  const cleanName = (input.repoName || 'craftdock-sync')
    .trim()
    .replace(/[^A-Za-z0-9_.-]/g, '-')
    .replace(/^-+|-+$/g, '') || 'craftdock-sync';

  const fullRepo = `${login}/${cleanName}`;
  let createdNewRepo = false;

  // 2. Check if private sync repo already exists
  const checkRes = await fetch(`${GITHUB_API}/repos/${fullRepo}`, {
    headers: ghHeaders(token),
  });

  if (checkRes.status === 404) {
    // 3. Auto-create private repo with initial README commit so Contents API & Releases work immediately
    const createRes = await fetch(`${GITHUB_API}/user/repos`, {
      method: 'POST',
      headers: ghHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        name: cleanName,
        description: 'CraftDock synced Minecraft worlds, mods, and server configs (auto-managed)',
        private: true,
        auto_init: true,
      }),
    });
    if (!createRes.ok) {
      const body = (await createRes.json().catch(() => null)) as { message?: string } | null;
      throw new Error(
        `Could not auto-create private repo "${fullRepo}" (${createRes.status}): ${body?.message || 'Make sure the "repo" scope is checked when creating your token.'}`
      );
    }
    createdNewRepo = true;
  } else if (!checkRes.ok) {
    const body = (await checkRes.json().catch(() => null)) as { message?: string } | null;
    throw new Error(
      `Could not access "${fullRepo}" (${checkRes.status}): ${body?.message || 'Check token permissions.'}`
    );
  }

  setAppSetting('cloud_vault_repo', fullRepo);
  setAppSetting('cloud_vault_token', token);
  if (input.publicAddress !== undefined && input.publicAddress.trim()) {
    setAppSetting('cloud_vault_public_address', input.publicAddress.trim());
  }

  return {
    config: getCloudVaultConfig(),
    githubUser: login,
    createdNewRepo,
    repoUrl: `https://github.com/${fullRepo}`,
  };
}

export function exportVaultInviteCode(): string {
  const creds = getVaultCredentials();
  if (!creds) throw new Error('Configure GitHub Cloud Vault first.');
  const payload = Buffer.from(
    JSON.stringify({ repo: creds.repo, token: creds.token }),
    'utf8'
  ).toString('base64url');
  return `craftdock-vault:${payload}`;
}

export async function importVaultInviteCode(code: string): Promise<CloudVaultConfig> {
  const trimmed = code.trim();
  if (!trimmed.startsWith('craftdock-vault:')) {
    throw new Error('Invalid invite code. Expected a string starting with "craftdock-vault:".');
  }
  const decoded = JSON.parse(
    Buffer.from(trimmed.slice('craftdock-vault:'.length), 'base64url').toString('utf8')
  ) as { repo?: string; token?: string };
  if (!decoded.repo || !decoded.token) {
    throw new Error('Invite code is missing repository or token.');
  }
  return verifyAndSaveCloudVault({ repo: decoded.repo, token: decoded.token });
}

async function readRepoJsonFile<T>(
  repo: string,
  token: string,
  filePath: string
): Promise<{ data: T; sha: string; serverNowMs: number } | null> {
  const res = await fetch(`${GITHUB_API}/repos/${repo}/contents/${filePath}`, {
    headers: ghHeaders(token),
  });
  const serverNowMs = recordGitHubServerClock(res);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`GitHub read error (${res.status}) for ${filePath}`);
  }
  const payload = (await res.json()) as { content: string; sha: string };
  const decoded = Buffer.from(payload.content, 'base64').toString('utf8');
  return { data: JSON.parse(decoded) as T, sha: payload.sha, serverNowMs };
}

async function writeRepoJsonFile(
  repo: string,
  token: string,
  filePath: string,
  data: unknown,
  message: string,
  sha?: string
): Promise<{ ok: boolean; conflict?: boolean }> {
  const body: Record<string, unknown> = {
    message,
    content: Buffer.from(JSON.stringify(data, null, 2) + '\n', 'utf8').toString('base64'),
  };
  if (sha) body.sha = sha;

  const res = await fetch(`${GITHUB_API}/repos/${repo}/contents/${filePath}`, {
    method: 'PUT',
    headers: ghHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  recordGitHubServerClock(res);
  if (res.status === 409) {
    return { ok: false, conflict: true };
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(`GitHub write error (${res.status}): ${err?.message || filePath}`);
  }
  return { ok: true };
}

export function isHostLockLive(
  activeHost: CloudActiveHost | null | undefined,
  referenceNowMs?: number
): boolean {
  if (!activeHost?.heartbeatAt) return false;
  if (isLoopbackAddress(activeHost.address)) return false;
  const beatMs = new Date(activeHost.heartbeatAt).getTime();
  if (!Number.isFinite(beatMs)) return false;
  const nowMs = referenceNowMs ?? nowAuthoritativeMs();
  // Live if heartbeat was within HOST_LOCK_STALE_MS in the past (and not wildly in the future)
  const ageMs = nowMs - beatMs;
  return ageMs < HOST_LOCK_STALE_MS && ageMs > -HOST_LOCK_STALE_MS;
}

export async function listCloudRealms(): Promise<CloudRealmSummary[]> {
  const creds = getVaultCredentials();
  if (!creds) return [];

  const res = await fetch(`${GITHUB_API}/repos/${creds.repo}/contents/realms`, {
    headers: ghHeaders(creds.token),
  });
  recordGitHubServerClock(res);
  if (res.status === 404) return [];
  if (!res.ok) {
    throw new Error(`Could not list Cloud Vault realms (HTTP ${res.status})`);
  }

  const dirs = (await res.json()) as Array<{ name: string; type: string }>;
  const results: CloudRealmSummary[] = [];

  for (const dir of dirs) {
    if (dir.type !== 'dir') continue;
    try {
      const stateFile = await readRepoJsonFile<CloudRealmState>(
        creds.repo,
        creds.token,
        `realms/${dir.name}/state.json`
      );
      if (stateFile) {
        results.push({
          ...stateFile.data,
          hostIsLive: isHostLockLive(stateFile.data.activeHost, stateFile.serverNowMs),
        });
      }
    } catch {
      // skip unreadable realm folder
    }
  }

  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getCloudRealmState(realmId: string): Promise<CloudRealmSummary | null> {
  const creds = getVaultCredentials();
  if (!creds) return null;
  const found = await readRepoJsonFile<CloudRealmState>(
    creds.repo,
    creds.token,
    `realms/${realmId}/state.json`
  );
  if (!found) return null;
  return {
    ...found.data,
    hostIsLive: isHostLockLive(found.data.activeHost, found.serverNowMs),
  };
}

export async function publishRealmToCloud(opts: {
  server: ServerRow;
  serverDir: string;
  installedMods: InstalledModRow[];
  activeHost?: CloudActiveHost | null;
  preserveActiveHost?: boolean;
}): Promise<CloudRealmState> {
  const creds = getVaultCredentials();
  if (!creds) throw new Error('GitHub Cloud Vault is not configured.');

  const filePath = `realms/${opts.server.id}/state.json`;
  const existing = await readRepoJsonFile<CloudRealmState>(creds.repo, creds.token, filePath);

  const nextState: CloudRealmState = {
    realmId: opts.server.id,
    name: opts.server.name,
    loader: opts.server.loader,
    mcVersion: opts.server.mc_version,
    ramMb: opts.server.ram_mb,
    difficulty: opts.server.difficulty,
    maxPlayers: opts.server.max_players,
    motd: opts.server.motd,
    onlineMode: Boolean(opts.server.online_mode),
    autoModpackEnabled: Boolean(opts.server.automodpack_enabled),
    geminiEnabled: Boolean(opts.server.gemini_enabled),
    mods: opts.installedMods
      .filter((m) => Boolean(m.download_url))
      .map((m) => ({
        source: m.source,
        externalId: m.external_id,
        slug: m.slug,
        name: m.name,
        versionNumber: m.version_number,
        fileName: m.file_name,
        downloadUrl: m.download_url,
        side: m.side,
        isAutoModpack: Boolean(m.is_automodpack),
      })),
    resourcePacks: getManagedResourcePacks(opts.serverDir).map((rp) => ({
      fileName: rp.fileName,
      url: rp.url,
      sha1: rp.sha1,
    })),
    activeHost: opts.preserveActiveHost
      ? existing?.data.activeHost ?? null
      : opts.activeHost ?? null,
    latestWorldTag: existing?.data.latestWorldTag ?? null,
    latestWorldUpdatedAt: existing?.data.latestWorldUpdatedAt ?? null,
    latestWorldBy: existing?.data.latestWorldBy ?? null,
    updatedAt: new Date().toISOString(),
  };

  await writeRepoJsonFile(
    creds.repo,
    creds.token,
    filePath,
    nextState,
    `CraftDock: sync realm "${opts.server.name}"`,
    existing?.sha
  );
  return nextState;
}

/**
 * Optimistically acquires the distributed Host Lock for a realm using GitHub SHA concurrency.
 */
export async function acquireCloudHostLock(opts: {
  server: ServerRow;
  serverDir: string;
  installedMods: InstalledModRow[];
  username: string;
  address: string;
}): Promise<{ acquired: boolean; currentHost: CloudActiveHost | null }> {
  const creds = getVaultCredentials();
  if (!creds) return { acquired: true, currentHost: null };

  const filePath = `realms/${opts.server.id}/state.json`;
  const existing = await readRepoJsonFile<CloudRealmState>(creds.repo, creds.token, filePath);
  const serverNowMs = existing?.serverNowMs ?? nowAuthoritativeMs();

  if (existing && isHostLockLive(existing.data.activeHost, serverNowMs)) {
    const holder = existing.data.activeHost!;
    if (holder.username.toLowerCase() !== opts.username.toLowerCase()) {
      return { acquired: false, currentHost: holder };
    }
  }

  // Never advertise a loopback-only address (127.0.0.1 / localhost) as a shared Cloud Sync host
  if (isLoopbackAddress(opts.address)) {
    return { acquired: true, currentHost: null };
  }

  const now = new Date(serverNowMs).toISOString();
  const nextHost: CloudActiveHost = {
    username: opts.username,
    address: opts.address,
    startedAt:
      existing?.data.activeHost &&
      existing.data.activeHost.username.toLowerCase() === opts.username.toLowerCase()
        ? existing.data.activeHost.startedAt
        : now,
    heartbeatAt: now,
  };

  const baseState: CloudRealmState = existing?.data || {
    realmId: opts.server.id,
    name: opts.server.name,
    loader: opts.server.loader,
    mcVersion: opts.server.mc_version,
    ramMb: opts.server.ram_mb,
    difficulty: opts.server.difficulty,
    maxPlayers: opts.server.max_players,
    motd: opts.server.motd,
    onlineMode: Boolean(opts.server.online_mode),
    autoModpackEnabled: Boolean(opts.server.automodpack_enabled),
    geminiEnabled: Boolean(opts.server.gemini_enabled),
    mods: [],
    resourcePacks: [],
    activeHost: null,
    latestWorldTag: null,
    latestWorldUpdatedAt: null,
    latestWorldBy: null,
    updatedAt: now,
  };

  const result = await writeRepoJsonFile(
    creds.repo,
    creds.token,
    filePath,
    { ...baseState, activeHost: nextHost, updatedAt: now },
    `CraftDock: ${opts.username} acquired host lock for ${opts.server.name}`,
    existing?.sha
  );

  if (result.conflict) {
    const latest = await readRepoJsonFile<CloudRealmState>(creds.repo, creds.token, filePath);
    return { acquired: false, currentHost: latest?.data.activeHost || null };
  }

  return { acquired: true, currentHost: nextHost };
}

export async function releaseCloudHostLock(realmId: string, username: string): Promise<void> {
  const creds = getVaultCredentials();
  if (!creds) return;
  const filePath = `realms/${realmId}/state.json`;
  const existing = await readRepoJsonFile<CloudRealmState>(creds.repo, creds.token, filePath);
  if (!existing || !existing.data.activeHost) return;
  if (existing.data.activeHost.username.toLowerCase() !== username.toLowerCase()) return;

  await writeRepoJsonFile(
    creds.repo,
    creds.token,
    filePath,
    { ...existing.data, activeHost: null, updatedAt: new Date().toISOString() },
    `CraftDock: ${username} released host lock`,
    existing.sha
  ).catch(() => {});
}

async function getOrCreateReleaseForRealm(
  repo: string,
  token: string,
  realmId: string,
  realmName: string
): Promise<{ id: number; tag_name: string; upload_url: string; assets: Array<{ id: number; name: string; url: string }> }> {
  const tag = `world-${realmId}`;
  const getRes = await fetch(`${GITHUB_API}/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, {
    headers: ghHeaders(token),
  });
  if (getRes.ok) {
    return (await getRes.json()) as {
      id: number;
      tag_name: string;
      upload_url: string;
      assets: Array<{ id: number; name: string; url: string }>;
    };
  }

  const createRes = await fetch(`${GITHUB_API}/repos/${repo}/releases`, {
    method: 'POST',
    headers: ghHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      tag_name: tag,
      name: `World Sync — ${realmName}`,
      body: `Automated CraftDock synced world snapshot for realm ${realmName} (${realmId}).`,
      draft: false,
      prerelease: false,
    }),
  });
  if (!createRes.ok) {
    const err = (await createRes.json().catch(() => null)) as { message?: string } | null;
    throw new Error(`Could not create GitHub Release for world sync: ${err?.message || createRes.status}`);
  }
  return (await createRes.json()) as {
    id: number;
    tag_name: string;
    upload_url: string;
    assets: Array<{ id: number; name: string; url: string }>;
  };
}

/**
 * Compresses the server's world folders into world.tar.gz and uploads to GitHub Releases.
 */
export async function pushWorldSnapshotToCloud(opts: {
  server: ServerRow;
  serverDir: string;
  username: string;
}): Promise<{ sizeBytes: number; uploadedAt: string }> {
  const creds = getVaultCredentials();
  if (!creds) throw new Error('GitHub Cloud Vault is not configured.');

  const worldDirs = ['world', 'world_nether', 'world_the_end'].filter((d) =>
    fs.existsSync(path.join(opts.serverDir, d))
  );
  if (worldDirs.length === 0) {
    throw new Error('No world directory found to sync yet. Start the server once to generate the world.');
  }

  const tmpArchive = path.join(os.tmpdir(), `craftdock-world-${opts.server.id}-${Date.now()}.tar.gz`);
  try {
    execFileSync('tar', ['-czf', tmpArchive, '-C', opts.serverDir, ...worldDirs], {
      stdio: 'ignore',
    });
    const buf = fs.readFileSync(tmpArchive);

    const release = await getOrCreateReleaseForRealm(
      creds.repo,
      creds.token,
      opts.server.id,
      opts.server.name
    );

    // Replace existing world.tar.gz asset
    const prevAsset = release.assets?.find((a) => a.name === 'world.tar.gz');
    if (prevAsset) {
      await fetch(`${GITHUB_API}/repos/${creds.repo}/releases/assets/${prevAsset.id}`, {
        method: 'DELETE',
        headers: ghHeaders(creds.token),
      }).catch(() => {});
    }

    const uploadBase = release.upload_url.replace(/\{[^}]+\}$/, '');
    const uploadRes = await fetch(`${uploadBase}?name=world.tar.gz`, {
      method: 'POST',
      headers: ghHeaders(creds.token, {
        'Content-Type': 'application/gzip',
        'Content-Length': String(buf.length),
      }),
      body: buf,
    });
    if (!uploadRes.ok) {
      const err = (await uploadRes.json().catch(() => null)) as { message?: string } | null;
      throw new Error(`Failed to upload world snapshot (${uploadRes.status}): ${err?.message || ''}`);
    }

    const uploadedAt = new Date().toISOString();
    const filePath = `realms/${opts.server.id}/state.json`;
    const existing = await readRepoJsonFile<CloudRealmState>(creds.repo, creds.token, filePath);
    if (existing) {
      await writeRepoJsonFile(
        creds.repo,
        creds.token,
        filePath,
        {
          ...existing.data,
          latestWorldTag: release.tag_name,
          latestWorldUpdatedAt: uploadedAt,
          latestWorldBy: opts.username,
          updatedAt: uploadedAt,
        },
        `CraftDock: ${opts.username} uploaded world snapshot`,
        existing.sha
      ).catch(() => {});
    }

    return { sizeBytes: buf.length, uploadedAt };
  } finally {
    try {
      fs.unlinkSync(tmpArchive);
    } catch {
      // ignore
    }
  }
}

/**
 * Downloads the latest world.tar.gz from GitHub Releases and extracts it into serverDir
 * (safely moving any previous local world/ aside first).
 */
export async function pullWorldSnapshotFromCloud(opts: {
  realmId: string;
  serverDir: string;
}): Promise<{ pulled: boolean; sizeBytes: number }> {
  const creds = getVaultCredentials();
  if (!creds) return { pulled: false, sizeBytes: 0 };

  const tag = `world-${opts.realmId}`;
  const getRes = await fetch(`${GITHUB_API}/repos/${creds.repo}/releases/tags/${encodeURIComponent(tag)}`, {
    headers: ghHeaders(creds.token),
  });
  if (getRes.status === 404) return { pulled: false, sizeBytes: 0 };
  if (!getRes.ok) {
    throw new Error(`Could not query Cloud Vault world snapshot (HTTP ${getRes.status})`);
  }

  const release = (await getRes.json()) as {
    assets?: Array<{ id: number; name: string; url: string }>;
  };
  const asset = release.assets?.find((a) => a.name === 'world.tar.gz');
  if (!asset) return { pulled: false, sizeBytes: 0 };

  const dlRes = await fetch(asset.url, {
    headers: ghHeaders(creds.token, { Accept: 'application/octet-stream' }),
    redirect: 'follow',
  });
  if (!dlRes.ok) {
    throw new Error(`Failed to download world snapshot (HTTP ${dlRes.status})`);
  }

  const buf = Buffer.from(await dlRes.arrayBuffer());
  const tmpArchive = path.join(os.tmpdir(), `craftdock-pull-${opts.realmId}-${Date.now()}.tar.gz`);
  try {
    fs.writeFileSync(tmpArchive, buf);
    fs.mkdirSync(opts.serverDir, { recursive: true });

    // Preserve previous local world folder as world.prev before extracting
    const worldPath = path.join(opts.serverDir, 'world');
    const prevPath = path.join(opts.serverDir, 'world.prev');
    if (fs.existsSync(worldPath)) {
      fs.rmSync(prevPath, { recursive: true, force: true });
      fs.renameSync(worldPath, prevPath);
    }

    execFileSync('tar', ['-xzf', tmpArchive, '-C', opts.serverDir], { stdio: 'ignore' });
    return { pulled: true, sizeBytes: buf.length };
  } finally {
    try {
      fs.unlinkSync(tmpArchive);
    } catch {
      // ignore
    }
  }
}
