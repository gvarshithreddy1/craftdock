import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { serverManager } from '../services/serverManager.js';
import type { PlayerActionType } from '../services/playerManager.js';
import {
  acquireCloudHostLock,
  getCloudVaultConfig,
  releaseCloudHostLock,
} from '../services/cloudVault.js';
import { startHostHeartbeat, stopHostHeartbeat } from './launcher.js';
import { getLauncherProfile } from '../services/clientLauncher.js';

export const serversRouter = Router();

// Public friend onboarding endpoint (no login required so friends can open /join/:id)
serversRouter.get('/public/:id/join', async (req, res) => {
  try {
    const info = await serverManager.getPublicJoinInfo(req.params.id);
    if (!info) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    res.json(info);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Public 1-click Fabric Client Pack (.zip with exact Fabric Loader profile + AutoModpack jar for TLauncher/Official Launcher)
serversRouter.get('/public/:id/client-pack', async (req, res) => {
  try {
    const pack = await serverManager.buildPublicClientPack(req.params.id);
    if (!pack) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${pack.fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(pack.buffer);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Public auto-merged companion resource pack for servers with 2+ datapack-mod resource packs
serversRouter.get('/public/:id/resource-pack', (req, res) => {
  try {
    const pack = serverManager.getPublicResourcePack(req.params.id);
    if (!pack) {
      res.status(404).json({ error: 'No managed resource pack available for this server' });
      return;
    }
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `inline; filename="${pack.fileName}"`);
    res.sendFile(pack.filePath);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.use(requireAuth);

serversRouter.get('/', async (_req, res) => {
  try {
    const servers = await serverManager.listServers();
    res.json({ servers });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

const createServerSchema = z.object({
  name: z.string().min(2).max(50),
  loader: z.enum(['fabric', 'neoforge', 'forge', 'paper']),
  mcVersion: z.string().min(3).max(20),
  ramMb: z.number().int().min(1024).max(20480).default(4096),
  onlineMode: z.boolean().default(false),
  difficulty: z.enum(['peaceful', 'easy', 'normal', 'hard']).default('normal'),
  maxPlayers: z.number().int().min(1).max(100).default(10),
  motd: z.string().max(120).default(''),
  autoModpackEnabled: z.boolean().default(false),
  geminiEnabled: z.boolean().default(true),
  starterModSlugs: z.array(z.string()).max(8).optional(),
});

serversRouter.post('/', async (req, res) => {
  const parsed = createServerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid server config' });
    return;
  }
  try {
    const result = await serverManager.createServer({
      ...parsed.data,
      createdBy: req.user!.username,
    });
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.get('/:id', async (req, res) => {
  try {
    const server = await serverManager.getServer(req.params.id);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const mods = serverManager.listInstalledMods(req.params.id);
    const joinInfo = await serverManager.getPublicJoinInfo(req.params.id);
    res.json({ server, mods, joinInfo });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Single lightweight overview payload for the state-aware Home screen
serversRouter.get('/:id/overview', async (req, res) => {
  try {
    const overview = await serverManager.getServerOverview(req.params.id);
    if (!overview) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    res.json(overview);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

const updateSettingsSchema = z.object({
  name: z.string().min(2).max(50).optional(),
  ramMb: z.number().int().min(1024).max(20480).optional(),
  onlineMode: z.boolean().optional(),
  difficulty: z.enum(['peaceful', 'easy', 'normal', 'hard']).optional(),
  maxPlayers: z.number().int().min(1).max(100).optional(),
  motd: z.string().max(120).optional(),
  autoModpackEnabled: z.boolean().optional(),
  geminiEnabled: z.boolean().optional(),
});

serversRouter.patch('/:id', async (req, res) => {
  const parsed = updateSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid settings' });
    return;
  }
  try {
    const server = await serverManager.updateSettings(req.params.id, parsed.data);
    res.json({ server });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.delete('/:id', async (req, res) => {
  try {
    await serverManager.deleteServer(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

function announceCloudHostIfConfigured(serverId: string): void {
  const vaultCfg = getCloudVaultConfig();
  if (!vaultCfg.configured || !vaultCfg.publicAddress) return;
  const row = serverManager.getServerRow(serverId);
  if (!row) return;
  const profile = getLauncherProfile();
  const serverDir = serverManager.getServerDir(serverId);
  void acquireCloudHostLock({
    server: row,
    serverDir,
    installedMods: serverManager.listInstalledMods(serverId),
    username: profile.username,
    address: vaultCfg.publicAddress,
  })
    .then((lock) => {
      if (lock.acquired) {
        startHostHeartbeat(serverId, profile.username, vaultCfg.publicAddress);
      }
    })
    .catch(() => {});
}

serversRouter.post('/:id/start', async (req, res) => {
  try {
    const server = await serverManager.startServer(req.params.id);
    announceCloudHostIfConfigured(req.params.id);
    res.json({ server });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.post('/:id/stop', async (req, res) => {
  try {
    stopHostHeartbeat(req.params.id);
    const server = await serverManager.stopServer(req.params.id);
    const vaultCfg = getCloudVaultConfig();
    if (vaultCfg.configured) {
      const profile = getLauncherProfile();
      void releaseCloudHostLock(req.params.id, profile.username).catch(() => {});
    }
    res.json({ server });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.post('/:id/restart', async (req, res) => {
  try {
    const createBackupFirst = Boolean(req.body?.createBackupFirst);
    const server = await serverManager.restartServer(req.params.id, {
      createBackupFirst,
      createdBy: req.user!.username,
    });
    announceCloudHostIfConfigured(req.params.id);
    res.json({ server });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.post('/:id/command', async (req, res) => {
  const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
  if (!command) {
    res.status(400).json({ error: 'Command is required' });
    return;
  }
  try {
    const output = await serverManager.sendCommand(req.params.id, command);
    res.json({ output });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// --- Players & Quick World Actions ---
serversRouter.get('/:id/players', async (req, res) => {
  try {
    const snapshot = await serverManager.getPlayers(req.params.id);
    res.json(snapshot);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

const playerActionSchema = z.object({
  action: z.enum([
    'op',
    'deop',
    'kick',
    'ban',
    'pardon',
    'gamemode',
    'whitelist_add',
    'whitelist_remove',
    'whitelist_on',
    'whitelist_off',
    'broadcast',
    'set_day_clear',
    'keep_inventory_on',
    'keep_inventory_off',
    'teleport',
  ]),
  player: z.string().max(32).optional(),
  value: z.string().max(240).optional(),
  target: z.string().max(32).optional(),
});

serversRouter.post('/:id/players/action', async (req, res) => {
  const parsed = playerActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid player action' });
    return;
  }
  try {
    const result = await serverManager.runPlayerAction(
      req.params.id,
      parsed.data.action as PlayerActionType,
      {
        player: parsed.data.player,
        value: parsed.data.value,
        target: parsed.data.target,
      }
    );
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// --- Backups ---
serversRouter.get('/:id/backups', (req, res) => {
  try {
    res.json({ backups: serverManager.listBackups(req.params.id) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.post('/:id/backups', async (req, res) => {
  try {
    const label = typeof req.body?.label === 'string' ? req.body.label : undefined;
    const backup = await serverManager.createServerBackup(
      req.params.id,
      label,
      req.user!.username
    );
    res.status(201).json({ backup });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.post('/:id/backups/:backupId/restore', async (req, res) => {
  try {
    const createSafetySnapshot = req.body?.createSafetySnapshot !== false;
    await serverManager.restoreServerBackup(
      req.params.id,
      req.params.backupId,
      req.user!.username,
      createSafetySnapshot
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.get('/:id/backups/:backupId/download', (req, res) => {
  try {
    const { row, filePath } = serverManager.getBackupDownload(req.params.id, req.params.backupId);
    res.download(filePath, row.file_name);
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.delete('/:id/backups/:backupId', (req, res) => {
  try {
    serverManager.deleteServerBackup(req.params.id, req.params.backupId);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// --- Server Properties & Mod Config Files ---
serversRouter.get('/:id/properties', (req, res) => {
  try {
    res.json({ properties: serverManager.getProperties(req.params.id) });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.put('/:id/properties', async (req, res) => {
  const updates = req.body?.properties;
  if (!updates || typeof updates !== 'object') {
    res.status(400).json({ error: 'properties object required' });
    return;
  }
  try {
    const properties = await serverManager.updateProperties(req.params.id, updates);
    res.json({ properties });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.get('/:id/configs', (req, res) => {
  try {
    res.json({ files: serverManager.listConfigs(req.params.id) });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.get('/:id/configs/file', (req, res) => {
  const filePath = String(req.query.path || '');
  if (!filePath) {
    res.status(400).json({ error: 'path query param required' });
    return;
  }
  try {
    res.json(serverManager.readConfig(req.params.id, filePath));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

serversRouter.put('/:id/configs/file', async (req, res) => {
  const schema = z.object({ path: z.string().min(1), content: z.string() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'path and content are required' });
    return;
  }
  try {
    await serverManager.writeConfig(req.params.id, parsed.data.path, parsed.data.content);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
