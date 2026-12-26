import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import type { ServerRow } from '../db.js';
import { activityTracker } from '../services/activityParser.js';
import { writeServerProperties } from '../services/configManager.js';
import {
  detectMinFabricLoaderFromMods,
  fetchLatestFabricLoaderVersion,
} from '../services/fabricClientPack.js';
import { ensureJava21 } from '../services/javaManager.js';
import { metricsTracker } from '../services/metricsTracker.js';
import type { LogListener, ServerRuntime, ServerRuntimeStats, ServerStatus } from './types.js';

const MAX_LOG_LINES = 300;

interface RunningProc {
  child: ChildProcess;
  startedAt: number;
  stopping: boolean;
}

async function resolveFabricServerJarUrl(mcVersion: string, serverDir: string): Promise<{
  url: string;
  fileName: string;
  loaderVersion: string;
}> {
  const minLoader = detectMinFabricLoaderFromMods(serverDir);
  const latestLoader = await fetchLatestFabricLoaderVersion(mcVersion);
  const loaderVersion = latestLoader || minLoader || '0.20.1';

  let installerVersion = '1.0.1';
  try {
    const res = await fetch('https://meta.fabricmc.net/v2/versions/installer', {
      headers: { 'User-Agent': config.userAgent },
    });
    if (res.ok) {
      const list = (await res.json()) as Array<{ version: string; stable: boolean }>;
      installerVersion = list.find((i) => i.stable)?.version || list[0]?.version || installerVersion;
    }
  } catch {
    // use fallback
  }

  return {
    url: `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVersion)}/${encodeURIComponent(installerVersion)}/server/jar`,
    fileName: `fabric-server-${mcVersion}-${loaderVersion}.jar`,
    loaderVersion,
  };
}

async function resolvePaperServerJarUrl(mcVersion: string): Promise<{
  url: string;
  fileName: string;
}> {
  const res = await fetch(
    `https://api.papermc.io/v2/projects/paper/versions/${encodeURIComponent(mcVersion)}/builds`,
    { headers: { 'User-Agent': config.userAgent } }
  );
  if (!res.ok) {
    throw new Error(`PaperMC API error (${res.status}) for Minecraft ${mcVersion}`);
  }
  const data = (await res.json()) as {
    builds?: Array<{ build: number; downloads?: { application?: { name: string } } }>;
  };
  const latest = data.builds?.[data.builds.length - 1];
  const fileName = latest?.downloads?.application?.name;
  if (!latest || !fileName) {
    throw new Error(`No Paper server build found for Minecraft ${mcVersion}`);
  }
  return {
    url: `https://api.papermc.io/v2/projects/paper/versions/${encodeURIComponent(mcVersion)}/builds/${latest.build}/downloads/${encodeURIComponent(fileName)}`,
    fileName,
  };
}

async function downloadFileWithProgress(
  url: string,
  destPath: string,
  onProgress: (downloadedBytes: number, totalBytes: number) => void
): Promise<void> {
  const res = await fetch(url, {
    headers: { 'User-Agent': config.userAgent },
    redirect: 'follow',
  });
  if (!res.ok || !res.body) {
    throw new Error(`Download failed (HTTP ${res.status}) from ${url}`);
  }
  const totalBytes = Number(res.headers.get('content-length') || 0);
  const tmpPath = `${destPath}.part`;
  const ws = fs.createWriteStream(tmpPath);
  const reader = res.body.getReader();
  let downloaded = 0;
  let lastEmit = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        ws.write(Buffer.from(value));
        downloaded += value.byteLength;
        const now = Date.now();
        if (now - lastEmit >= 180) {
          lastEmit = now;
          onProgress(downloaded, totalBytes);
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      ws.end(() => resolve());
      ws.on('error', reject);
    });
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }
}

/**
 * Native Java Server Runtime — runs real Minecraft servers directly on the host machine
 * using Java 21 (no Docker required), ideal for peer-hosted desktop CraftDock Launcher.
 */
export class NativeJavaServerRuntime implements ServerRuntime {
  readonly mode = 'native' as const;
  private procs = new Map<string, RunningProc>();
  private bootingServers = new Set<string>();
  private cancelledStarts = new Set<string>();
  private logBuffers = new Map<string, string[]>();
  private listeners = new Map<string, Set<LogListener>>();

