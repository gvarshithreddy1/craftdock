import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { db, type BackupRow, type ServerRow } from '../db.js';
import { activityTracker } from './activityParser.js';

const execFileAsync = promisify(execFile);
const MAX_BACKUPS_PER_SERVER = 10;

function backupsDirFor(serverId: string): string {
  const dir = path.join(config.dataDir, 'backups', serverId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function listBackups(serverId: string): BackupRow[] {
  return db
    .prepare('SELECT * FROM backups WHERE server_id = ? ORDER BY created_at DESC')
    .all(serverId) as unknown as BackupRow[];
}

export function getBackupRow(serverId: string, backupId: string): BackupRow | undefined {
  return db
    .prepare('SELECT * FROM backups WHERE server_id = ? AND id = ?')
    .get(serverId, backupId) as BackupRow | undefined;
}

export function getBackupFilePath(serverId: string, backupId: string): { row: BackupRow; filePath: string } {
  const row = getBackupRow(serverId, backupId);
  if (!row) throw new Error('Backup not found');
  const filePath = path.join(backupsDirFor(serverId), row.file_name);
  if (!fs.existsSync(filePath)) {
    throw new Error('Backup archive file is missing on disk');
  }
  return { row, filePath };
}

export async function createBackup(
  server: ServerRow,
  serverDir: string,
  opts: {
    label?: string;
    createdBy: string;
    isRunning: boolean;
    sendCommand?: (cmd: string) => Promise<string>;
  }
): Promise<BackupRow> {
  const id = crypto.randomUUID().slice(0, 12);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `backup-${stamp}-${id}.tar.gz`;
  const destDir = backupsDirFor(server.id);
  const archivePath = path.join(destDir, fileName);

  // Determine which existing items to include in the snapshot
  const candidates = fs.existsSync(serverDir) ? fs.readdirSync(serverDir) : [];
  const includeTargets = candidates.filter(
    (name) =>
      name === 'mods' ||
      name === 'plugins' ||
      name === 'config' ||
      name === 'automodpack' ||
      name === 'server.properties' ||
      name === 'ops.json' ||
      name === 'whitelist.json' ||
      name === 'banned-players.json' ||
      name.startsWith('world')
  );

  if (opts.isRunning && opts.sendCommand) {
    try {
      await opts.sendCommand('save-off');
      await opts.sendCommand('save-all');
      await new Promise((r) => setTimeout(r, 800));
    } catch {
      // proceed even if RCON isn't ready yet
    }
  }

  try {
    if (includeTargets.length > 0) {
      await execFileAsync('tar', ['-czf', archivePath, '-C', serverDir, ...includeTargets]);
    } else {
      // Create an empty valid tar.gz if brand new server has no world yet
      await execFileAsync('tar', ['-czf', archivePath, '--files-from', '/dev/null']);
    }
  } finally {
    if (opts.isRunning && opts.sendCommand) {
      await opts.sendCommand('save-on').catch(() => {});
    }
  }

  const stat = fs.statSync(archivePath);
  const label = opts.label?.trim() || `Snapshot (${new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })})`;

  const row: BackupRow = {
    id,
    server_id: server.id,
    label,
    file_name: fileName,
    size_bytes: stat.size,
    includes_mods: 1,
    created_by: opts.createdBy,
    created_at: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO backups (id, server_id, label, file_name, size_bytes, includes_mods, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.id,
    row.server_id,
    row.label,
    row.file_name,
    row.size_bytes,
    row.includes_mods,
    row.created_by,
    row.created_at
  );

  // Prune old backups beyond retention limit
  const all = listBackups(server.id);
  if (all.length > MAX_BACKUPS_PER_SERVER) {
    for (const stale of all.slice(MAX_BACKUPS_PER_SERVER)) {
      deleteBackup(server.id, stale.id);
    }
  }

  const mb = (row.size_bytes / (1024 * 1024)).toFixed(1);
  activityTracker.recordEvent(server.id, 'backup', `Backup saved: "${row.label}" (${mb} MB)`);

  return row;
}

export async function restoreBackup(
  server: ServerRow,
  serverDir: string,
  backupId: string,
  hooks: {
    isRunning: boolean;
    stopServer: () => Promise<void>;
    startServer: () => Promise<void>;
    createdBy: string;
    createSafetySnapshot: boolean;
  }
): Promise<void> {
  const { row, filePath } = getBackupFilePath(server.id, backupId);

  if (hooks.isRunning) {
    await hooks.stopServer();
  }

  if (hooks.createSafetySnapshot) {
    await createBackup(server, serverDir, {
      label: `Auto-safety before restoring "${row.label}"`,
      createdBy: hooks.createdBy,
      isRunning: false,
    });
  }

  // Clear old world/mods/config before extracting snapshot so removed files don't linger
  if (fs.existsSync(serverDir)) {
    for (const name of fs.readdirSync(serverDir)) {
      if (name === 'mods' || name === 'plugins' || name === 'config' || name.startsWith('world')) {
        fs.rmSync(path.join(serverDir, name), { recursive: true, force: true });
      }
    }
  } else {
    fs.mkdirSync(serverDir, { recursive: true });
  }

  await execFileAsync('tar', ['-xzf', filePath, '-C', serverDir]);
  activityTracker.recordEvent(server.id, 'backup', `Restored backup "${row.label}"`);

  if (hooks.isRunning) {
    await hooks.startServer();
  }
}

export function deleteBackup(serverId: string, backupId: string): void {
  const row = getBackupRow(serverId, backupId);
  if (!row) return;
  const fp = path.join(backupsDirFor(serverId), row.file_name);
  if (fs.existsSync(fp)) fs.rmSync(fp, { force: true });
  db.prepare('DELETE FROM backups WHERE id = ? AND server_id = ?').run(backupId, serverId);
}

export function deleteAllBackupsForServer(serverId: string): void {
  const dir = path.join(config.dataDir, 'backups', serverId);
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
}
