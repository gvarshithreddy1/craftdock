import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { WebSocketServer } from 'ws';
import { config } from './config.js';
import { ensureDefaultAdmin, verifyToken } from './auth.js';
import { isCurseForgeConfigured } from './providers/index.js';
import { serverManager } from './services/serverManager.js';
import { activityTracker } from './services/activityParser.js';
import { authRouter } from './routes/auth.js';
import { serversRouter } from './routes/servers.js';
import { modsRouter } from './routes/mods.js';
import { settingsRouter } from './routes/settings.js';
import { launcherRouter, startHostHeartbeat } from './routes/launcher.js';
import { acquireCloudHostLock, getCloudVaultConfig } from './services/cloudVault.js';
import { getLauncherProfile } from './services/clientLauncher.js';
import { autoResumeManagedTunnelIfClaimed } from './services/tunnelManager.js';
import { getVersionCatalog } from './services/versionCatalog.js';
import type { ServerLoader } from './db.js';

async function bootstrap() {
  ensureDefaultAdmin();
  await serverManager.init();
  autoResumeManagedTunnelIfClaimed();

  // If Cloud Sync + public address are configured and a local server is already running,
  // advertise it as the live host so friends immediately see it online and can 1-click join.
  const bootVault = getCloudVaultConfig();
  if (bootVault.configured && bootVault.publicAddress) {
    void serverManager
      .listServers()
      .then(async (list) => {
        const profile = getLauncherProfile();
        for (const srv of list) {
          if (srv.stats.status === 'running' || srv.stats.status === 'starting') {
            const row = serverManager.getServerRow(srv.id);
            if (!row) continue;
            const lock = await acquireCloudHostLock({
              server: row,
              serverDir: serverManager.getServerDir(srv.id),
              installedMods: serverManager.listInstalledMods(srv.id),
              username: profile.username,
              address: bootVault.publicAddress,
            }).catch(() => null);
            if (lock?.acquired) {
              startHostHeartbeat(srv.id, profile.username, bootVault.publicAddress);
            }
          }
        }
      })
      .catch(() => {});
  }

  const app = express();
  const allowedOrigins =
    config.corsOrigin === '*'
      ? true
      : config.corsOrigin.split(',').map((s) => s.trim());

  app.use(cors({ origin: allowedOrigins, credentials: true }));
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      name: 'CraftDock Agent',
      runtimeMode: serverManager.getRuntimeMode(),
      desktopMode: process.env.CRAFTDOCK_DESKTOP === '1',
      publicHost: getCloudVaultConfig().publicAddress.trim() || config.publicHost,
      providers: {
        modrinth: true,
        curseforge: isCurseForgeConfigured(),
        hangar: true,
        spigot: true,
        directUrl: true,
        upload: true,
      },
    });
  });

  app.get('/api/versions', async (req, res) => {
    const raw = String(req.query.loader || 'fabric');
    const loader: ServerLoader =
      raw === 'fabric' || raw === 'neoforge' || raw === 'forge' || raw === 'paper'
        ? raw
        : 'fabric';
    try {
      res.json(await getVersionCatalog(loader));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/servers', serversRouter);
  app.use('/api/mods', modsRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/launcher', launcherRouter);

  const server = http.createServer(app);

  // Live console WebSocket: ws://<agent>/ws/console/:serverId?token=<jwt>
  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws, req) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const match = url.pathname.match(/^\/ws\/console\/([a-zA-Z0-9_-]+)$/);
      const token = url.searchParams.get('token');
      if (!match || !token || !verifyToken(token)) {
        ws.close(1008, 'Unauthorized');
        return;
      }
      const serverId = match[1];
      if (!serverManager.getServerRow(serverId)) {
        ws.close(1008, 'Server not found');
        return;
      }

      for (const line of serverManager.getRecentLogs(serverId)) {
        ws.send(JSON.stringify({ type: 'log', line }));
      }
      ws.send(JSON.stringify({ type: 'state', live: activityTracker.getState(serverId) }));

      const unsubscribeLogs = serverManager.subscribeLogs(serverId, (line) => {
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: 'log', line }));
        }
      });

      const unsubscribeState = activityTracker.subscribeState(serverId, (live) => {
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: 'state', live }));
        }
      });

      ws.on('message', async (raw) => {
        try {
          const msg = JSON.parse(raw.toString('utf8')) as { type?: string; command?: string };
          if (msg.type === 'command' && msg.command?.trim()) {
            await serverManager.sendCommand(serverId, msg.command.trim());
          }
        } catch (err) {
          if (ws.readyState === ws.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'error',
                message: err instanceof Error ? err.message : String(err),
              })
            );
          }
        }
      });

      ws.on('close', () => {
        unsubscribeLogs();
        unsubscribeState();
      });
    } catch {
      ws.close(1011, 'Connection error');
    }
  });

  server.listen(config.port, config.host, () => {
    console.log(`[CraftDock Agent] Listening on http://${config.host}:${config.port}`);
    console.log(`[CraftDock Agent] Public Minecraft Host: ${config.publicHost}`);
    console.log(`[CraftDock Agent] Runtime Mode: ${serverManager.getRuntimeMode()}`);
  });
}

bootstrap().catch((err) => {
  console.error('[CraftDock Agent] Fatal startup error:', err);
  process.exit(1);
});
