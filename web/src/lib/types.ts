export type ServerLoader = 'fabric' | 'neoforge' | 'forge' | 'paper';
export type ModSide = 'both' | 'client' | 'server';
export type ModSource =
  | 'modrinth'
  | 'curseforge'
  | 'hangar'
  | 'spigot'
  | 'direct'
  | 'github'
  | 'upload';
export type ServerStatus = 'running' | 'starting' | 'stopped' | 'error';

export interface AuthUser {
  id: string;
  username: string;
  role: 'admin' | 'friend';
  created_at?: string;
}

export interface InviteItem {
  code: string;
  role: 'admin' | 'friend';
  created_by: string;
  max_uses: number;
  uses: number;
  created_at: string;
}

export interface AgentHealth {
  ok: boolean;
  name: string;
  runtimeMode: 'docker' | 'native' | 'mock';
  desktopMode?: boolean;
  publicHost: string;
  providers: {
    modrinth: boolean;
    curseforge: boolean;
    hangar: boolean;
    spigot: boolean;
    directUrl: boolean;
    upload: boolean;
  };
}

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

export interface ServerRuntimeStats {
  status: ServerStatus;
  cpuPercent: number | null;
  memoryMb: number | null;
  memoryLimitMb: number;
  netRxKb: number;
  netTxKb: number;
  tps: number;
  uptimeSeconds: number | null;
}

export interface ServerItem {
  id: string;
  name: string;
  loader: ServerLoader;
  mc_version: string;
  ram_mb: number;
  port: number;
  automodpack_port: number;
  automodpack_enabled: number;
  gemini_enabled?: number;
  online_mode: number;
  difficulty: 'peaceful' | 'easy' | 'normal' | 'hard';
  max_players: number;
  motd: string;
  container_id: string | null;
  has_started: number;
  automodpack_fingerprint: string | null;
  created_by: string;
  created_at: string;
  stats: ServerRuntimeStats;
  modCount: number;
  userModCount: number;
  onlinePlayerCount: number;
  pendingChanges: number;
  bootStage?: string;
  bootDetail?: string | null;
  bootProgress?: number;
  publicAddress: string;
  connectAddress: string;
  verifiedConnect: boolean;
  certificateFingerprint?: string | null;
  autoModpackFingerprintType?: 'amp2' | 'cert' | null;
  autoModpackAddress: string | null;
}

export interface InstalledMod {
  id: string;
  server_id: string;
  source: ModSource;
  external_id: string;
  slug: string;
  name: string;
  version_id: string;
  version_number: string;
  file_name: string;
  download_url: string;
  icon_url: string | null;
  side: ModSide;
  install_path: string;
  is_automodpack: number;
  is_dependency: number;
  installed_at: string;
}

export interface ModSearchItem {
  source: ModSource;
  externalId: string;
  slug: string;
  name: string;
  summary: string;
  author: string;
  downloads: number;
  iconUrl: string | null;
  pageUrl: string;
  side: ModSide;
  categories: string[];
}

export interface ModSearchResult {
  items: ModSearchItem[];
  providerStatus: Record<string, { ok: boolean; error?: string; configured: boolean }>;
}

export type ActivityType = 'join' | 'leave' | 'sync' | 'backup' | 'mod' | 'power' | 'action';

export interface ActivityEvent {
  id: string;
  type: ActivityType;
  text: string;
  ts: string;
}

export interface ConnectionRejection {
  player: string;
  reason: string;
  ts: string;
}

export interface LiveServerState {
  onlinePlayers: string[];
  bootStage: string;
  bootDetail?: string | null;
  bootProgress: number;
  bootStartedAt?: string | null;
  bootError?: string | null;
  recentActivity: ActivityEvent[];
  pendingChanges: number;
  lastRejection: ConnectionRejection | null;
}

export interface MetricPoint {
  ts: number;
  cpu: number;
  memoryMb: number;
  netRxKb: number;
  netTxKb: number;
  tps: number;
}

export interface WorldInfo {
  exists: boolean;
  levelName: string;
  spawnX: number;
  spawnY: number;
  spawnZ: number;
  day: number;
  timeOfDay: number;
  isNight: boolean;
  raining: boolean;
  thundering: boolean;
}

