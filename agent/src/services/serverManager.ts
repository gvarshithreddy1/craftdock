import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import Docker from 'dockerode';
import { config } from '../config.js';
import {
  allocatePorts,
  db,
  type BackupRow,
  type InstalledModRow,
  type ModSide,
  type ModSource,
  type ServerLoader,
  type ServerRow,
} from '../db.js';
import { resolveModVersion } from '../providers/index.js';
import { resolveDirectOrGitHubUrl } from '../providers/direct.js';
import type { ModDownloadableVersion } from '../providers/types.js';
import { DockerServerRuntime } from '../runtime/dockerRuntime.js';
import { MockServerRuntime } from '../runtime/mockRuntime.js';
import { NativeJavaServerRuntime } from '../runtime/nativeRuntime.js';
import type { ServerRuntime, ServerRuntimeStats } from '../runtime/types.js';
import { activityTracker, type LiveServerState } from './activityParser.js';
import {
  detectAutoModpackFingerprintFromDisk,
  getAutoModpackClientModsDir,
  getAutoModpackRelease,
  parseStoredFingerprint,
  serializeFingerprint,
  supportsAutoModpack,
  writeAutoModpackServerConfig,
} from './automodpack.js';
import {
  createBackup,
  deleteAllBackupsForServer,
  deleteBackup,
  getBackupFilePath,
  listBackups,
  restoreBackup,
} from './backupManager.js';
import {
  listModConfigFiles,
  readModConfigFile,
  readServerProperties,
  writeModConfigFile,
  writeServerProperties,
} from './configManager.js';
import {
  buildMinecraftCommand,
  getPlayersSnapshot,
  parseRconListOutput,
  type PlayerActionType,
} from './playerManager.js';
import { metricsTracker, type MetricPoint } from './metricsTracker.js';
import { readWorldInfo, type WorldInfo } from './worldInspector.js';
import {
  buildFabricClientPackZip,
  resolveFabricClientPackInfo,
  type FabricClientPackInfo,
} from './fabricClientPack.js';
import {
  attachCompanionResourcePackForMod,
  detachCompanionResourcePackForMod,
  getMergedResourcePackFile,
  reconcileServerResourcePacks,
} from './resourcePackManager.js';
import {
  clearGeminiHistoryForServer,
  handleGeminiTrigger,
  parseGeminiLogTrigger,
  syncBuiltInGeminiMod,
} from './geminiBridge.js';
import {
  getCloudVaultConfig,
  pullWorldSnapshotFromCloud,
  type CloudRealmState,
} from './cloudVault.js';

export interface CreateServerInput {
  name: string;
  loader: ServerLoader;
  mcVersion: string;
  ramMb: number;
  onlineMode: boolean;
  difficulty: string;
  maxPlayers: number;
  motd: string;
  autoModpackEnabled: boolean;
  geminiEnabled?: boolean;
  starterModSlugs?: string[];
  createdBy: string;
}

export interface ServerWithStatus extends ServerRow {
  stats: ServerRuntimeStats;
  modCount: number;
  userModCount: number;
  onlinePlayerCount: number;
  pendingChanges: number;
  bootStage: string;
  bootDetail: string | null;
  bootProgress: number;
  publicAddress: string;
  connectAddress: string;
  verifiedConnect: boolean;
  certificateFingerprint: string | null;
  autoModpackFingerprintType: 'amp2' | 'cert' | null;
  autoModpackAddress: string | null;
}

export class ServerManager {
  private runtime!: ServerRuntime;

