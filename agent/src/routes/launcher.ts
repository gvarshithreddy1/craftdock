import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth.js';
import {
  getClientLaunchState,
  getLauncherProfile,
  launchMinecraftClient,
  saveLauncherProfile,
  stopMinecraftClient,
} from '../services/clientLauncher.js';
import {
  acquireCloudHostLock,
  autoSetupGitHubCloudVault,
  exportVaultInviteCode,
  getCloudRealmState,
  getCloudVaultConfig,
  importVaultInviteCode,
  listCloudRealms,
  publishRealmToCloud,
  pullWorldSnapshotFromCloud,
  pushWorldSnapshotToCloud,
  releaseCloudHostLock,
  verifyAndSaveCloudVault,
} from '../services/cloudVault.js';
import { setAppSetting } from '../db.js';
import { detectExistingJava } from '../services/javaManager.js';
import { serverManager } from '../services/serverManager.js';
import {
  getTunnelState,
  startManagedTunnel,
  stopManagedTunnel,
} from '../services/tunnelManager.js';

export const launcherRouter = Router();
launcherRouter.use(requireAuth);

const hostHeartbeats = new Map<string, ReturnType<typeof setInterval>>();

export function startHostHeartbeat(serverId: string, username: string, address: string): void {
  stopHostHeartbeat(serverId);
  const timer = setInterval(async () => {
    try {
      const server = serverManager.getServerRow(serverId);
      if (!server) {
        stopHostHeartbeat(serverId);
        return;
      }
      const enriched = await serverManager.getServer(serverId);
      if (!enriched || (enriched.stats.status !== 'running' && enriched.stats.status !== 'starting')) {
        stopHostHeartbeat(serverId);
        await releaseCloudHostLock(serverId, username);
        return;
      }
      await acquireCloudHostLock({
        server,
        serverDir: serverManager.getServerDir(serverId),
        installedMods: serverManager.listInstalledMods(serverId),
        username,
        address,
      });
    } catch {
      // retry next tick
    }
  }, 60_000);
  hostHeartbeats.set(serverId, timer);
}

export function stopHostHeartbeat(serverId: string): void {
  const existing = hostHeartbeats.get(serverId);
  if (existing) {
    clearInterval(existing);
    hostHeartbeats.delete(serverId);
  }
}

// Player profile + Java status + Cloud Vault + Tunnel summary
launcherRouter.get('/profile', (_req, res) => {
  res.json({
    profile: getLauncherProfile(),
    java: detectExistingJava(21),
    cloudVault: getCloudVaultConfig(),
    tunnel: getTunnelState(),
  });
});

// Built-in playit.gg tunnel endpoints
launcherRouter.get('/tunnel', (_req, res) => {
  res.json({ tunnel: getTunnelState() });
});

