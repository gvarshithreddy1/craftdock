import type {
  AgentHealth,
  AuthUser,
  BackupItem,
  ClientLaunchState,
  CloudRealmSummary,
  CloudVaultConfig,
  ConfigFileItem,
  InstalledMod,
  IntegrationSettings,
  InviteItem,
  LauncherProfile,
  ModSearchResult,
  ModSide,
  PlayerActionType,
  PlayersSnapshot,
  PublicJoinInfo,
  ServerItem,
  ServerLoader,
  ServerOverview,
  TunnelState,
  VersionCatalog,
} from './types';

const TOKEN_KEY = 'craftdock_auth_token';
const AGENT_URL_KEY = 'craftdock_agent_url';

export function getDefaultAgentUrl(): string {
  const envUrl = import.meta.env.VITE_AGENT_URL as string | undefined;
  if (envUrl && envUrl.trim()) {
    return envUrl.trim().replace(/\/+$/, '');
  }
  const host = typeof window !== 'undefined' ? window.location.hostname || 'localhost' : 'localhost';
  return `http://${host}:4000`;
}

export function getAgentUrl(): string {
  if (typeof window === 'undefined') return getDefaultAgentUrl();
  const custom = localStorage.getItem(AGENT_URL_KEY);
  return (custom && custom.trim() ? custom.trim() : getDefaultAgentUrl()).replace(/\/+$/, '');
}

export function setAgentUrl(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!cleaned) {
    localStorage.removeItem(AGENT_URL_KEY);
  } else {
    localStorage.setItem(AGENT_URL_KEY, cleaned);
  }
}

export function getAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function buildConsoleWsUrl(serverId: string): string {
  const base = getAgentUrl();
  const wsBase = base.replace(/^https:/i, 'wss:').replace(/^http:/i, 'ws:');
  const token = encodeURIComponent(getAuthToken() || '');
  return `${wsBase}/ws/console/${encodeURIComponent(serverId)}?token=${token}`;
}