  async init(): Promise<void> {
    if (config.runtimeMode === 'mock') {
      this.runtime = new MockServerRuntime();
      console.log('[Runtime] Running in MOCK preview mode (RUNTIME_MODE=mock)');
    } else if (config.runtimeMode === 'native') {
      this.runtime = new NativeJavaServerRuntime();
      console.log('[Runtime] Running in NATIVE Java mode (no Docker required)');
    } else {
      const docker = new Docker();
      try {
        await docker.ping();
        this.runtime = new DockerServerRuntime(docker);
        console.log('[Runtime] Connected to Docker daemon (production mode)');
      } catch (err) {
        if (config.runtimeMode === 'docker') {
          throw new Error(
            `RUNTIME_MODE=docker but Docker daemon is unreachable: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        this.runtime = new NativeJavaServerRuntime();
        console.log(
          '[Runtime] Docker not detected locally — using NATIVE Java mode (real Minecraft servers without Docker!).'
        );
      }
    }

    // Listen to live server logs across all servers for `/gemini` and `!gemini` prompts
    activityTracker.setLiveLogHook((serverId, line) => {
      const trigger = parseGeminiLogTrigger(line);
      if (!trigger) return;
      const row = this.getServerRow(serverId);
      if (!row || !row.gemini_enabled) return;
      const mods = this.listInstalledMods(serverId);
      void handleGeminiTrigger({
        server: row,
        installedMods: mods,
        trigger,
        sendCommand: (cmd) => this.runtime.sendCommand(row, cmd),
      });
    });

    // Proactively attach log streams for any already-running containers on agent startup
    if (this.runtime.mode === 'docker') {
      const rows = db.prepare('SELECT * FROM servers').all() as unknown as ServerRow[];
      for (const row of rows) {
        void this.runtime.getStats(row).catch(() => {});
      }
    }
  }

  getRuntimeMode(): 'docker' | 'native' | 'mock' {
    return this.runtime.mode;
  }

  getServerDir(serverId: string): string {
    return path.join(config.serversDir, serverId);
  }

  getServerRow(serverId: string): ServerRow | undefined {
    return db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId) as ServerRow | undefined;
  }

  private async enrichServer(row: ServerRow): Promise<ServerWithStatus> {
    const stats = await this.runtime.getStats(row);
    const totalCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM installed_mods WHERE server_id = ?')
        .get(row.id) as { c: number }
    ).c;
    const userCount = (
      db
        .prepare(
          'SELECT COUNT(*) as c FROM installed_mods WHERE server_id = ? AND is_automodpack = 0'
        )
        .get(row.id) as { c: number }
    ).c;

    const live = activityTracker.getState(row.id);
    const tunnelAddr = getCloudVaultConfig().publicAddress.trim();
    const publicAddress = tunnelAddr
      ? tunnelAddr
      : row.port === 25565
        ? config.publicHost
        : `${config.publicHost}:${row.port}`;

    let parsedFp = parseStoredFingerprint(row.automodpack_fingerprint);
    if (!parsedFp && row.automodpack_enabled && supportsAutoModpack(row.loader)) {
      parsedFp = detectAutoModpackFingerprintFromDisk(this.getServerDir(row.id));
      if (parsedFp) {
        const serialized = serializeFingerprint(parsedFp);
        db.prepare('UPDATE servers SET automodpack_fingerprint = ? WHERE id = ?').run(
          serialized,
          row.id
        );
        row.automodpack_fingerprint = serialized;
      }
    }

    const ampActive = Boolean(row.automodpack_enabled && supportsAutoModpack(row.loader));
    const verifiedConnect = Boolean(ampActive && parsedFp?.type === 'amp2');
    const connectAddress =
      verifiedConnect && parsedFp ? `${publicAddress}#amp2=${parsedFp.value}` : publicAddress;
    const certificateFingerprint =
      ampActive && parsedFp?.type === 'cert' ? parsedFp.value : null;
    const autoModpackFingerprintType = ampActive && parsedFp ? parsedFp.type : null;

    const autoModpackAddress = ampActive
      ? `${config.publicHost}:${row.automodpack_port}`
      : null;

    return {
      ...row,
      stats,
      modCount: totalCount,
      userModCount: userCount,
      onlinePlayerCount: stats.status === 'running' ? live.onlinePlayers.length : 0,
      pendingChanges: stats.status === 'running' ? live.pendingChanges : 0,
      bootStage: live.bootStage,
      bootDetail: live.bootDetail,
      bootProgress: live.bootProgress,
      publicAddress,
      connectAddress,
      verifiedConnect,
      certificateFingerprint,
      autoModpackFingerprintType,
      autoModpackAddress,
    };
  }

  private async resolveServerAutoModpackDownload(
    server: ServerRow,
    mods: InstalledModRow[]
  ): Promise<{
    fileName: string;
    versionNumber: string;
    downloadUrl: string;
  } | null> {
    if (!server.automodpack_enabled || !supportsAutoModpack(server.loader)) {
      return null;
    }
    // Always match the exact AutoModpack version installed on this server so clients never mismatch
    const installedAmp = mods.find((m) => m.is_automodpack === 1 && Boolean(m.download_url));
    if (installedAmp) {
      return {
        fileName: installedAmp.file_name,
        versionNumber: installedAmp.version_number,
        downloadUrl: installedAmp.download_url,
      };
    }
    const ampRelease = await getAutoModpackRelease(server.loader, server.mc_version);
    return ampRelease
      ? {
          fileName: ampRelease.fileName,
          versionNumber: ampRelease.versionNumber,
          downloadUrl: ampRelease.downloadUrl,
        }
      : null;
  }

  async listServers(): Promise<ServerWithStatus[]> {
    const rows = db
      .prepare('SELECT * FROM servers ORDER BY created_at DESC')
      .all() as unknown as ServerRow[];
    return Promise.all(rows.map((r) => this.enrichServer(r)));
  }

  async getServer(serverId: string): Promise<ServerWithStatus | null> {
    const row = this.getServerRow(serverId);
    if (!row) return null;
    return this.enrichServer(row);
  }

  async getServerOverview(serverId: string): Promise<{
    server: ServerWithStatus;
    live: LiveServerState;
    lastBackup: BackupRow | null;
    syncedModCount: number;
    whitelistEnabled: boolean;
    metricsHistory: MetricPoint[];
    worldInfo: WorldInfo;
    autoModpackDownload: {
      fileName: string;
      versionNumber: string;
      downloadUrl: string;
    } | null;
    fabricClientPack: FabricClientPackInfo | null;
  } | null> {
    const server = await this.getServer(serverId);
    if (!server) return null;

    if (server.stats.status === 'running' && this.runtime.mode === 'docker') {
      try {
        const listOut = await this.runtime.sendCommand(server, 'list');
        if (listOut) {
          activityTracker.setOnlinePlayers(serverId, parseRconListOutput(listOut));
        }
      } catch {
        // ignore if server is still finishing startup
      }
    }

    const serverDir = this.getServerDir(serverId);
    const backups = listBackups(serverId);
    const mods = this.listInstalledMods(serverId);
    const syncedModCount = mods.filter((m) => m.side !== 'server' && m.is_automodpack === 0).length;
    const props = readServerProperties(serverDir);
    const autoModpackDownload = await this.resolveServerAutoModpackDownload(server, mods);
    const fabricClientPack = await resolveFabricClientPackInfo(
      server,
      serverDir,
      Boolean(autoModpackDownload)
    );

    return {
      server,
      live: activityTracker.getState(serverId),
      lastBackup: backups[0] || null,
      syncedModCount,
      whitelistEnabled: props['white-list'] === 'true',
      metricsHistory: metricsTracker.getHistory(serverId),
      worldInfo: readWorldInfo(serverDir),
      autoModpackDownload,
      fabricClientPack,
    };
  }

  async createServer(input: CreateServerInput): Promise<{
    server: ServerWithStatus;
    autoModpackInstalled: boolean;
    autoModpackNote?: string;
    starterWarnings: string[];
  }> {
    const id = crypto.randomUUID().slice(0, 12);
    const { port, autoModpackPort } = allocatePorts();
    const canUseAmp = supportsAutoModpack(input.loader) && input.autoModpackEnabled;

    const row: ServerRow = {
      id,
      name: input.name.trim(),
      loader: input.loader,
      mc_version: input.mcVersion.trim(),
      ram_mb: input.ramMb,
      port,
      automodpack_port: autoModpackPort,
      automodpack_enabled: canUseAmp ? 1 : 0,
      gemini_enabled: input.geminiEnabled === false ? 0 : 1,
      online_mode: input.onlineMode ? 1 : 0,
      difficulty: input.difficulty,
      max_players: input.maxPlayers,
      motd: input.motd.trim() || `${input.name.trim()} — Powered by CraftDock`,
      container_id: null,
      has_started: 0,
      automodpack_fingerprint: null,
      created_by: input.createdBy,
      created_at: new Date().toISOString(),
    };

    const serverDir = this.getServerDir(id);
    fs.mkdirSync(path.join(serverDir, input.loader === 'paper' ? 'plugins' : 'mods'), {
      recursive: true,
    });
    fs.mkdirSync(path.join(serverDir, 'config'), { recursive: true });

    // Seed sensible default server.properties (open join by default: white-list=false, allow-flight=true)
    writeServerProperties(serverDir, {
      pvp: true,
      'allow-flight': true,
      'spawn-protection': 0,
      'view-distance': 10,
      'simulation-distance': 8,
      'online-mode': input.onlineMode,
      'enforce-secure-profile': input.onlineMode,
      'white-list': false,
      difficulty: input.difficulty,
      'max-players': input.maxPlayers,
      motd: row.motd,
    });

    db.prepare(
      `INSERT INTO servers
      (id, name, loader, mc_version, ram_mb, port, automodpack_port, automodpack_enabled, gemini_enabled, online_mode, difficulty, max_players, motd, container_id, has_started, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      row.id,
      row.name,
      row.loader,
      row.mc_version,
      row.ram_mb,
      row.port,
      row.automodpack_port,
      row.automodpack_enabled,
      row.gemini_enabled,
      row.online_mode,
      row.difficulty,
      row.max_players,
      row.motd,
      row.container_id,
      row.has_started,
      row.created_by,
      row.created_at
    );

    // Install built-in server-side `/gemini` mod by default
    syncBuiltInGeminiMod(row, serverDir);

    let autoModpackInstalled = false;
    let autoModpackNote: string | undefined;
    const starterWarnings: string[] = [];

    if (canUseAmp) {
      writeAutoModpackServerConfig(serverDir, row);
      const ampRelease = await getAutoModpackRelease(row.loader, row.mc_version);
      if (ampRelease) {
        try {
          await this.downloadAndRecordMod(row, ampRelease, { isAutoModpack: true });
          autoModpackInstalled = true;
        } catch (err) {
          autoModpackNote = `AutoModpack config created, but download failed: ${err instanceof Error ? err.message : String(err)}`;
        }
      } else {
        autoModpackNote = `AutoModpack doesn't have a Modrinth release for ${row.loader} ${row.mc_version} yet.`;
      }
    }

    // Install optional starter mods selected in the onboarding wizard
    if (input.starterModSlugs && input.starterModSlugs.length > 0) {
      for (const slug of input.starterModSlugs.slice(0, 8)) {
        try {
          await this.installModFromProvider(id, 'modrinth', slug, { installDependencies: true });
        } catch (err) {
          starterWarnings.push(
            `Skipped starter mod "${slug}": ${err instanceof Error ? err.message : String(err)}`
          );
        }
      }
    }

    activityTracker.recordEvent(id, 'power', `Created ${row.loader.toUpperCase()} ${row.mc_version} server`);

    return {
      server: await this.enrichServer(row),
      autoModpackInstalled,
      autoModpackNote,
      starterWarnings,
    };
  }

  async updateSettings(
    serverId: string,
    patch: Partial<{
      name: string;
      ramMb: number;
      onlineMode: boolean;
      difficulty: string;
      maxPlayers: number;
      motd: string;
      autoModpackEnabled: boolean;
      geminiEnabled: boolean;
    }>
  ): Promise<ServerWithStatus> {
    const existing = this.getServerRow(serverId);
    if (!existing) throw new Error('Server not found');

    const updated: ServerRow = {
      ...existing,
      name: patch.name !== undefined ? patch.name.trim() : existing.name,
      ram_mb: patch.ramMb !== undefined ? patch.ramMb : existing.ram_mb,
      online_mode:
        patch.onlineMode !== undefined ? (patch.onlineMode ? 1 : 0) : existing.online_mode,
      difficulty: patch.difficulty !== undefined ? patch.difficulty : existing.difficulty,
      max_players: patch.maxPlayers !== undefined ? patch.maxPlayers : existing.max_players,
      motd: patch.motd !== undefined ? patch.motd : existing.motd,
      automodpack_enabled:
        patch.autoModpackEnabled !== undefined && supportsAutoModpack(existing.loader)
          ? patch.autoModpackEnabled
            ? 1
            : 0
          : existing.automodpack_enabled,
      gemini_enabled:
        patch.geminiEnabled !== undefined ? (patch.geminiEnabled ? 1 : 0) : existing.gemini_enabled,
    };

    db.prepare(
      `UPDATE servers SET name=?, ram_mb=?, online_mode=?, difficulty=?, max_players=?, motd=?, automodpack_enabled=?, gemini_enabled=? WHERE id=?`
    ).run(
      updated.name,
      updated.ram_mb,
      updated.online_mode,
      updated.difficulty,
      updated.max_players,
      updated.motd,
      updated.automodpack_enabled,
      updated.gemini_enabled,
      serverId
    );

    const serverDir = this.getServerDir(serverId);
    syncBuiltInGeminiMod(updated, serverDir);
    writeServerProperties(serverDir, {
      'online-mode': Boolean(updated.online_mode),
      difficulty: updated.difficulty,
      'max-players': updated.max_players,
      motd: updated.motd,
    });

    if (updated.automodpack_enabled) {
      writeAutoModpackServerConfig(serverDir, updated);
    } else if (existing.automodpack_enabled && !updated.automodpack_enabled) {
      // Cleanly remove AutoModpack jar when switching to CraftDock Launcher behind-the-scenes sync
      const ampRows = db
        .prepare('SELECT id, install_path FROM installed_mods WHERE server_id = ? AND is_automodpack = 1')
        .all(serverId) as Array<{ id: string; install_path: string }>;
      for (const amp of ampRows) {
        if (amp.install_path && fs.existsSync(amp.install_path)) {
          try {
            fs.unlinkSync(amp.install_path);
          } catch {
            // ignore
          }
        }
        db.prepare('DELETE FROM installed_mods WHERE id = ?').run(amp.id);
      }
    }

    const stats = await this.runtime.getStats(updated);
    activityTracker.markPendingChange(serverId, stats.status === 'running');

    return this.enrichServer(updated);
  }

  async deleteServer(serverId: string): Promise<void> {
    const existing = this.getServerRow(serverId);
    if (!existing) throw new Error('Server not found');
    await this.runtime.remove(existing);
    db.prepare('DELETE FROM servers WHERE id = ?').run(serverId);
    fs.rmSync(this.getServerDir(serverId), { recursive: true, force: true });
    deleteAllBackupsForServer(serverId);
    clearGeminiHistoryForServer(serverId);
    activityTracker.clearServer(serverId);
  }

  private isHostPortFree(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const srv = net.createServer();
      srv.once('error', () => resolve(false));
      srv.once('listening', () => {
        srv.close(() => resolve(true));
      });
      srv.listen(port, '0.0.0.0');
    });
  }

  /**
   * When starting a server, automatically claim the primary Minecraft port (25565) if no other
   * running server is using it, so playit.gg / standard tunnels work automatically for whichever
   * server you launch without manual port changes.
   */
  private async claimPrimaryPortIfFree(row: ServerRow): Promise<ServerRow> {
    const primaryPort = config.mcPortStart;
    if (row.port === primaryPort) return row;

    const free = await this.isHostPortFree(primaryPort);
    if (!free) return row;

    const holder = db
      .prepare('SELECT id, port FROM servers WHERE port = ?')
      .get(primaryPort) as { id: string; port: number } | undefined;

    const oldPort = row.port;
    if (holder && holder.id !== row.id) {
      // Swap ports cleanly without tripping the UNIQUE constraint
      db.exec('BEGIN');
      try {
        db.prepare('UPDATE servers SET port = ? WHERE id = ?').run(-primaryPort, holder.id);
        db.prepare('UPDATE servers SET port = ? WHERE id = ?').run(primaryPort, row.id);
        db.prepare('UPDATE servers SET port = ? WHERE id = ?').run(oldPort, holder.id);
        db.exec('COMMIT');
      } catch {
        db.exec('ROLLBACK');
        return row;
      }
    } else {
      db.prepare('UPDATE servers SET port = ? WHERE id = ?').run(primaryPort, row.id);
    }

    return { ...row, port: primaryPort };
  }

  async startServer(serverId: string): Promise<ServerWithStatus> {
    let row = this.getServerRow(serverId);
    if (!row) throw new Error('Server not found');
    row = await this.claimPrimaryPortIfFree(row);
    const serverDir = this.getServerDir(serverId);
    if (row.automodpack_enabled) {
      writeAutoModpackServerConfig(serverDir, row);
    }
    syncBuiltInGeminiMod(row, serverDir);
    try {
      const attached = await reconcileServerResourcePacks(
        row,
        serverDir,
        this.listInstalledMods(serverId)
      );
      for (const rp of attached) {
        activityTracker.recordEvent(
          serverId,
          'mod',
          `Auto-linked resource pack ${rp.fileName} for ${rp.modName}`
        );
      }
    } catch {
      // non-fatal: server can still start
    }
    if (!row.has_started) {
      db.prepare('UPDATE servers SET has_started = 1 WHERE id = ?').run(serverId);
      row.has_started = 1;
    }
    await this.runtime.start(row, serverDir);
    return this.enrichServer(row);
  }

  async stopServer(serverId: string): Promise<ServerWithStatus> {
    const row = this.getServerRow(serverId);
    if (!row) throw new Error('Server not found');
    await this.runtime.stop(row);
    return this.enrichServer(row);
  }

  async restartServer(
    serverId: string,
    opts?: { createBackupFirst?: boolean; createdBy?: string }
  ): Promise<ServerWithStatus> {
    let row = this.getServerRow(serverId);
    if (!row) throw new Error('Server not found');
    const serverDir = this.getServerDir(serverId);

    if (opts?.createBackupFirst) {
      const stats = await this.runtime.getStats(row);
      await createBackup(row, serverDir, {
        label: 'Auto-backup before restart',
        createdBy: opts.createdBy || 'system',
        isRunning: stats.status === 'running',
        sendCommand: (cmd) => this.runtime.sendCommand(row!, cmd),
      });
    }

    // Stop first so port 25565 is free to be claimed if no other server is running
    await this.runtime.stop(row);
    row = await this.claimPrimaryPortIfFree(row);

    if (row.automodpack_enabled) {
      writeAutoModpackServerConfig(serverDir, row);
    }
    syncBuiltInGeminiMod(row, serverDir);
    try {
      const attached = await reconcileServerResourcePacks(
        row,
        serverDir,
        this.listInstalledMods(serverId)
      );
      for (const rp of attached) {
        activityTracker.recordEvent(
          serverId,
          'mod',
          `Auto-linked resource pack ${rp.fileName} for ${rp.modName}`
        );
      }
    } catch {
      // non-fatal
    }
    await this.runtime.start(row, serverDir);
    return this.enrichServer(row);
  }

  async sendCommand(serverId: string, command: string): Promise<string> {
    const row = this.getServerRow(serverId);
    if (!row) throw new Error('Server not found');
    return this.runtime.sendCommand(row, command);
  }

  getRecentLogs(serverId: string): string[] {
    return this.runtime.getRecentLogs(serverId);
  }

  subscribeLogs(serverId: string, listener: (line: string) => void): () => void {
    return this.runtime.subscribeLogs(serverId, listener);
  }

  // --- Players ---
  async getPlayers(serverId: string) {
    const row = this.getServerRow(serverId);
    if (!row) throw new Error('Server not found');
    const stats = await this.runtime.getStats(row);
    if (stats.status === 'running' && this.runtime.mode === 'docker') {
      try {
        const listOut = await this.runtime.sendCommand(row, 'list');
        if (listOut) activityTracker.setOnlinePlayers(serverId, parseRconListOutput(listOut));
      } catch {
        // ignore
      }
    }
    return getPlayersSnapshot(serverId, this.getServerDir(serverId));
  }

  async runPlayerAction(
    serverId: string,
    action: PlayerActionType,
    params: { player?: string; value?: string; target?: string }
  ): Promise<{ outputs: string[]; activityText: string }> {
    const row = this.getServerRow(serverId);
    if (!row) throw new Error('Server not found');
    const { commands, activityText } = buildMinecraftCommand(action, params);
    const outputs: string[] = [];

    for (const cmd of commands) {
      const out = await this.runtime.sendCommand(row, cmd);
      outputs.push(out);
    }

    // Mirror whitelist toggle in server.properties so it persists across restarts
    if (action === 'whitelist_on' || action === 'whitelist_off') {
      writeServerProperties(this.getServerDir(serverId), {
        'white-list': action === 'whitelist_on',
      });
    }

    activityTracker.recordEvent(serverId, 'action', activityText);
    return { outputs, activityText };
  }

  // --- Backups ---
  listBackups(serverId: string): BackupRow[] {
    return listBackups(serverId);
  }

  async createServerBackup(
    serverId: string,
    label: string | undefined,
    createdBy: string
  ): Promise<BackupRow> {
    const row = this.getServerRow(serverId);
    if (!row) throw new Error('Server not found');
    const stats = await this.runtime.getStats(row);
    return createBackup(row, this.getServerDir(serverId), {
      label,
      createdBy,
      isRunning: stats.status === 'running',
      sendCommand: (cmd) => this.runtime.sendCommand(row, cmd),
    });
  }

  async restoreServerBackup(
    serverId: string,
    backupId: string,
    createdBy: string,
    createSafetySnapshot = true
  ): Promise<void> {
    const row = this.getServerRow(serverId);
    if (!row) throw new Error('Server not found');
    const stats = await this.runtime.getStats(row);
    const serverDir = this.getServerDir(serverId);
    await restoreBackup(row, serverDir, backupId, {
      isRunning: stats.status === 'running',
      stopServer: () => this.runtime.stop(row),
      startServer: () => this.runtime.start(row, serverDir),
      createdBy,
      createSafetySnapshot,
    });
  }

  getBackupDownload(serverId: string, backupId: string) {
    return getBackupFilePath(serverId, backupId);
  }

  deleteServerBackup(serverId: string, backupId: string): void {
    deleteBackup(serverId, backupId);
  }

  // --- Server Properties & Mod Configs ---
  getProperties(serverId: string): Record<string, string> {
    if (!this.getServerRow(serverId)) throw new Error('Server not found');
    return readServerProperties(this.getServerDir(serverId));
  }

  async updateProperties(
    serverId: string,
    updates: Record<string, string | boolean | number>
  ): Promise<Record<string, string>> {
    const row = this.getServerRow(serverId);
    if (!row) throw new Error('Server not found');
    const updated = writeServerProperties(this.getServerDir(serverId), updates);
    const stats = await this.runtime.getStats(row);
    activityTracker.markPendingChange(serverId, stats.status === 'running');
    activityTracker.recordEvent(serverId, 'action', 'Updated server.properties');
    return updated;
  }

  listConfigs(serverId: string) {
    if (!this.getServerRow(serverId)) throw new Error('Server not found');
    return listModConfigFiles(this.getServerDir(serverId));
  }

  readConfig(serverId: string, relPath: string) {
    if (!this.getServerRow(serverId)) throw new Error('Server not found');
    return readModConfigFile(this.getServerDir(serverId), relPath);
  }

  async writeConfig(serverId: string, relPath: string, content: string): Promise<void> {
    const row = this.getServerRow(serverId);
    if (!row) throw new Error('Server not found');
    writeModConfigFile(this.getServerDir(serverId), relPath, content);
    const stats = await this.runtime.getStats(row);
    activityTracker.markPendingChange(serverId, stats.status === 'running');
    activityTracker.recordEvent(serverId, 'action', `Edited config/${relPath}`);
  }

  // --- Mods ---
  listInstalledMods(serverId: string): InstalledModRow[] {
    return db
      .prepare(
        'SELECT * FROM installed_mods WHERE server_id = ? ORDER BY is_automodpack DESC, is_dependency ASC, installed_at DESC'
      )
      .all(serverId) as unknown as InstalledModRow[];
  }

  private getTargetInstallPath(server: ServerRow, side: ModSide, fileName: string): string {
    const safeFileName = path.basename(fileName).replace(/[^a-zA-Z0-9._+-]/g, '_');
    const serverDir = this.getServerDir(server.id);

    if (server.loader === 'paper') {
      return path.join(serverDir, 'plugins', safeFileName);
    }
    if (side === 'client') {
      // Keep client-only mods out of server/mods/ so they never crash the dedicated server
      return server.automodpack_enabled
        ? path.join(getAutoModpackClientModsDir(serverDir), safeFileName)
        : path.join(serverDir, 'client-mods', safeFileName);
    }
    return path.join(serverDir, 'mods', safeFileName);
  }

  private recordModFile(
    server: ServerRow,
    mod: {
      source: ModSource;
      externalId: string;
      slug: string;
      name: string;
      versionId: string;
      versionNumber: string;
      fileName: string;
      downloadUrl: string;
      iconUrl: string | null;
      side: ModSide;
    },
    buffer: Buffer,
    opts?: { isAutoModpack?: boolean; isDependency?: boolean; overrideSide?: ModSide }
  ): InstalledModRow {
    const existing = db
      .prepare(
        'SELECT * FROM installed_mods WHERE server_id = ? AND source = ? AND external_id = ?'
      )
      .get(server.id, mod.source, mod.externalId) as InstalledModRow | undefined;

    const side: ModSide = opts?.overrideSide || mod.side;
    const targetPath = this.getTargetInstallPath(server, side, mod.fileName);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });

