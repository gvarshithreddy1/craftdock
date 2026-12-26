import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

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

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  role: 'admin' | 'friend';
  created_at: string;
}

export interface InviteRow {
  code: string;
  role: 'admin' | 'friend';
  created_by: string;
  max_uses: number;
  uses: number;
  created_at: string;
}

export interface ServerRow {
  id: string;
  name: string;
  loader: ServerLoader;
  mc_version: string;
  ram_mb: number;
  port: number;
  automodpack_port: number;
  automodpack_enabled: number;
  gemini_enabled: number;
  online_mode: number;
  difficulty: string;
  max_players: number;
  motd: string;
  container_id: string | null;
  has_started: number;
  automodpack_fingerprint: string | null;
  created_by: string;
  created_at: string;
}

export interface InstalledModRow {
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

export interface BackupRow {
  id: string;
  server_id: string;
  label: string;
  file_name: string;
  size_bytes: number;
  includes_mods: number;
  created_by: string;
  created_at: string;
}

export const db = new DatabaseSync(config.dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'friend')),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS invites (
    code TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK(role IN ('admin', 'friend')),
    created_by TEXT NOT NULL,
    max_uses INTEGER NOT NULL DEFAULT 10,
    uses INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    loader TEXT NOT NULL CHECK(loader IN ('fabric', 'neoforge', 'forge', 'paper')),
    mc_version TEXT NOT NULL,
    ram_mb INTEGER NOT NULL DEFAULT 4096,
    port INTEGER NOT NULL UNIQUE,
    automodpack_port INTEGER NOT NULL UNIQUE,
    automodpack_enabled INTEGER NOT NULL DEFAULT 1,
    gemini_enabled INTEGER NOT NULL DEFAULT 1,
    online_mode INTEGER NOT NULL DEFAULT 0,
    difficulty TEXT NOT NULL DEFAULT 'normal',
    max_players INTEGER NOT NULL DEFAULT 10,
    motd TEXT NOT NULL DEFAULT 'A CraftDock Modded Server',
    container_id TEXT,
    has_started INTEGER NOT NULL DEFAULT 0,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS installed_mods (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL,
    source TEXT NOT NULL,
    external_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    version_id TEXT NOT NULL,
    version_number TEXT NOT NULL,
    file_name TEXT NOT NULL,
    download_url TEXT NOT NULL,
    icon_url TEXT,
    side TEXT NOT NULL CHECK(side IN ('both', 'client', 'server')),
    install_path TEXT NOT NULL,
    is_automodpack INTEGER NOT NULL DEFAULT 0,
    is_dependency INTEGER NOT NULL DEFAULT 0,
    installed_at TEXT NOT NULL,
    FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS backups (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL,
    label TEXT NOT NULL,
    file_name TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    includes_mods INTEGER NOT NULL DEFAULT 1,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE CASCADE
  );
`);

// Safe idempotent column migrations for existing v1 SQLite databases
function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('servers', 'has_started', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('servers', 'automodpack_fingerprint', 'TEXT');
ensureColumn('servers', 'gemini_enabled', 'INTEGER NOT NULL DEFAULT 1');
ensureColumn('installed_mods', 'is_dependency', 'INTEGER NOT NULL DEFAULT 0');

export function getAppSetting(key: string): string | null {
  const row = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setAppSetting(key: string, value: string): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  ).run(key, value, now);
}

export function deleteAppSetting(key: string): void {
  db.prepare('DELETE FROM app_settings WHERE key = ?').run(key);
}

export function allocatePorts(): { port: number; autoModpackPort: number } {
  const rows = db
    .prepare('SELECT port, automodpack_port FROM servers')
    .all() as Array<{ port: number; automodpack_port: number }>;

  const usedMc = new Set(rows.map((r) => r.port));
  const usedAmp = new Set(rows.map((r) => r.automodpack_port));

  let port = -1;
  for (let p = config.mcPortStart; p <= config.mcPortEnd; p++) {
    if (!usedMc.has(p)) {
      port = p;
      break;
    }
  }
  if (port === -1) {
    throw new Error(`No free Minecraft ports in range ${config.mcPortStart}-${config.mcPortEnd}`);
  }

  let autoModpackPort = -1;
  for (let p = config.autoModpackPortStart; p <= config.autoModpackPortEnd; p++) {
    if (!usedAmp.has(p)) {
      autoModpackPort = p;
      break;
    }
  }
  if (autoModpackPort === -1) {
    throw new Error(
      `No free AutoModpack ports in range ${config.autoModpackPortStart}-${config.autoModpackPortEnd}`
    );
  }

  return { port, autoModpackPort };
}