launcherRouter.post('/tunnel/start', async (_req, res) => {
  try {
    const tunnel = await startManagedTunnel();
    res.json({ tunnel });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

launcherRouter.post('/tunnel/stop', (_req, res) => {
  res.json({ tunnel: stopManagedTunnel() });
});

launcherRouter.put('/tunnel/address', (req, res) => {
  const addr = typeof req.body?.publicAddress === 'string' ? req.body.publicAddress.trim() : '';
  if (!addr) {
    res.status(400).json({ error: 'Public tunnel address is required' });
    return;
  }
  setAppSetting('cloud_vault_public_address', addr);
  res.json({ tunnel: getTunnelState(), cloudVault: getCloudVaultConfig() });
});

launcherRouter.put('/profile', (req, res) => {
  const schema = z.object({
    username: z.string().min(2).max(16).optional(),
    ramMb: z.number().int().min(1024).max(16384).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid launcher profile' });
    return;
  }
  try {
    const profile = saveLauncherProfile(parsed.data);
    res.json({ profile });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

launcherRouter.get('/status/:serverId', (req, res) => {
  res.json({ launch: getClientLaunchState(req.params.serverId) });
});

/**
 * 1-Click Smart Play:
 * - If another friend is actively hosting this realm via Cloud Vault -> connects straight to them!
 * - Otherwise -> optionally pulls latest world from Cloud Vault, acquires Host Lock, starts local server (if stopped),
 *   and launches Minecraft client directly into the server!
 */
launcherRouter.post('/play/:serverId', async (req, res) => {
  try {
    const serverId = req.params.serverId;
    const server = serverManager.getServerRow(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    const profile = getLauncherProfile();
    const username =
      typeof req.body?.username === 'string' && req.body.username.trim()
        ? req.body.username.trim()
        : profile.username;
    const autoHost = req.body?.autoHost !== false;
    const vaultCfg = getCloudVaultConfig();
    const serverDir = serverManager.getServerDir(serverId);

    let connectAddress = `127.0.0.1:${server.port}`;
    let mode: 'joined_peer' | 'hosted_local' | 'joined_local' = 'joined_local';
    let peerHostName: string | null = null;
    let peerCloudState: Awaited<ReturnType<typeof getCloudRealmState>> = null;

    // 1. Check if a friend is ALREADY actively hosting this realm in Cloud Vault
    if (vaultCfg.configured) {
      try {
        const cloudState = await getCloudRealmState(serverId);
        if (
          cloudState?.hostIsLive &&
          cloudState.activeHost &&
          cloudState.activeHost.username.toLowerCase() !== username.toLowerCase()
        ) {
          connectAddress = cloudState.activeHost.address;
          mode = 'joined_peer';
          peerHostName = cloudState.activeHost.username;
          peerCloudState = cloudState;
        }
      } catch {
        // fallback to local host
      }
    }

    // 2. If nobody else is hosting, ensure local server is running (pulling cloud world first if configured)
    if (mode !== 'joined_peer' && autoHost) {
      const enriched = await serverManager.getServer(serverId);
      const isAlreadyUp =
        enriched && (enriched.stats.status === 'running' || enriched.stats.status === 'starting');

      if (!isAlreadyUp) {
        const publicAddr = vaultCfg.publicAddress || enriched?.publicAddress || `127.0.0.1:${server.port}`;

        if (vaultCfg.configured) {
          const lock = await acquireCloudHostLock({
            server,
            serverDir,
            installedMods: serverManager.listInstalledMods(serverId),
            username,
            address: publicAddr,
          });
          if (!lock.acquired && lock.currentHost) {
            connectAddress = lock.currentHost.address;
            mode = 'joined_peer';
            peerHostName = lock.currentHost.username;
          } else {
            // Pull latest world snapshot before booting so we continue from whoever hosted last
            await pullWorldSnapshotFromCloud({ realmId: serverId, serverDir }).catch(() => {});
            const started = await serverManager.startServer(serverId);
            connectAddress = `127.0.0.1:${started.port}`;
            startHostHeartbeat(serverId, username, publicAddr);
            mode = 'hosted_local';
          }
        } else {
          const started = await serverManager.startServer(serverId);
          connectAddress = `127.0.0.1:${started.port}`;
          mode = 'hosted_local';
        }
      } else if (vaultCfg.configured && vaultCfg.publicAddress) {
        // Server is already running on this machine — ensure Cloud Sync advertises us as the live host
        void acquireCloudHostLock({
          server,
          serverDir,
          installedMods: serverManager.listInstalledMods(serverId),
          username,
          address: vaultCfg.publicAddress,
        })
          .then((lock) => {
            if (lock.acquired) {
              startHostHeartbeat(serverId, username, vaultCfg.publicAddress);
            }
          })
          .catch(() => {});
      }
    }

    const latestRow = serverManager.getServerRow(serverId) || server;
    const launch = await launchMinecraftClient({
      server: latestRow,
      serverDir,
      installedMods: serverManager.listInstalledMods(serverId),
      cloudState: mode === 'joined_peer' ? peerCloudState : null,
      connectAddress,
      username,
      ramMb: profile.ramMb,
    });

    res.json({ launch, mode, connectAddress, peerHostName });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

launcherRouter.post('/stop-client/:serverId', (req, res) => {
  stopMinecraftClient(req.params.serverId);
  res.json({ ok: true, launch: getClientLaunchState(req.params.serverId) });
});

// ---------------- Cloud Sync Vault (GitHub Private Repo + Releases) ----------------

launcherRouter.get('/vault', async (_req, res) => {
  try {
    const config = getCloudVaultConfig();
    const realms = config.configured ? await listCloudRealms() : [];
    res.json({ config, realms });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

launcherRouter.put('/vault', requireAdmin, async (req, res) => {
  const schema = z.object({
    repo: z.string(),
    token: z.string().optional(),
    publicAddress: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid Cloud Vault settings' });
    return;
  }
  try {
    const config = await verifyAndSaveCloudVault(parsed.data);
    res.json({ config });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

launcherRouter.post('/vault/auto-setup', requireAdmin, async (req, res) => {
  const schema = z.object({
    token: z.string().min(8),
    repoName: z.string().max(60).optional(),
    publicAddress: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Paste your GitHub token first.' });
    return;
  }
  try {
    const result = await autoSetupGitHubCloudVault(parsed.data);
    const inviteCode = exportVaultInviteCode();
    res.json({ ...result, inviteCode });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

launcherRouter.post('/vault/invite', requireAdmin, (_req, res) => {
  try {
    const code = exportVaultInviteCode();
    res.json({ code });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

launcherRouter.post('/vault/join', async (req, res) => {
  const code = typeof req.body?.code === 'string' ? req.body.code : '';
  if (!code.trim()) {
    res.status(400).json({ error: 'Invite code is required' });
    return;
  }
  try {
    const config = await importVaultInviteCode(code);
    const realms = await listCloudRealms();
    // Auto-import all discovered shared servers so the friend sees them immediately with a Play button
    for (const realm of realms) {
      try {
        await serverManager.importCloudRealm(realm, req.user!.username);
      } catch {
        // continue importing remaining servers even if one fails
      }
    }
    res.json({ config, realms });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

launcherRouter.post('/vault/push/:serverId', async (req, res) => {
  try {
    const serverId = req.params.serverId;
    const server = serverManager.getServerRow(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const serverDir = serverManager.getServerDir(serverId);
    const profile = getLauncherProfile();

    // Flush world chunks if running
    const enriched = await serverManager.getServer(serverId);
    if (enriched?.stats.status === 'running') {
      await serverManager.sendCommand(serverId, 'save-all').catch(() => {});
      await new Promise((r) => setTimeout(r, 1500));
    }

    await publishRealmToCloud({
      server,
      serverDir,
      installedMods: serverManager.listInstalledMods(serverId),
      preserveActiveHost: true,
    });

    let worldResult: { sizeBytes: number; uploadedAt: string } | null = null;
    try {
      worldResult = await pushWorldSnapshotToCloud({
        server,
        serverDir,
        username: profile.username,
      });
    } catch {
      // Realm manifest still synced even if world hasn't been generated yet
    }

    res.json({ ok: true, world: worldResult });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

launcherRouter.post('/vault/pull/:serverId', async (req, res) => {
  try {
    const serverId = req.params.serverId;
    const server = serverManager.getServerRow(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const enriched = await serverManager.getServer(serverId);
    if (enriched && (enriched.stats.status === 'running' || enriched.stats.status === 'starting')) {
      res.status(400).json({ error: 'Stop the local server before pulling a Cloud Vault world.' });
      return;
    }
    const result = await pullWorldSnapshotFromCloud({
      realmId: serverId,
      serverDir: serverManager.getServerDir(serverId),
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

launcherRouter.post('/vault/handoff/:serverId', async (req, res) => {
  try {
    const serverId = req.params.serverId;
    const server = serverManager.getServerRow(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const profile = getLauncherProfile();
    const serverDir = serverManager.getServerDir(serverId);

    stopHostHeartbeat(serverId);
    await serverManager.stopServer(serverId);
    await publishRealmToCloud({
      server,
      serverDir,
      installedMods: serverManager.listInstalledMods(serverId),
      activeHost: null,
    });
    const world = await pushWorldSnapshotToCloud({
      server,
      serverDir,
      username: profile.username,
    });
    await releaseCloudHostLock(serverId, profile.username);

    res.json({ ok: true, world });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

launcherRouter.post('/vault/import/:realmId', async (req, res) => {
  try {
    const cloud = await getCloudRealmState(req.params.realmId);
    if (!cloud) {
      res.status(404).json({ error: 'Shared realm not found in Cloud Vault' });
      return;
    }
    const server = await serverManager.importCloudRealm(cloud, req.user!.username);
    res.json({ server });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