export interface BackupItem {
  id: string;
  server_id: string;
  label: string;
  file_name: string;
  size_bytes: number;
  includes_mods: number;
  created_by: string;
  created_at: string;
}

export interface AutoModpackDownload {
  fileName: string;
  versionNumber: string;
  downloadUrl: string;
}

export interface FabricClientPackInfo {
  loaderVersion: string;
  minRequiredLoader: string | null;
  profileId: string;
  fileName: string;
  includesAutoModpack: boolean;
}

export interface ServerOverview {
  server: ServerItem;
  live: LiveServerState;
  lastBackup: BackupItem | null;
  syncedModCount: number;
  whitelistEnabled: boolean;
  metricsHistory: MetricPoint[];
  worldInfo: WorldInfo;
  autoModpackDownload: AutoModpackDownload | null;
  fabricClientPack?: FabricClientPackInfo | null;
}

export interface PublicJoinInfo {
  id: string;
  name: string;
  loader: ServerLoader;
  mcVersion: string;
  status: ServerStatus;
  publicAddress: string;
  connectAddress: string;
  verifiedConnect: boolean;
  certificateFingerprint?: string | null;
  onlineMode: boolean;
  autoModpackEnabled: boolean;
  autoModpackDownload: AutoModpackDownload | null;
  fabricClientPack?: FabricClientPackInfo | null;
  syncedMods: Array<{
    name: string;
    versionNumber: string;
    source: ModSource;
    side: ModSide;
    iconUrl: string | null;
  }>;
  serverOnlyModsCount: number;
}

export interface PlayerEntry {
  uuid?: string;
  name: string;
  level?: number;
  reason?: string;
  created?: string;
}

export interface PlayersSnapshot {
  online: string[];
  ops: PlayerEntry[];
  whitelist: PlayerEntry[];
  whitelistEnabled: boolean;
  banned: PlayerEntry[];
}

export type PlayerActionType =
  | 'op'
  | 'deop'
  | 'kick'
  | 'ban'
  | 'pardon'
  | 'gamemode'
  | 'whitelist_add'
  | 'whitelist_remove'
  | 'whitelist_on'
  | 'whitelist_off'
  | 'broadcast'
  | 'set_day_clear'
  | 'keep_inventory_on'
  | 'keep_inventory_off'
  | 'teleport';

export interface ConfigFileItem {
  path: string;
  sizeBytes: number;
  updatedAt: string;
}

export interface IntegrationSettings {
  curseforge: {
    configured: boolean;
    source: 'env' | 'db' | 'none';
  };
  gemini?: {
    configured: boolean;
    source: 'env' | 'db' | 'none';
    model: string;
    availableModels: Array<{
      id: string;
      label: string;
      description: string;
    }>;
  };
}

export interface LauncherProfile {
  username: string;
  uuid: string;
  ramMb: number;
}

export interface ClientLaunchState {
  serverId: string;
  status: 'idle' | 'preparing' | 'running' | 'error';
  stage: string;
  detail: string | null;
  progress: number;
  username: string;
  pid: number | null;
  error: string | null;
  updatedAt: string;
}

export interface CloudVaultConfig {
  configured: boolean;
  repo: string;
  publicAddress: string;
}

export interface TunnelState {
  status:
    | 'idle'
    | 'stopped'
    | 'downloading'
    | 'awaiting_claim'
    | 'connecting'
    | 'connected'
    | 'system_running'
    | 'error';
  publicAddress: string | null;
  claimUrl: string | null;
  detail: string | null;
  error: string | null;
  managed: boolean;
  systemDetected: boolean;
  systemServiceInstalled?: boolean;
  updatedAt: string;
}

export interface CloudRealmSummary {
  realmId: string;
  name: string;
  loader: ServerLoader;
  mcVersion: string;
  ramMb: number;
  mods: Array<{ name: string; versionNumber: string; side: ModSide }>;
  activeHost: {
    username: string;
    address: string;
    startedAt: string;
    heartbeatAt: string;
  } | null;
  hostIsLive: boolean;
  latestWorldUpdatedAt: string | null;
  latestWorldBy: string | null;
  updatedAt: string;
}
