import express, { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import type { ModSide, ServerLoader } from '../db.js';
import { searchMods, type ProviderSourceFilter } from '../providers/index.js';
import { serverManager } from '../services/serverManager.js';

export const modsRouter = Router();
modsRouter.use(requireAuth);

// Unified cached & deduplicated search across Modrinth, CurseForge, Hangar, and SpigotMC
modsRouter.get('/search', async (req, res) => {
  const source = String(req.query.source || 'all') as ProviderSourceFilter;
  const query = String(req.query.q || '');
  const loader = String(req.query.loader || 'fabric') as ServerLoader;
  const mcVersion = String(req.query.mcVersion || '1.21.1');
  const limit = Math.min(40, Math.max(1, Number(req.query.limit || 20)));
  const offset = Math.max(0, Number(req.query.offset || 0));

  try {
    const result = await searchMods(source, { query, loader, mcVersion, limit, offset });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// List mods installed on a server
modsRouter.get('/servers/:serverId', (req, res) => {
  const server = serverManager.getServerRow(req.params.serverId);
  if (!server) {
    res.status(404).json({ error: 'Server not found' });
    return;
  }
  res.json({ mods: serverManager.listInstalledMods(req.params.serverId) });
});

// 1-click install from Modrinth, CurseForge, Hangar, or SpigotMC
const installProviderSchema = z.object({
  source: z.enum(['modrinth', 'curseforge', 'hangar', 'spigot']),
  externalId: z.string().min(1),
  overrideSide: z.enum(['both', 'client', 'server']).optional(),
  installDependencies: z.boolean().default(true),
});

modsRouter.post('/servers/:serverId/install', async (req, res) => {
  const parsed = installProviderSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid install payload' });
    return;
  }
  try {
    const result = await serverManager.installModFromProvider(
      req.params.serverId,
      parsed.data.source,
      parsed.data.externalId,
      {
        overrideSide: parsed.data.overrideSide,
        installDependencies: parsed.data.installDependencies,
      }
    );
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 1-click install from Direct .jar URL or GitHub Releases repo URL
const installUrlSchema = z.object({
  url: z.string().url(),
  side: z.enum(['both', 'client', 'server']).default('both'),
  customName: z.string().max(80).optional(),
});

modsRouter.post('/servers/:serverId/install-url', async (req, res) => {
  const parsed = installUrlSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid URL to a .jar or GitHub repository' });
    return;
  }
  try {
    const installed = await serverManager.installModFromUrl(
      req.params.serverId,
      parsed.data.url,
      parsed.data.side,
      parsed.data.customName
    );
    res.status(201).json({ installed: [installed], warnings: [] });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Drag-and-drop raw .jar upload (works for CurseForge-exclusive or custom mods with zero API keys!)
modsRouter.post(
  '/servers/:serverId/upload',
  express.raw({ type: ['application/octet-stream', 'application/java-archive'], limit: '100mb' }),
  async (req, res) => {
    try {
      const fileName = decodeURIComponent(
        String(req.headers['x-file-name'] || req.query.fileName || 'uploaded-mod.jar')
      );
      const rawSide = String(req.headers['x-mod-side'] || req.query.side || 'both');
      const side: ModSide =
        rawSide === 'client' || rawSide === 'server' || rawSide === 'both' ? rawSide : 'both';

      if (!Buffer.isBuffer(req.body)) {
        res.status(400).json({ error: 'Expected raw .jar binary upload' });
        return;
      }

      const installed = await serverManager.installUploadedMod(
        req.params.serverId,
        fileName,
        req.body,
        side
      );
      res.status(201).json({ installed: [installed], warnings: [] });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  }
);

// Uninstall a mod from a server
modsRouter.delete('/servers/:serverId/:modId', async (req, res) => {
  try {
    await serverManager.uninstallMod(req.params.serverId, req.params.modId);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});
