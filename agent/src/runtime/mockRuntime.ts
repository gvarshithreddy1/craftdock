import fs from 'node:fs';
import path from 'node:path';
import type { ServerRow } from '../db.js';
import { activityTracker } from '../services/activityParser.js';
import { metricsTracker } from '../services/metricsTracker.js';
import type { LogListener, ServerRuntime, ServerRuntimeStats } from './types.js';

const MAX_LOG_LINES = 300;

interface MockState {
  running: boolean;
  startedAt: number;
}

export class MockServerRuntime implements ServerRuntime {
  readonly mode = 'mock' as const;
  private states = new Map<string, MockState>();
  private logBuffers = new Map<string, string[]>();
  private listeners = new Map<string, Set<LogListener>>();

  private pushLog(serverId: string, line: string): void {
    const ts = new Date().toTimeString().slice(0, 8);
    const formatted = `[${ts}] ${line}`;
    let buf = this.logBuffers.get(serverId);
    if (!buf) {
      buf = [];
      this.logBuffers.set(serverId, buf);
    }
    buf.push(formatted);
    if (buf.length > MAX_LOG_LINES) buf.shift();
    activityTracker.ingestLogLine(serverId, formatted);
    this.listeners.get(serverId)?.forEach((fn) => fn(formatted));
  }

  async start(server: ServerRow, serverDir: string): Promise<void> {
    activityTracker.markStarting(server.id);
    const modsDir = path.join(serverDir, server.loader === 'paper' ? 'plugins' : 'mods');
    const clientModsDir = path.join(serverDir, 'automodpack', 'host-modpack', 'main', 'mods');
    const serverMods = fs.existsSync(modsDir)
      ? fs.readdirSync(modsDir).filter((f) => f.endsWith('.jar'))
      : [];
    const clientMods = fs.existsSync(clientModsDir)
      ? fs.readdirSync(clientModsDir).filter((f) => f.endsWith('.jar'))
      : [];

    this.states.set(server.id, { running: true, startedAt: Date.now() });
    this.pushLog(
      server.id,
      `[CraftDock/LocalPreview] Starting "${server.name}" (${server.loader.toUpperCase()} ${server.mc_version}, ${server.ram_mb}MB RAM)`
    );
    this.pushLog(
      server.id,
      `[Server thread/INFO]: Loaded ${serverMods.length} server ${server.loader === 'paper' ? 'plugin(s)' : 'mod(s)'}${clientMods.length ? ` + ${clientMods.length} client-only AutoModpack mod(s)` : ''}`
    );
    if (server.automodpack_enabled && server.loader !== 'paper') {
      this.pushLog(
        server.id,
        `[AutoModpack/INFO]: Hosting modpack "${server.name}" on port ${server.automodpack_port} (${serverMods.length + clientMods.length} synced files)`
      );
    }
    this.pushLog(
      server.id,
      `[Server thread/INFO]: Done! (Simulated local preview — install Docker locally or deploy to Oracle Cloud to host live players on port ${server.port})`
    );
  }

  async stop(server: ServerRow): Promise<void> {
    this.states.delete(server.id);
    activityTracker.markStopped(server.id);
    this.pushLog(server.id, '[Server thread/INFO]: Stopping server...');
    this.pushLog(server.id, '[Server thread/INFO]: Saved all worlds. Server stopped.');
  }

  async restart(server: ServerRow, serverDir: string): Promise<void> {
    await this.stop(server);
    await this.start(server, serverDir);
  }

  async remove(server: ServerRow): Promise<void> {
    this.states.delete(server.id);
    this.logBuffers.delete(server.id);
  }

  async sendCommand(server: ServerRow, command: string): Promise<string> {
    const state = this.states.get(server.id);
    if (!state?.running) throw new Error('Server is not running');
    this.pushLog(server.id, `> ${command}`);
    const lower = command.trim().toLowerCase();
    let reply = `[Server thread/INFO]: Executed "${command}"`;
    if (lower === 'list') {
      const players = activityTracker.getState(server.id).onlinePlayers;
      reply = `[Server thread/INFO]: There are ${players.length} of a max of ${server.max_players} players online: ${players.join(', ')}`;
    } else if (lower.startsWith('say ')) {
      reply = `[Server thread/INFO]: [Server] ${command.slice(4)}`;
    } else if (lower === 'automodpack generate') {
      reply = '[AutoModpack/INFO]: Regenerated modpack manifest successfully!';
    } else if (lower === 'save-all') {
      reply = '[Server thread/INFO]: Saved the game';
    } else if (lower === 'time set day') {
      reply = '[Server thread/INFO]: Set the time to 1000';
    } else if (lower === 'weather clear') {
      reply = '[Server thread/INFO]: Set the weather to clear';
    }
    this.pushLog(server.id, reply);
    return reply;
  }

  async getStats(server: ServerRow): Promise<ServerRuntimeStats> {
    const state = this.states.get(server.id);
    if (!state?.running) {
      return {
        status: 'stopped',
        cpuPercent: null,
        memoryMb: null,
        memoryLimitMb: server.ram_mb,
        netRxKb: 0,
        netTxKb: 0,
        tps: 20.0,
        uptimeSeconds: null,
      };
    }
    const memMb = Math.min(server.ram_mb, Math.round(server.ram_mb * 0.36));
    metricsTracker.record(server.id, { cpu: 6.4, memoryMb: memMb, netRxKb: 12.4, netTxKb: 24.8, tps: 20.0 });
    return {
      status: 'running',
      cpuPercent: 6.4,
      memoryMb: memMb,
      memoryLimitMb: server.ram_mb,
      netRxKb: 12.4,
      netTxKb: 24.8,
      tps: 20.0,
      uptimeSeconds: Math.floor((Date.now() - state.startedAt) / 1000),
    };
  }

  getRecentLogs(serverId: string): string[] {
    return [...(this.logBuffers.get(serverId) || [])];
  }

  subscribeLogs(serverId: string, listener: LogListener): () => void {
    let set = this.listeners.get(serverId);
    if (!set) {
      set = new Set();
      this.listeners.set(serverId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
    };
  }
}