export function buildClientPackUrl(serverId: string): string {
  return `${getAgentUrl()}/api/servers/public/${encodeURIComponent(serverId)}/client-pack`;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  opts: { auth?: boolean } = { auth: true }
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (opts.auth !== false) {
    const token = getAuthToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }
  if (
    options.body &&
    typeof options.body === 'string' &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${getAgentUrl()}${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // ignore parse errors
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export const api = {
  health: () => request<AgentHealth>('/api/health', {}, { auth: false }),

  versions: (loader: ServerLoader) =>
    request<VersionCatalog>(`/api/versions?loader=${encodeURIComponent(loader)}`, {}, { auth: false }),

  // Auth
  login: (username: string, password: string) =>
    request<{ token: string; user: AuthUser }>(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ username, password }) },
      { auth: false }
    ),

  desktopSession: () =>
    request<{ token: string; user: AuthUser }>(
      '/api/auth/desktop-session',
      { method: 'POST' },
      { auth: false }
    ),

  register: (username: string, password: string, inviteCode: string) =>
    request<{ token: string; user: AuthUser }>(
      '/api/auth/register',
      { method: 'POST', body: JSON.stringify({ username, password, inviteCode }) },
      { auth: false }
    ),

  me: () => request<{ user: AuthUser }>('/api/auth/me'),

  getInvites: () => request<{ invites: InviteItem[]; users: AuthUser[] }>('/api/auth/invites'),

  createInvite: (role: 'friend' | 'admin', maxUses: number) =>
    request<{ code: string; role: 'friend' | 'admin'; maxUses: number; uses: number; createdAt: string }>(
      '/api/auth/invites',
      { method: 'POST', body: JSON.stringify({ role, maxUses }) }
    ),

  // Public join
  publicJoin: (serverId: string) =>
    request<PublicJoinInfo>(`/api/servers/public/${encodeURIComponent(serverId)}/join`, {}, { auth: false }),

  // Servers
  listServers: () => request<{ servers: ServerItem[] }>('/api/servers'),

  createServer: (payload: {
    name: string;
    loader: ServerLoader;
    mcVersion: string;
    ramMb: number;
    onlineMode: boolean;
    difficulty: 'peaceful' | 'easy' | 'normal' | 'hard';
    maxPlayers: number;
    motd: string;
    autoModpackEnabled: boolean;
    geminiEnabled?: boolean;
    starterModSlugs?: string[];
  }) =>
    request<{
      server: ServerItem;
      autoModpackInstalled: boolean;
      autoModpackNote?: string;
      starterWarnings: string[];
    }>('/api/servers', { method: 'POST', body: JSON.stringify(payload) }),

  getServer: (id: string) =>
    request<{ server: ServerItem; mods: InstalledMod[]; joinInfo: PublicJoinInfo }>(
      `/api/servers/${encodeURIComponent(id)}`
    ),

  getServerOverview: (id: string) =>
    request<ServerOverview>(`/api/servers/${encodeURIComponent(id)}/overview`),

  updateServer: (
    id: string,
    payload: Partial<{
      name: string;
      ramMb: number;
      onlineMode: boolean;
      difficulty: 'peaceful' | 'easy' | 'normal' | 'hard';
      maxPlayers: number;
      motd: string;
      autoModpackEnabled: boolean;
      geminiEnabled: boolean;
    }>
  ) =>
    request<{ server: ServerItem }>(`/api/servers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteServer: (id: string) =>
    request<{ ok: boolean }>(`/api/servers/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  startServer: (id: string) =>
    request<{ server: ServerItem }>(`/api/servers/${encodeURIComponent(id)}/start`, { method: 'POST' }),

  stopServer: (id: string) =>
    request<{ server: ServerItem }>(`/api/servers/${encodeURIComponent(id)}/stop`, { method: 'POST' }),

  restartServer: (id: string, createBackupFirst = false) =>
    request<{ server: ServerItem }>(`/api/servers/${encodeURIComponent(id)}/restart`, {
      method: 'POST',
      body: JSON.stringify({ createBackupFirst }),
    }),

  sendCommand: (id: string, command: string) =>
    request<{ output: string }>(`/api/servers/${encodeURIComponent(id)}/command`, {
      method: 'POST',
      body: JSON.stringify({ command }),
    }),

  // Players
  getPlayers: (id: string) =>
    request<PlayersSnapshot>(`/api/servers/${encodeURIComponent(id)}/players`),

  runPlayerAction: (
    id: string,
    action: PlayerActionType,
    params: { player?: string; value?: string; target?: string } = {}
  ) =>
    request<{ ok?: boolean; output?: string; snapshot?: PlayersSnapshot }>(
      `/api/servers/${encodeURIComponent(id)}/players/action`,
      { method: 'POST', body: JSON.stringify({ action, ...params }) }
    ),

  // Backups
  listBackups: (id: string) =>
    request<{ backups: BackupItem[] }>(`/api/servers/${encodeURIComponent(id)}/backups`),

  createBackup: (id: string, label?: string) =>
    request<{ backup: BackupItem }>(`/api/servers/${encodeURIComponent(id)}/backups`, {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),

  restoreBackup: (id: string, backupId: string, createSafetySnapshot = true) =>
    request<{ ok: boolean }>(
      `/api/servers/${encodeURIComponent(id)}/backups/${encodeURIComponent(backupId)}/restore`,
      { method: 'POST', body: JSON.stringify({ createSafetySnapshot }) }
    ),

  deleteBackup: (id: string, backupId: string) =>
    request<{ ok: boolean }>(
      `/api/servers/${encodeURIComponent(id)}/backups/${encodeURIComponent(backupId)}`,
      { method: 'DELETE' }
    ),

  downloadBackup: async (id: string, backupId: string, fileName: string) => {
    const token = getAuthToken();
    const res = await fetch(
      `${getAgentUrl()}/api/servers/${encodeURIComponent(id)}/backups/${encodeURIComponent(backupId)}/download`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} }
    );
    if (!res.ok) throw new Error('Failed to download backup archive');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // Properties & Configs
  getProperties: (id: string) =>
    request<{ properties: Record<string, string> }>(`/api/servers/${encodeURIComponent(id)}/properties`),

  updateProperties: (id: string, properties: Record<string, string | boolean | number>) =>
    request<{ properties: Record<string, string> }>(`/api/servers/${encodeURIComponent(id)}/properties`, {
      method: 'PUT',
      body: JSON.stringify({ properties }),
    }),

  listConfigs: (id: string) =>
    request<{ files: ConfigFileItem[] }>(`/api/servers/${encodeURIComponent(id)}/configs`),

  readConfig: (id: string, filePath: string) =>
    request<{ path: string; content: string }>(
      `/api/servers/${encodeURIComponent(id)}/configs/file?path=${encodeURIComponent(filePath)}`
    ),

  writeConfig: (id: string, filePath: string, content: string) =>
    request<{ ok: boolean }>(`/api/servers/${encodeURIComponent(id)}/configs/file`, {
      method: 'PUT',
      body: JSON.stringify({ path: filePath, content }),
    }),

  // Mods
  searchMods: (params: {
    source: 'all' | 'modrinth' | 'curseforge' | 'hangar' | 'spigot';
    q: string;
    loader: ServerLoader;
    mcVersion: string;
    limit?: number;
  }) => {
    const sp = new URLSearchParams({
      source: params.source,
      q: params.q,
      loader: params.loader,
      mcVersion: params.mcVersion,
      limit: String(params.limit ?? 24),
    });
    return request<ModSearchResult>(`/api/mods/search?${sp.toString()}`);
  },

  listInstalledMods: (serverId: string) =>
    request<{ mods: InstalledMod[] }>(`/api/mods/servers/${encodeURIComponent(serverId)}`),

  installMod: (
    serverId: string,
    payload: {
      source: 'modrinth' | 'curseforge' | 'hangar' | 'spigot';
      externalId: string;
      overrideSide?: ModSide;
      installDependencies?: boolean;
    }
  ) =>
    request<{ installed: InstalledMod[]; warnings: string[] }>(
      `/api/mods/servers/${encodeURIComponent(serverId)}/install`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  installModUrl: (serverId: string, payload: { url: string; side: ModSide; customName?: string }) =>
    request<{ installed: InstalledMod[]; warnings: string[] }>(
      `/api/mods/servers/${encodeURIComponent(serverId)}/install-url`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  uploadModJar: async (serverId: string, file: File, side: ModSide) => {
    const token = getAuthToken();
    const res = await fetch(
      `${getAgentUrl()}/api/mods/servers/${encodeURIComponent(serverId)}/upload`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
          'X-Mod-Side': side,
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: file,
      }
    );
    if (!res.ok) {
      let message = `Upload failed (${res.status})`;
      try {
        const payload = (await res.json()) as { error?: string };
        if (payload?.error) message = payload.error;
      } catch {
        // ignore
      }
      throw new Error(message);
    }
    return (await res.json()) as { installed: InstalledMod[]; warnings: string[] };
  },

  uninstallMod: (serverId: string, modId: string) =>
    request<{ ok: boolean }>(
      `/api/mods/servers/${encodeURIComponent(serverId)}/${encodeURIComponent(modId)}`,
      { method: 'DELETE' }
    ),

  // Settings / Integrations
  getIntegrations: () => request<IntegrationSettings>('/api/settings/integrations'),

  setCurseForgeKey: (apiKey: string) =>
    request<{ configured: boolean; source: string }>('/api/settings/curseforge', {
      method: 'PUT',
      body: JSON.stringify({ apiKey }),
    }),

  setGeminiConfig: (payload: { apiKey?: string; model?: string }) =>
    request<{
      configured: boolean;
      source: string;
      model: string;
      availableModels: Array<{ id: string; label: string; description: string }>;
    }>('/api/settings/gemini', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Built-in Minecraft Launcher & Peer-Hosted Cloud Vault
  getLauncherProfile: () =>
    request<{
      profile: LauncherProfile;
      java: { javaPath: string; version: string; source: string } | null;
      cloudVault: CloudVaultConfig;
      tunnel?: TunnelState;
    }>('/api/launcher/profile'),

  getTunnelStatus: () => request<{ tunnel: TunnelState }>('/api/launcher/tunnel'),

  startTunnel: () => request<{ tunnel: TunnelState }>('/api/launcher/tunnel/start', { method: 'POST' }),

  stopTunnel: () => request<{ tunnel: TunnelState }>('/api/launcher/tunnel/stop', { method: 'POST' }),

  saveTunnelAddress: (publicAddress: string) =>
    request<{ tunnel: TunnelState; cloudVault: CloudVaultConfig }>('/api/launcher/tunnel/address', {
      method: 'PUT',
      body: JSON.stringify({ publicAddress }),
    }),

  saveLauncherProfile: (payload: { username?: string; ramMb?: number }) =>
    request<{ profile: LauncherProfile }>('/api/launcher/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  getLaunchStatus: (serverId: string) =>
    request<{ launch: ClientLaunchState }>(`/api/launcher/status/${encodeURIComponent(serverId)}`),

  playServer: (serverId: string, opts?: { username?: string; autoHost?: boolean }) =>
    request<{
      launch: ClientLaunchState;
      mode: 'joined_peer' | 'hosted_local' | 'joined_local';
      connectAddress: string;
      peerHostName: string | null;
    }>(`/api/launcher/play/${encodeURIComponent(serverId)}`, {
      method: 'POST',
      body: JSON.stringify(opts || {}),
    }),

  stopClient: (serverId: string) =>
    request<{ ok: boolean; launch: ClientLaunchState }>(
      `/api/launcher/stop-client/${encodeURIComponent(serverId)}`,
      { method: 'POST' }
    ),

  getCloudVault: () =>
    request<{ config: CloudVaultConfig; realms: CloudRealmSummary[] }>('/api/launcher/vault'),

  saveCloudVault: (payload: { repo: string; token?: string; publicAddress?: string }) =>
    request<{ config: CloudVaultConfig }>('/api/launcher/vault', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  autoSetupCloudVault: (payload: { token: string; repoName?: string; publicAddress?: string }) =>
    request<{
      config: CloudVaultConfig;
      githubUser: string;
      createdNewRepo: boolean;
      repoUrl: string;
      inviteCode: string;
    }>('/api/launcher/vault/auto-setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createVaultInvite: () =>
    request<{ code: string }>('/api/launcher/vault/invite', { method: 'POST' }),

  joinCloudVault: (code: string) =>
    request<{ config: CloudVaultConfig; realms: CloudRealmSummary[] }>('/api/launcher/vault/join', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  pushVaultRealm: (serverId: string) =>
    request<{ ok: boolean; world: { sizeBytes: number; uploadedAt: string } | null }>(
      `/api/launcher/vault/push/${encodeURIComponent(serverId)}`,
      { method: 'POST' }
    ),

  pullVaultRealm: (serverId: string) =>
    request<{ ok: boolean; pulled: boolean; sizeBytes: number }>(
      `/api/launcher/vault/pull/${encodeURIComponent(serverId)}`,
      { method: 'POST' }
    ),

  handoffVaultRealm: (serverId: string) =>
    request<{ ok: boolean; world: { sizeBytes: number; uploadedAt: string } }>(
      `/api/launcher/vault/handoff/${encodeURIComponent(serverId)}`,
      { method: 'POST' }
    ),

  importCloudRealm: (realmId: string) =>
    request<{ server: ServerItem }>(`/api/launcher/vault/import/${encodeURIComponent(realmId)}`, {
      method: 'POST',
    }),
};