    if (existing && existing.install_path !== targetPath && fs.existsSync(existing.install_path)) {
      fs.rmSync(existing.install_path, { force: true });
    }
    fs.writeFileSync(targetPath, buffer);

    const record: InstalledModRow = {
      id: existing?.id || crypto.randomUUID(),
      server_id: server.id,
      source: mod.source,
      external_id: mod.externalId,
      slug: mod.slug,
      name: mod.name,
      version_id: mod.versionId,
      version_number: mod.versionNumber,
      file_name: path.basename(targetPath),
      download_url: mod.downloadUrl,
      icon_url: mod.iconUrl,
      side,
      install_path: targetPath,
      is_automodpack: opts?.isAutoModpack ? 1 : 0,
      is_dependency: opts?.isDependency ? 1 : 0,
      installed_at: new Date().toISOString(),
    };

    if (existing) {
      db.prepare(
        `UPDATE installed_mods SET version_id=?, version_number=?, file_name=?, download_url=?, icon_url=?, side=?, install_path=?, is_dependency=?, installed_at=? WHERE id=?`
      ).run(
        record.version_id,
        record.version_number,
        record.file_name,
        record.download_url,
        record.icon_url,
        record.side,
        record.install_path,
        record.is_dependency,
        record.installed_at,
        record.id
      );
    } else {
      db.prepare(
        `INSERT INTO installed_mods
        (id, server_id, source, external_id, slug, name, version_id, version_number, file_name, download_url, icon_url, side, install_path, is_automodpack, is_dependency, installed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        record.id,
        record.server_id,
        record.source,
        record.external_id,
        record.slug,
        record.name,
        record.version_id,
        record.version_number,
        record.file_name,
        record.download_url,
        record.icon_url,
        record.side,
        record.install_path,
        record.is_automodpack,
        record.is_dependency,
        record.installed_at
      );
    }

    return record;
  }

  private async downloadAndRecordMod(
    server: ServerRow,
    mod: ModDownloadableVersion,
    opts?: { isAutoModpack?: boolean; isDependency?: boolean; overrideSide?: ModSide }
  ): Promise<InstalledModRow> {
    const res = await fetch(mod.downloadUrl, {
      headers: { 'User-Agent': config.userAgent },
      redirect: 'follow',
    });
    if (!res.ok) {
      throw new Error(`Failed to download ${mod.fileName} (${res.status} from ${mod.downloadUrl})`);
    }
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/html')) {
      throw new Error(
        `Download URL returned an HTML page instead of a .jar file. Please use a direct .jar link.`
      );
    }
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength < 100) {
      throw new Error(`Downloaded file ${mod.fileName} appears empty or invalid.`);
    }

    return this.recordModFile(server, mod, Buffer.from(arrayBuf), opts);
  }

  async installModFromProvider(
    serverId: string,
    source: ModSource,
    externalId: string,
    opts?: { overrideSide?: ModSide; installDependencies?: boolean }
  ): Promise<{ installed: InstalledModRow[]; warnings: string[] }> {
    const server = this.getServerRow(serverId);
    if (!server) throw new Error('Server not found');

    const installed: InstalledModRow[] = [];
    const warnings: string[] = [];
    const visited = new Set<string>();

    const installOne = async (
      src: ModSource,
      extId: string,
      depth: number,
      overrideSide?: ModSide
    ): Promise<void> => {
      const key = `${src}:${extId}`;
      if (visited.has(key)) return;
      visited.add(key);

      if (depth > 0) {
        const already = db
          .prepare(
            'SELECT id FROM installed_mods WHERE server_id = ? AND source = ? AND external_id = ?'
          )
          .get(server.id, src, extId);
        if (already) return;
      }

      const resolved = await resolveModVersion(src, extId, server.loader, server.mc_version);
      const row = await this.downloadAndRecordMod(server, resolved, {
        overrideSide,
        isAutoModpack: resolved.slug === 'automodpack',
        isDependency: depth > 0,
      });
      installed.push(row);

      // Automatically detect & configure companion resource packs for datapack-as-mod jars (e.g. Guns++)
      try {
        const rp = await attachCompanionResourcePackForMod(server, this.getServerDir(server.id), row);
        if (rp) {
          activityTracker.recordEvent(
            server.id,
            'mod',
            `Auto-linked resource pack ${rp.fileName} for ${row.name}`
          );
        }
      } catch {
        // non-fatal
      }

      if ((opts?.installDependencies ?? true) && depth < 2 && resolved.dependencies.length > 0) {
        for (const dep of resolved.dependencies) {
          if (!dep.required) continue;
          try {
            await installOne(dep.source, dep.externalId, depth + 1);
          } catch (err) {
            warnings.push(
              `Could not auto-install dependency (${dep.externalId}): ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }
      }
    };

    await installOne(source, externalId, 0, opts?.overrideSide);
    const stats = await this.runtime.getStats(server);
    activityTracker.markPendingChange(serverId, stats.status === 'running');
    if (installed[0]) {
      activityTracker.recordEvent(
        serverId,
        'mod',
        `Installed ${installed[0].name}${installed.length > 1 ? ` (+${installed.length - 1} deps)` : ''}`
      );
    }
    return { installed, warnings };
  }

  async installModFromUrl(
    serverId: string,
    url: string,
    side: ModSide = 'both',
    customName?: string
  ): Promise<InstalledModRow> {
    const server = this.getServerRow(serverId);
    if (!server) throw new Error('Server not found');

    const resolved = await resolveDirectOrGitHubUrl(
      url,
      server.loader,
      server.mc_version,
      side,
      customName
    );
    const row = await this.downloadAndRecordMod(server, resolved, { overrideSide: side });
    const stats = await this.runtime.getStats(server);
    activityTracker.markPendingChange(serverId, stats.status === 'running');
    activityTracker.recordEvent(serverId, 'mod', `Installed ${row.name} from URL`);
    return row;
  }

  async installUploadedMod(
    serverId: string,
    originalFileName: string,
    buffer: Buffer,
    side: ModSide = 'both'
  ): Promise<InstalledModRow> {
    const server = this.getServerRow(serverId);
    if (!server) throw new Error('Server not found');

    const cleanName = path.basename(originalFileName || 'uploaded-mod.jar');
    if (!cleanName.toLowerCase().endsWith('.jar')) {
      throw new Error('Only .jar mod or plugin files can be uploaded.');
    }
    if (buffer.length < 100) {
      throw new Error('Uploaded file is empty or too small to be a valid .jar.');
    }
    // Check ZIP/JAR magic header: PK\x03\x04
    if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
      throw new Error('Uploaded file is not a valid JAR/ZIP archive.');
    }

    const displayName = cleanName.replace(/\.jar$/i, '').replace(/[-_]+/g, ' ');
    const slug = cleanName.replace(/\.jar$/i, '').toLowerCase();
    const effectiveSide: ModSide = server.loader === 'paper' ? 'server' : side;

    const row = this.recordModFile(
      server,
      {
        source: 'upload',
        externalId: cleanName,
        slug,
        name: displayName,
        versionId: 'uploaded',
        versionNumber: 'local upload',
        fileName: cleanName,
        downloadUrl: '',
        iconUrl: null,
        side: effectiveSide,
      },
      buffer,
      { overrideSide: effectiveSide }
    );

    const stats = await this.runtime.getStats(server);
    activityTracker.markPendingChange(serverId, stats.status === 'running');
    activityTracker.recordEvent(serverId, 'mod', `Uploaded ${row.file_name}`);
    return row;
  }

  async uninstallMod(serverId: string, modId: string): Promise<void> {
    const server = this.getServerRow(serverId);
    const row = db
      .prepare('SELECT * FROM installed_mods WHERE id = ? AND server_id = ?')
      .get(modId, serverId) as InstalledModRow | undefined;
    if (!row || !server) throw new Error('Mod not found on this server');

    if (fs.existsSync(row.install_path)) {
      fs.rmSync(row.install_path, { force: true });
    }
    db.prepare('DELETE FROM installed_mods WHERE id = ?').run(modId);
    detachCompanionResourcePackForMod(serverId, this.getServerDir(serverId), modId);

    const stats = await this.runtime.getStats(server);
    activityTracker.markPendingChange(serverId, stats.status === 'running');
    activityTracker.recordEvent(serverId, 'mod', `Removed ${row.name}`);
  }

  async getPublicJoinInfo(serverId: string) {
    const server = await this.getServer(serverId);
    if (!server) return null;

    const mods = this.listInstalledMods(serverId);
    const autoModpackDownload = await this.resolveServerAutoModpackDownload(server, mods);
    const fabricClientPack = await resolveFabricClientPackInfo(
      server,
      this.getServerDir(serverId),
      Boolean(autoModpackDownload)
    );

    return {
      id: server.id,
      name: server.name,
      loader: server.loader,
      mcVersion: server.mc_version,
      status: server.stats.status,
      publicAddress: server.publicAddress,
      connectAddress: server.connectAddress,
      verifiedConnect: server.verifiedConnect,
      certificateFingerprint: server.certificateFingerprint,
      onlineMode: Boolean(server.online_mode),
      autoModpackEnabled: Boolean(server.automodpack_enabled),
      autoModpackDownload,
      fabricClientPack,
      syncedMods: mods
        .filter((m) => m.side !== 'server' && !m.is_automodpack)
        .map((m) => ({
          name: m.name,
          versionNumber: m.version_number,
          source: m.source,
          side: m.side,
          iconUrl: m.icon_url,
        })),
      serverOnlyModsCount: mods.filter((m) => m.side === 'server').length,
    };
  }

  async buildPublicClientPack(serverId: string): Promise<{ fileName: string; buffer: Buffer } | null> {
    const server = await this.getServer(serverId);
    if (!server) return null;

    const serverDir = this.getServerDir(serverId);
    const mods = this.listInstalledMods(serverId);
    const installedAutoModpack = mods.find((m) => m.is_automodpack === 1) || null;
    const fallbackAutoModpackDownload = await this.resolveServerAutoModpackDownload(server, mods);

    return buildFabricClientPackZip({
      server,
      serverDir,
      connectAddress: server.connectAddress,
      certificateFingerprint: server.certificateFingerprint,
      verifiedConnect: server.verifiedConnect,
      installedAutoModpack,
      fallbackAutoModpackDownload,
    });
  }

  getPublicResourcePack(serverId: string): { fileName: string; filePath: string } | null {
    const row = this.getServerRow(serverId);
    if (!row) return null;
    return getMergedResourcePackFile(this.getServerDir(serverId));
  }

  /**
   * Imports a shared realm from the GitHub Cloud Vault onto this machine so a friend
   * can either join an active host OR spin up the realm locally with the latest synced world.
   */
  async importCloudRealm(cloud: CloudRealmState, importedBy: string): Promise<ServerWithStatus> {
    const existing = this.getServerRow(cloud.realmId);
    let row = existing;

    if (!row) {
      const { port, autoModpackPort } = allocatePorts();
      row = {
        id: cloud.realmId,
        name: cloud.name,
        loader: cloud.loader,
        mc_version: cloud.mcVersion,
        ram_mb: cloud.ramMb,
        port,
        automodpack_port: autoModpackPort,
        automodpack_enabled: cloud.autoModpackEnabled ? 1 : 0,
        gemini_enabled: cloud.geminiEnabled ? 1 : 0,
        online_mode: cloud.onlineMode ? 1 : 0,
        difficulty: cloud.difficulty,
        max_players: cloud.maxPlayers,
        motd: cloud.motd,
        container_id: null,
        has_started: 0,
        automodpack_fingerprint: null,
        created_by: importedBy,
        created_at: new Date().toISOString(),
      };

      const serverDir = this.getServerDir(row.id);
      fs.mkdirSync(path.join(serverDir, row.loader === 'paper' ? 'plugins' : 'mods'), {
        recursive: true,
      });
      fs.mkdirSync(path.join(serverDir, 'config'), { recursive: true });

      writeServerProperties(serverDir, {
        pvp: true,
        'allow-flight': true,
        'spawn-protection': 0,
        'online-mode': cloud.onlineMode,
        'enforce-secure-profile': cloud.onlineMode,
        'white-list': false,
        difficulty: cloud.difficulty,
        'max-players': cloud.maxPlayers,
        motd: cloud.motd,
      });

      db.prepare(
        `INSERT INTO servers
        (id, name, loader, mc_version, ram_mb, port, automodpack_port, automodpack_enabled, gemini_enabled, online_mode, difficulty, max_players, motd, container_id, has_started, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        row.id,
        row.name,
        row.loader,
        row.mc_version,
        row.ram_mb,
        row.port,
        row.automodpack_port,
        row.automodpack_enabled,
        row.gemini_enabled,
        row.online_mode,
        row.difficulty,
        row.max_players,
        row.motd,
        row.container_id,
        row.has_started,
        row.created_by,
        row.created_at
      );
    }

    const serverDir = this.getServerDir(row.id);
    if (row.automodpack_enabled) {
      writeAutoModpackServerConfig(serverDir, row);
    }
    syncBuiltInGeminiMod(row, serverDir);

    // Download all mods from the shared realm manifest
    for (const mod of cloud.mods) {
      if (!mod.downloadUrl) continue;
      try {
        await this.downloadAndRecordMod(
          row,
          {
            source: mod.source,
            externalId: mod.externalId,
            slug: mod.slug,
            name: mod.name,
            versionId: mod.versionNumber,
            versionNumber: mod.versionNumber,
            fileName: mod.fileName,
            downloadUrl: mod.downloadUrl,
            iconUrl: null,
            side: mod.side,
            dependencies: [],
          },
          { isAutoModpack: mod.isAutoModpack, overrideSide: mod.side }
        );
      } catch {
        // continue importing remaining mods
      }
    }

    await reconcileServerResourcePacks(row, serverDir, this.listInstalledMods(row.id)).catch(() => {});
    await pullWorldSnapshotFromCloud({ realmId: row.id, serverDir }).catch(() => {});

    activityTracker.recordEvent(row.id, 'action', `Synced shared realm "${row.name}" from Cloud Vault`);
    return this.enrichServer(row);
  }
}

export const serverManager = new ServerManager();
