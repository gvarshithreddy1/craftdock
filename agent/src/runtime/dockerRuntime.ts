import Docker from 'dockerode';
import type { ServerRow } from '../db.js';
import { activityTracker } from '../services/activityParser.js';
import { metricsTracker } from '../services/metricsTracker.js';
import { TtlCache } from '../utils/cache.js';
import type { LogListener, ServerRuntime, ServerRuntimeStats, ServerStatus } from './types.js';

const IMAGE = 'itzg/minecraft-server:latest';
const MAX_LOG_LINES = 300;
const STATS_TTL_MS = 5_000;
const STARTING_STATS_TTL_MS = 1_500;

interface DockerPullEvent {
  id?: string;
  status?: string;
  progressDetail?: {
    current?: number;
    total?: number;
  };
}

interface PullLayerState {
  status: string;
  dlCurrent: number;
  dlTotal: number;
  exCurrent: number;
  exTotal: number;
  done: boolean;
}

function formatMb(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(0.1, bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function containerName(serverId: string): string {
  return `craftdock-mc-${serverId.slice(0, 12)}`;
}

function loaderToItzgType(loader: ServerRow['loader']): string {
  switch (loader) {
    case 'fabric':
      return 'FABRIC';
    case 'neoforge':
      return 'NEOFORGE';
    case 'forge':
      return 'FORGE';
    case 'paper':
      return 'PAPER';
  }
}

export class DockerServerRuntime implements ServerRuntime {
  readonly mode = 'docker' as const;
  private docker: Docker;
  private logBuffers = new Map<string, string[]>();
  private listeners = new Map<string, Set<LogListener>>();
  private activeStreams = new Map<string, NodeJS.ReadableStream>();
  private statsCache = new TtlCache<ServerRuntimeStats>(64);
  private rconQueue = new Map<string, Promise<unknown>>();
  private bootingServers = new Set<string>();
  private cancelledStarts = new Set<string>();

  constructor(docker: Docker) {
    this.docker = docker;
  }

  private pushLog(serverId: string, text: string, isReplay = false): void {
    const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.length > 0);
    if (lines.length === 0) return;
    let buf = this.logBuffers.get(serverId);
    if (!buf) {
      buf = [];
      this.logBuffers.set(serverId, buf);
    }
    for (const line of lines) {
      const clean = line.replace(/^[\x00-\x02]\x00{3}.{4}/, '');
      buf.push(clean);
      if (buf.length > MAX_LOG_LINES) buf.shift();
      activityTracker.ingestLogLine(serverId, clean, { isReplay });
      this.listeners.get(serverId)?.forEach((fn) => fn(clean));
    }
  }

  private async ensureImage(serverId: string): Promise<void> {
    try {
      await this.docker.getImage(IMAGE).inspect();
      activityTracker.updateBootProgress(
        serverId,
        24,
        'Starting server container...',
        'Server image cached locally'
      );
    } catch {
      this.pushLog(serverId, `[CraftDock] Pulling ${IMAGE} (first run only, this may take a minute)...`);
      activityTracker.updateBootProgress(
        serverId,
        8,
        'Downloading server image...',
        'Connecting to Docker registry'
      );

      const stream = await this.docker.pull(IMAGE);
      const layers = new Map<string, PullLayerState>();
      let lastEmitAt = 0;
      let lastLoggedPct = 0;
      let lastCompletedCount = 0;

      await new Promise<void>((resolve, reject) => {
        this.docker.modem.followProgress(
          stream,
          (err) => (err ? reject(err) : resolve()),
          (event: DockerPullEvent) => {
            if (this.cancelledStarts.has(serverId)) return;

            const status = event.status || '';
            const id = event.id;

            if (id && /^(Waiting|Pulling fs layer|Downloading|Verifying Checksum|Download complete|Extracting|Pull complete|Already exists)$/i.test(status)) {
              const layer = layers.get(id) || {
                status,
                dlCurrent: 0,
                dlTotal: 0,
                exCurrent: 0,
                exTotal: 0,
                done: false,
              };
              layer.status = status;

              const cur = event.progressDetail?.current ?? 0;
              const tot = event.progressDetail?.total ?? 0;

              if (/^Downloading$/i.test(status)) {
                if (tot > 0) {
                  layer.dlTotal = Math.max(layer.dlTotal, tot);
                  layer.dlCurrent = Math.min(layer.dlTotal, Math.max(layer.dlCurrent, cur));
                }
              } else if (/^(Download complete|Verifying Checksum)$/i.test(status)) {
                if (layer.dlTotal > 0) layer.dlCurrent = layer.dlTotal;
              } else if (/^Extracting$/i.test(status)) {
                if (layer.dlTotal > 0) layer.dlCurrent = layer.dlTotal;
                if (tot > 0) {
                  layer.exTotal = Math.max(layer.exTotal, tot);
                  layer.exCurrent = Math.min(layer.exTotal, Math.max(layer.exCurrent, cur));
                }
              } else if (/^(Pull complete|Already exists)$/i.test(status)) {
                layer.done = true;
                if (layer.dlTotal > 0) layer.dlCurrent = layer.dlTotal;
                if (layer.exTotal > 0) layer.exCurrent = layer.exTotal;
              }

              layers.set(id, layer);
            }

            const now = Date.now();
            let completedLayers = 0;
            let downloadingActive = false;
            let extractingActive = false;
            let dlBytes = 0;
            let dlTotalBytes = 0;
            let scoreSum = 0;

            for (const l of layers.values()) {
              if (l.done) {
                completedLayers += 1;
                scoreSum += 1;
              } else {
                const isDl = /^Downloading$/i.test(l.status);
                const isEx = /^Extracting$/i.test(l.status);
                if (isDl) downloadingActive = true;
                if (isEx) extractingActive = true;

                const dlFrac =
                  l.dlTotal > 0
                    ? Math.min(1, l.dlCurrent / l.dlTotal)
                    : /^(Download complete|Verifying Checksum|Extracting)$/i.test(l.status)
                      ? 1
                      : 0;
                const exFrac = l.exTotal > 0 ? Math.min(1, l.exCurrent / l.exTotal) : 0;
                scoreSum += dlFrac * 0.7 + exFrac * 0.3;
              }

              if (l.dlTotal > 0) {
                dlBytes += l.dlCurrent;
                dlTotalBytes += l.dlTotal;
              }
            }

            const totalLayers = layers.size;
            const layerCompletedJustNow = completedLayers > lastCompletedCount;
            if (!layerCompletedJustNow && now - lastEmitAt < 180) return;
            lastEmitAt = now;
            lastCompletedCount = completedLayers;

            const pullFrac = totalLayers > 0 ? Math.min(1, scoreSum / totalLayers) : 0;
            const pullPct = Math.round(pullFrac * 100);
            const bootPct = 8 + Math.round(pullFrac * 21); // 8% -> 29%

            let stage = 'Preparing server image...';
            let detail = totalLayers > 0 ? `${completedLayers}/${totalLayers} layers ready` : status || 'Contacting registry...';

            if (downloadingActive) {
              stage = `Downloading server image (${pullPct}%)...`;
              detail =
                dlTotalBytes > 0
                  ? `${formatMb(dlBytes)} / ${formatMb(dlTotalBytes)} · ${completedLayers}/${totalLayers} layers`
                  : `${completedLayers}/${totalLayers} layers`;
            } else if (extractingActive) {
              stage = `Extracting server image (${pullPct}%)...`;
              detail = `${completedLayers}/${totalLayers} layers unpacked`;
            } else if (totalLayers > 0) {
              stage = `Downloading server image (${pullPct}%)...`;
            }

            activityTracker.updateBootProgress(serverId, bootPct, stage, detail);

            if (pullPct >= lastLoggedPct + 20 && pullPct < 100) {
              lastLoggedPct = Math.floor(pullPct / 20) * 20;
              this.pushLog(serverId, `[CraftDock] Image pull ${pullPct}% (${detail})`);
            }
          }
        );
      });

      if (this.cancelledStarts.has(serverId)) return;
      this.pushLog(serverId, `[CraftDock] Pulled ${IMAGE} successfully.`);
      activityTracker.updateBootProgress(
        serverId,
        30,
        'Server image downloaded',
        'Creating Minecraft container...'
      );
    }
  }

  private async getExistingContainer(server: ServerRow): Promise<Docker.Container | null> {
    const name = containerName(server.id);
    try {
      const c = this.docker.getContainer(name);
      await c.inspect();
      return c;
    } catch {
      return null;
    }
  }

  private async attachLogs(serverId: string, container: Docker.Container): Promise<void> {
    if (this.activeStreams.has(serverId)) return;
    try {
      const stream = await container.logs({
        follow: true,
        stdout: true,
        stderr: true,
        tail: 100,
      });
      const attachedAt = Date.now();
      this.activeStreams.set(serverId, stream);
      stream.on('data', (chunk: Buffer) => {
        const isReplay = Date.now() - attachedAt < 700;
        this.pushLog(serverId, chunk.toString('utf8'), isReplay);
      });
      stream.on('end', () => {
        this.activeStreams.delete(serverId);
      });
      stream.on('error', () => {
        this.activeStreams.delete(serverId);
      });
    } catch {
      // ignore if container is not running
    }
  }

  async start(server: ServerRow, serverDir: string): Promise<void> {
    if (this.bootingServers.has(server.id)) {
      return;
    }

    this.statsCache.delete(server.id);
    this.cancelledStarts.delete(server.id);
    this.bootingServers.add(server.id);
    activityTracker.markStarting(server.id);

    void this.launchContainerAsync(server, serverDir);
  }

  private async launchContainerAsync(server: ServerRow, serverDir: string): Promise<void> {
    try {
      await this.ensureImage(server.id);
      if (this.cancelledStarts.has(server.id)) return;

      const existing = await this.getExistingContainer(server);
      if (existing) {
        const info = await existing.inspect();
        if (info.State.Running) {
          await this.attachLogs(server.id, existing);
          return;
        }
        await existing.remove({ force: true });
      }
      if (this.cancelledStarts.has(server.id)) return;

      const exposedPorts: Record<string, Record<string, never>> = {
        '25565/tcp': {},
      };
      const portBindings: Record<string, Array<{ HostPort: string }>> = {
        '25565/tcp': [{ HostPort: String(server.port) }],
      };

      if (server.automodpack_enabled && server.loader !== 'paper') {
        const ampKey = `${server.automodpack_port}/tcp`;
        exposedPorts[ampKey] = {};
        portBindings[ampKey] = [{ HostPort: String(server.automodpack_port) }];
      }

      const env = [
        'EULA=TRUE',
        `TYPE=${loaderToItzgType(server.loader)}`,
        `VERSION=${server.mc_version}`,
        `INIT_MEMORY=${Math.min(1024, server.ram_mb)}M`,
        `MAX_MEMORY=${server.ram_mb}M`,
        `ONLINE_MODE=${server.online_mode ? 'TRUE' : 'FALSE'}`,
        `ENFORCE_SECURE_PROFILE=${server.online_mode ? 'TRUE' : 'FALSE'}`,
        `DIFFICULTY=${server.difficulty}`,
        `MAX_PLAYERS=${server.max_players}`,
        `MOTD=${server.motd}`,
        'ENABLE_RCON=true',
        'RCON_PASSWORD=craftdock-local-rcon',
        'STOP_SERVER_ANNOUNCE_DELAY=3',
        'JVM_XX_OPTS=-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200',
      ];

      activityTracker.updateBootProgress(
        server.id,
        28,
        'Creating server container...',
        `${server.loader.toUpperCase()} ${server.mc_version} · ${(server.ram_mb / 1024).toFixed(1)} GB RAM`
      );

      this.pushLog(
        server.id,
        `[CraftDock] Starting ${server.name} (${server.loader.toUpperCase()} ${server.mc_version}, ${server.ram_mb}MB RAM)...`
      );

      const container = await this.docker.createContainer({
        name: containerName(server.id),
        Image: IMAGE,
        Env: env,
        ExposedPorts: exposedPorts,
        Tty: true,
        OpenStdin: true,
        HostConfig: {
          Binds: [`${serverDir}:/data`],
          PortBindings: portBindings,
          Memory: (server.ram_mb + 1024) * 1024 * 1024,
          RestartPolicy: { Name: 'unless-stopped' },
        },
      });

      if (this.cancelledStarts.has(server.id)) {
        try {
          await container.remove({ force: true });
        } catch {
          // ignore
        }
        return;
      }

      await container.start();
      await this.attachLogs(server.id, container);
      activityTracker.updateBootProgress(
        server.id,
        30,
        'Container started, initializing Minecraft...',
        'Downloading loader & server runtime if needed'
      );
    } catch (err) {
      if (!this.cancelledStarts.has(server.id)) {
        const msg = err instanceof Error ? err.message : String(err);
        this.pushLog(server.id, `[CraftDock] Startup failed: ${msg}`);
        activityTracker.markBootError(server.id, msg);
      }
    } finally {
      this.bootingServers.delete(server.id);
      this.cancelledStarts.delete(server.id);
      this.statsCache.delete(server.id);
    }
  }

  async stop(server: ServerRow): Promise<void> {
    this.statsCache.delete(server.id);
    if (this.bootingServers.has(server.id)) {
      this.cancelledStarts.add(server.id);
      this.bootingServers.delete(server.id);
    }
    const existing = await this.getExistingContainer(server);
    if (!existing) {
      activityTracker.markStopped(server.id);
      return;
    }
    this.pushLog(server.id, '[CraftDock] Stopping server gracefully...');
    try {
      await existing.stop({ t: 20 });
    } catch {
      // already stopped
    }
    activityTracker.markStopped(server.id);
    metricsTracker.clear(server.id);
    this.pushLog(server.id, '[CraftDock] Server stopped.');
  }

  async restart(server: ServerRow, serverDir: string): Promise<void> {
    await this.stop(server);
    await this.start(server, serverDir);
  }

  async remove(server: ServerRow): Promise<void> {
    this.statsCache.delete(server.id);
    if (this.bootingServers.has(server.id)) {
      this.cancelledStarts.add(server.id);
      this.bootingServers.delete(server.id);
    }
    const existing = await this.getExistingContainer(server);
    if (existing) {
      try {
        await existing.remove({ force: true });
      } catch {
        // ignore
      }
    }
    this.logBuffers.delete(server.id);
    this.activeStreams.delete(server.id);
  }

  async sendCommand(server: ServerRow, command: string): Promise<string> {
    const prev = this.rconQueue.get(server.id) || Promise.resolve();
    const next = prev.catch(() => {}).then(async () => {
      const existing = await this.getExistingContainer(server);
      if (!existing) throw new Error('Server is not running');
      const info = await existing.inspect();
      if (!info.State.Running) throw new Error('Server is not running');

      this.pushLog(server.id, `> ${command}`);
      const exec = await existing.exec({
        Cmd: ['rcon-cli', command],
        AttachStdout: true,
        AttachStderr: true,
      });
      const stream = await exec.start({ hijack: false, stdin: false });
      const output = await new Promise<string>((resolve) => {
        const chunks: Buffer[] = [];
        stream.on('data', (chunk: Buffer) => chunks.push(chunk));
        stream.on('end', () => {
          const raw = Buffer.concat(chunks);
          // Demux Docker exec stream frames if 8-byte header is present (streamType 1/2 + 3 zero bytes)
          let text = '';
          let offset = 0;
          if (raw.length >= 8 && (raw[0] === 1 || raw[0] === 2) && raw[1] === 0 && raw[2] === 0 && raw[3] === 0) {
            while (offset + 8 <= raw.length) {
              const size = raw.readUInt32BE(offset + 4);
              offset += 8;
              if (offset + size > raw.length) break;
              text += raw.subarray(offset, offset + size).toString('utf8');
              offset += size;
            }
          } else {
            text = raw.toString('utf8');
          }
          resolve(text.trim());
        });
        stream.on('error', () => resolve(''));
      });
      if (output) this.pushLog(server.id, output);
      return output;
    });

    this.rconQueue.set(server.id, next);
    return next;
  }

  async getStats(server: ServerRow): Promise<ServerRuntimeStats> {
    const base: ServerRuntimeStats = {
      status: 'stopped',
      cpuPercent: null,
      memoryMb: null,
      memoryLimitMb: server.ram_mb + 1024,
      netRxKb: 0,
      netTxKb: 0,
      tps: 20.0,
      uptimeSeconds: null,
    };

    // Report 'starting' immediately while pulling Docker image or creating container
    if (this.bootingServers.has(server.id)) {
      return { ...base, status: 'starting' };
    }

    const cached = this.statsCache.get(server.id);
    if (cached) {
      const liveNow = activityTracker.getState(server.id);
      if (!(cached.status === 'starting' && liveNow.bootProgress >= 100)) {
        return cached;
      }
      this.statsCache.delete(server.id);
    }

    const existing = await this.getExistingContainer(server);
    if (!existing) {
      this.statsCache.set(server.id, base, 2_000);
      return base;
    }

    try {
      const info = await existing.inspect();
      if (!info.State.Running) {
        this.statsCache.set(server.id, base, 2_000);
        return base;
      }
      await this.attachLogs(server.id, existing);

      const startedAt = info.State.StartedAt ? new Date(info.State.StartedAt).getTime() : null;
      const uptimeSeconds = startedAt
        ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
        : null;
      const liveState = activityTracker.getState(server.id);
      const isDoneBooting = liveState.bootProgress >= 100 || info.State.Health?.Status === 'healthy';
      const status: ServerStatus = isDoneBooting ? 'running' : 'starting';

      const stats = (await existing.stats({ stream: false })) as {
        memory_stats?: {
          usage?: number;
          limit?: number;
          stats?: { inactive_file?: number; cache?: number };
        };
        networks?: Record<string, { rx_bytes?: number; tx_bytes?: number }>;
        cpu_stats?: {
          cpu_usage?: { total_usage?: number };
          system_cpu_usage?: number;
          online_cpus?: number;
        };
        precpu_stats?: { cpu_usage?: { total_usage?: number }; system_cpu_usage?: number };
      };

      const rawUsage = stats.memory_stats?.usage || 0;
      const cacheBytes =
        stats.memory_stats?.stats?.inactive_file ?? stats.memory_stats?.stats?.cache ?? 0;
      const memMb = rawUsage > 0 ? Math.max(0, Math.round((rawUsage - cacheBytes) / (1024 * 1024))) : null;
      const limitMb = stats.memory_stats?.limit
        ? Math.round(stats.memory_stats.limit / (1024 * 1024))
        : server.ram_mb + 1024;

      let rxTotal = 0;
      let txTotal = 0;
      if (stats.networks) {
        for (const iface of Object.values(stats.networks)) {
          rxTotal += iface.rx_bytes || 0;
          txTotal += iface.tx_bytes || 0;
        }
      }
      const { rxKb, txKb } = metricsTracker.computeNetRates(server.id, rxTotal, txTotal);

      let cpuPercent: number | null = null;
      const cpuDelta =
        (stats.cpu_stats?.cpu_usage?.total_usage || 0) -
        (stats.precpu_stats?.cpu_usage?.total_usage || 0);
      const sysDelta =
        (stats.cpu_stats?.system_cpu_usage || 0) - (stats.precpu_stats?.system_cpu_usage || 0);
      if (sysDelta > 0 && cpuDelta >= 0) {
        cpuPercent = Number(Math.min(100, (cpuDelta / sysDelta) * 100).toFixed(1));
      }

      const tps = metricsTracker.getTps(server.id);
      if (memMb !== null) {
        metricsTracker.record(server.id, {
          cpu: cpuPercent ?? 0,
          memoryMb: memMb,
          netRxKb: rxKb,
          netTxKb: txKb,
          tps,
        });
      }

      const result: ServerRuntimeStats = {
        status,
        cpuPercent,
        memoryMb: memMb,
        memoryLimitMb: limitMb,
        netRxKb: rxKb,
        netTxKb: txKb,
        tps,
        uptimeSeconds,
      };
      this.statsCache.set(
        server.id,
        result,
        status === 'starting' ? STARTING_STATS_TTL_MS : STATS_TTL_MS
      );
      return result;
    } catch {
      return base;
    }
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
