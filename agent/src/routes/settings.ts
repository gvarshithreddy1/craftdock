import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, requireAuth } from '../auth.js';
import { deleteAppSetting, setAppSetting } from '../db.js';
import { getCurseForgeApiKeyInfo, verifyCurseForgeApiKey } from '../providers/index.js';
import {
  GEMINI_AVAILABLE_MODELS,
  getGeminiConfig,
  verifyGeminiApiKey,
} from '../services/geminiBridge.js';
import { searchCache } from '../utils/cache.js';

export const settingsRouter = Router();
settingsRouter.use(requireAuth);

settingsRouter.get('/integrations', (_req, res) => {
  const cf = getCurseForgeApiKeyInfo();
  const gem = getGeminiConfig();
  res.json({
    curseforge: {
      configured: cf.source !== 'none',
      source: cf.source,
    },
    gemini: {
      configured: gem.source !== 'none',
      source: gem.source,
      model: gem.model,
      availableModels: GEMINI_AVAILABLE_MODELS,
    },
  });
});

settingsRouter.put('/curseforge', requireAdmin, async (req, res) => {
  const schema = z.object({ apiKey: z.string() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'apiKey string is required' });
    return;
  }

  const trimmed = parsed.data.apiKey.trim();
  if (!trimmed) {
    deleteAppSetting('curseforge_api_key');
    searchCache.clear();
    res.json({ configured: false, source: 'none' });
    return;
  }

  const valid = await verifyCurseForgeApiKey(trimmed);
  if (!valid) {
    res.status(400).json({
      error: 'CurseForge rejected this API key. Double-check the key from console.curseforge.com.',
    });
    return;
  }

  setAppSetting('curseforge_api_key', trimmed);
  searchCache.clear();
  res.json({ configured: true, source: 'db' });
});

settingsRouter.put('/gemini', requireAdmin, async (req, res) => {
  const schema = z.object({
    apiKey: z.string().optional(),
    model: z.string().min(3).max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid Gemini configuration' });
    return;
  }

  if (parsed.data.model !== undefined) {
    setAppSetting('gemini_model', parsed.data.model.trim());
  }

  if (parsed.data.apiKey !== undefined) {
    const trimmed = parsed.data.apiKey.trim();
    if (!trimmed) {
      deleteAppSetting('gemini_api_key');
    } else {
      const check = await verifyGeminiApiKey(trimmed);
      if (!check.ok) {
        res.status(400).json({
          error: `Gemini rejected this API key: ${check.error || 'Invalid key'}`,
        });
        return;
      }
      setAppSetting('gemini_api_key', trimmed);
    }
  }

  const gem = getGeminiConfig();
  res.json({
    configured: gem.source !== 'none',
    source: gem.source,
    model: gem.model,
    availableModels: GEMINI_AVAILABLE_MODELS,
  });
});