  private pushLog(serverId: string, text: string): void {
    const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.length > 0);
    if (lines.length === 0) return;
    let buf = this.logBuffers.get(serverId);
    if (!buf) {
      buf = [];
      this.logBuffers.set(serverId, buf);
    }
    for (const line of lines) {
      buf.push(line);
      if (buf.length > MAX_LOG_LINES) buf.shift();
      activityTracker.ingestLogLine(serverId, line);
      this.listeners.get(serverId)?.forEach((fn) => fn(line));
    }
  }

  private async ensureServerJar(server: ServerRow, serverDir: string): Promise<string> {
    if (server.loader === 'fabric') {
      const resolved = await resolveFabricServerJarUrl(server.mc_version, serverDir);
      const jarPath = path.join(serverDir, resolved.fileName);
      if (fs.existsSync(jarPath) && fs.statSync(jarPath).size > 50_000) {
        activityTracker.updateBootProgress(
          server.id,
          28,
          'Fabric server launcher ready',
          `Fabric Loader ${resolved.loaderVersion} (${server.mc_version})`
        );
        return jarPath;
      }

      this.pushLog(
        server.id,
        `[CraftDock] Downloading Fabric server launcher (${resolved.fileName})...`
      );
      await downloadFileWithProgress(resolved.url, jarPath, (dl, tot) => {
        const pct = tot > 0 ? 15 + Math.round((dl / tot) * 15) : 22;
        const mb = (dl / (1024 * 1024)).toFixed(1);
        activityTracker.updateBootProgress(
          server.id,
          pct,
          'Downloading Fabric server launcher...',
          `${resolved.fileName} (${mb} MB)`
        );
      });
      return jarPath;
    }

    if (server.loader === 'paper') {
      const resolved = await resolvePaperServerJarUrl(server.mc_version);
      const jarPath = path.join(serverDir, resolved.fileName);
      if (fs.existsSync(jarPath) && fs.statSync(jarPath).size > 50_000) {
        return jarPath;
      }
      this.pushLog(server.id, `[CraftDock] Downloading Paper server (${resolved.fileName})...`);
      await downloadFileWithProgress(resolved.url, jarPath, (dl, tot) => {
        const pct = tot > 0 ? 15 + Math.round((dl / tot) * 15) : 22;
        const mb = (dl / (1024 * 1024)).toFixed(1);
        activityTracker.updateBootProgress(
          server.id,
          pct,
          'Downloading Paper server...',
          `${resolved.fileName} (${mb} MB)`
        );
      });
      return jarPath;
    }

    throw new Error(
      `Native local hosting currently supports Fabric and Paper directly. Install Docker for ${server.loader.toUpperCase()} servers.`
    );
  }

  async start(server: ServerRow, serverDir: string): Promise<void> {
    if (this.procs.has(server.id) || this.bootingServers.has(server.id)) {
      return;
    }
    this.cancelledStarts.delete(server.id);
    this.bootingServers.add(server.id);
    activityTracker.markStarting(server.id);

    void this.launchAsync(server, serverDir);
  }

  private async launchAsync(server: ServerRow, serverDir: string): Promise<void> {
    try {
      fs.mkdirSync(serverDir, { recursive: true });
      fs.writeFileSync(path.join(serverDir, 'eula.txt'), 'eula=true\n', 'utf8');

      writeServerProperties(serverDir, {
        'server-port': server.port,
        'online-mode': Boolean(server.online_mode),
        difficulty: server.difficulty,
        'max-players': server.max_players,
        motd: server.motd,
      });

      const javaInfo = await ensureJava21((stage, detail, pct) => {
        activityTracker.updateBootProgress(server.id, 5 + Math.round(pct * 0.1), stage, detail);
      });
      if (this.cancelledStarts.has(server.id)) return;

      const jarPath = await this.ensureServerJar(server, serverDir);
      if (this.cancelledStarts.has(server.id)) return;

      activityTracker.updateBootProgress(
        server.id,
        30,
        'Starting Minecraft Java process...',
        `${server.loader.toUpperCase()} ${server.mc_version} · ${(server.ram_mb / 1024).toFixed(1)} GB RAM`
      );

      this.pushLog(
        server.id,
        `[CraftDock/Native] Starting ${server.name} (${server.loader.toUpperCase()} ${server.mc_version}, ${server.ram_mb}MB RAM) on port ${server.port}...`
      );

      const args = [
        `-Xms${Math.min(1024, server.ram_mb)}M`,
        `-Xmx${server.ram_mb}M`,
        '-XX:+UseG1GC',
        '-XX:+ParallelRefProcEnabled',
        '-XX:MaxGCPauseMillis=200',
        '-jar',
        jarPath,
        'nogui',
      ];

      const child = spawn(javaInfo.javaPath, args, {
        cwd: serverDir,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      const procEntry: RunningProc = {
        child,
        startedAt: Date.now(),
        stopping: false,
      };
      this.procs.set(server.id, procEntry);

      child.stdout?.on('data', (chunk: Buffer) => {
        this.pushLog(server.id, chunk.toString('utf8'));
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        this.pushLog(server.id, chunk.toString('utf8'));
      });

      child.on('exit', (code) => {
        this.procs.delete(server.id);
        metricsTracker.clear(server.id);
        if (!procEntry.stopping && code !== 0) {
          this.pushLog(server.id, `[CraftDock/Native] Server exited unexpectedly (code ${code ?? 'unknown'}).`);
          activityTracker.markBootError(server.id, `Server process exited with code ${code ?? 'unknown'}`);
        } else {
          activityTracker.markStopped(server.id);
          this.pushLog(server.id, '[CraftDock/Native] Server stopped.');
        }
      });

      child.on('error', (err) => {
        this.procs.delete(server.id);
        this.pushLog(server.id, `[CraftDock/Native] Failed to launch Java: ${err.message}`);
        activityTracker.markBootError(server.id, err.message);
      });
    } catch (err) {
      if (!this.cancelledStarts.has(server.id)) {
        const msg = err instanceof Error ? err.message : String(err);
        this.pushLog(server.id, `[CraftDock/Native] Startup failed: ${msg}`);
        activityTracker.markBootError(server.id, msg);
      }
    } finally {
      this.bootingServers.delete(server.id);
      this.cancelledStarts.delete(server.id);
    }
  }

  async stop(server: ServerRow): Promise<void> {
    if (this.bootingServers.has(server.id)) {
      this.cancelledStarts.add(server.id);
      this.bootingServers.delete(server.id);
    }
    const entry = this.procs.get(server.id);
    if (!entry) {
      activityTracker.markStopped(server.id);
      return;
    }
    entry.stopping = true;
    this.pushLog(server.id, '[CraftDock/Native] Stopping server gracefully...');
    try {
      entry.child.stdin?.write('stop\n');
    } catch {
      // ignore
    }

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          entry.child.kill('SIGTERM');
        } catch {
          // ignore
        }
        setTimeout(() => {
          try {
            entry.child.kill('SIGKILL');
          } catch {
            // ignore
          }
          resolve();
        }, 3000);
      }, 15_000);

      entry.child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });

    this.procs.delete(server.id);
    activityTracker.markStopped(server.id);
    metricsTracker.clear(server.id);
  }

  async restart(server: ServerRow, serverDir: string): Promise<void> {
    await this.stop(server);
    await this.start(server, serverDir);
  }

  async remove(server: ServerRow): Promise<void> {
    await this.stop(server);
    this.logBuffers.delete(server.id);
  }

  async sendCommand(server: ServerRow, command: string): Promise<string> {
    const entry = this.procs.get(server.id);
    if (!entry || entry.child.killed || !entry.child.stdin?.writable) {
      throw new Error('Server is not running');
    }
    this.pushLog(server.id, `> ${command}`);
    entry.child.stdin.write(`${command.trim()}\n`);
    return '';
  }

  async getStats(server: ServerRow): Promise<ServerRuntimeStats> {
    const base: ServerRuntimeStats = {
      status: 'stopped',
      cpuPercent: null,
      memoryMb: null,
      memoryLimitMb: server.ram_mb,
      netRxKb: 0,
      netTxKb: 0,
      tps: 20.0,
      uptimeSeconds: null,
    };

    if (this.bootingServers.has(server.id)) {
      return { ...base, status: 'starting' };
    }

    const entry = this.procs.get(server.id);
    if (!entry || entry.child.killed) {
      return base;
    }

    const liveState = activityTracker.getState(server.id);
    const status: ServerStatus = liveState.bootProgress >= 100 ? 'running' : 'starting';
    const uptimeSeconds = Math.max(0, Math.floor((Date.now() - entry.startedAt) / 1000));

    // Read Linux RSS from /proc/<pid>/status when available
    let memoryMb: number | null = null;
    if (process.platform === 'linux' && entry.child.pid) {
      try {
        const statusTxt = fs.readFileSync(`/proc/${entry.child.pid}/status`, 'utf8');
        const m = statusTxt.match(/VmRSS:\s+(\d+)\s+kB/);
        if (m) memoryMb = Math.round(Number(m[1]) / 1024);
      } catch {
        // ignore
      }
    }

    if (memoryMb !== null) {
      metricsTracker.record(server.id, {
        cpu: 0,
        memoryMb,
        netRxKb: 0,
        netTxKb: 0,
        tps: 20.0,
      });
    }

    return {
      status,
      cpuPercent: null,
      memoryMb,
      memoryLimitMb: server.ram_mb,
      netRxKb: 0,
      netTxKb: 0,
      tps: 20.0,
      uptimeSeconds,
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
