import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { db, getAppSetting, type InstalledModRow, type ServerRow } from '../db.js';
import { activityTracker } from './activityParser.js';

export const GEMINI_BUILTIN_SLUG = 'craftdock-gemini';
export const GEMINI_BUILTIN_EXTERNAL_ID = 'craftdock-gemini-builtin';
export const GEMINI_BUILTIN_VERSION = '1.0.0';
export const GEMINI_BUILTIN_FILENAME = 'craftdock-gemini-1.0.0.jar';
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

export const GEMINI_AVAILABLE_MODELS = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', description: 'Fast, smart, best for live chat' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', description: 'Ultra-fast & lightweight' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro', description: 'Deep reasoning for complex builds' },
  { id: 'gemini-2.0-flash', label: 'Gemini 2.0 Flash', description: 'Previous-gen fast flash model' },
] as const;

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const MAX_HISTORY_TURNS = 8;
const HISTORY_TTL_MS = 30 * 60 * 1000;
const PER_PLAYER_COOLDOWN_MS = 2500;

interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

interface HistoryBucket {
  messages: ChatMessage[];
  updatedAt: number;
}

export interface GeminiTrigger {
  player: string;
  action: 'ask' | 'clear' | 'help';
  prompt: string;
}

const histories = new Map<string, HistoryBucket>();
const inFlightKeys = new Set<string>();
const lastRequestByPlayer = new Map<string, number>();

export function getGeminiConfig(): {
  apiKey: string;
  source: 'db' | 'env' | 'none';
  model: string;
} {
  const dbKey = (getAppSetting('gemini_api_key') || '').trim();
  const dbModel = (getAppSetting('gemini_model') || '').trim();
  const model = dbModel || config.geminiModel || DEFAULT_GEMINI_MODEL;

  if (dbKey) return { apiKey: dbKey, source: 'db', model };
  if (config.geminiApiKey.trim()) {
    return { apiKey: config.geminiApiKey.trim(), source: 'env', model };
  }
  return { apiKey: '', source: 'none', model };
}

export async function verifyGeminiApiKey(
  apiKey: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const url = `${GEMINI_API_BASE}/models?pageSize=1&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': config.userAgent },
    });
    if (res.ok) return { ok: true };
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    return {
      ok: false,
      error: body?.error?.message || `Gemini API returned HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not reach Google Gemini API',
    };
  }
}

export function getBuiltInGeminiFabricJarPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // Works from both agent/src/services and agent/dist/services
  return path.resolve(here, '..', '..', 'assets', 'mods', 'craftdock-gemini-fabric.jar');
}

/**
 * Installs or removes the built-in server-side `/gemini` Fabric mod according to server.gemini_enabled.
 * Marked side='server' so AutoModpack automatically excludes it from client downloads.
 */
export function syncBuiltInGeminiMod(server: ServerRow, serverDir: string): boolean {
  if (server.loader !== 'fabric') return false;

  const modsDir = path.join(serverDir, 'mods');
  const targetPath = path.join(modsDir, GEMINI_BUILTIN_FILENAME);
  const existingRow = db
    .prepare(
      `SELECT id, install_path FROM installed_mods WHERE server_id = ? AND slug = ?`
    )
    .get(server.id, GEMINI_BUILTIN_SLUG) as { id: string; install_path: string } | undefined;

  if (!server.gemini_enabled) {
    if (fs.existsSync(targetPath)) {
      try {
        fs.unlinkSync(targetPath);
      } catch {
        // ignore
      }
    }
    if (existingRow) {
      if (existingRow.install_path && fs.existsSync(existingRow.install_path)) {
        try {
          fs.unlinkSync(existingRow.install_path);
        } catch {
          // ignore
        }
      }
      db.prepare('DELETE FROM installed_mods WHERE id = ?').run(existingRow.id);
    }
    return false;
  }

  const sourceJar = getBuiltInGeminiFabricJarPath();
  if (!fs.existsSync(sourceJar)) {
    return false;
  }

  fs.mkdirSync(modsDir, { recursive: true });
  const jarData = fs.readFileSync(sourceJar);
  let needsWrite = true;
  if (fs.existsSync(targetPath)) {
    try {
      const current = fs.readFileSync(targetPath);
      if (current.equals(jarData)) needsWrite = false;
    } catch {
      needsWrite = true;
    }
  }
  if (needsWrite) {
    fs.writeFileSync(targetPath, jarData);
  }

  const now = new Date().toISOString();
  if (existingRow) {
    db.prepare(
      `UPDATE installed_mods SET version_id=?, version_number=?, file_name=?, side=?, install_path=?, installed_at=? WHERE id=?`
    ).run(
      GEMINI_BUILTIN_VERSION,
      GEMINI_BUILTIN_VERSION,
      GEMINI_BUILTIN_FILENAME,
      'server',
      targetPath,
      now,
      existingRow.id
    );
  } else {
    db.prepare(
      `INSERT INTO installed_mods
      (id, server_id, source, external_id, slug, name, version_id, version_number, file_name, download_url, icon_url, side, install_path, is_automodpack, is_dependency, installed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      server.id,
      'upload',
      GEMINI_BUILTIN_EXTERNAL_ID,
      GEMINI_BUILTIN_SLUG,
      'CraftDock Gemini (/gemini)',
      GEMINI_BUILTIN_VERSION,
      GEMINI_BUILTIN_VERSION,
      GEMINI_BUILTIN_FILENAME,
      '',
      null,
      'server',
      targetPath,
      0,
      0,
      now
    );
  }

  return true;
}

const MOD_REQ_RE = /\[CRAFTDOCK_GEMINI_REQ\]\s+player=([^\s]+)\s+action=(ask|clear|help)(?:\s+prompt=(.+))?$/;
const CHAT_TRIGGER_RE = /:\s*<([A-Za-z0-9_]{2,16})>\s*(?:!gemini|@gemini)(?:\s+(.*))?$/i;

export function parseGeminiLogTrigger(line: string): GeminiTrigger | null {
  const modMatch = line.match(MOD_REQ_RE);
  if (modMatch) {
    return {
      player: modMatch[1],
      action: modMatch[2] as 'ask' | 'clear' | 'help',
      prompt: (modMatch[3] || '').trim(),
    };
  }

  const chatMatch = line.match(CHAT_TRIGGER_RE);
  if (chatMatch) {
    const player = chatMatch[1];
    const body = (chatMatch[2] || '').trim();
    if (!body) {
      return { player, action: 'help', prompt: '' };
    }
    if (/^(clear|reset)$/i.test(body)) {
      return { player, action: 'clear', prompt: '' };
    }
    return { player, action: 'ask', prompt: body };
  }

  return null;
}

function sanitizeReplyForMinecraft(raw: string): string[] {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, (block) =>
      block.replace(/^```[^\n]*\n?/, '').replace(/```$/, '').trim()
    )
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*#+\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\r/g, '')
    .trim();

  const lines: string[] = [];
  for (const para of cleaned.split('\n')) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    // Word-wrap long lines cleanly for Minecraft chat readability
    let current = '';
    for (const word of trimmed.split(/\s+/)) {
      if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= 200) {
        current += ' ' + word;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    if (lines.length >= 6) break;
  }

  return lines.slice(0, 6);
}

function buildTellrawCommand(
  target: string,
  parts: Array<{ text: string; color?: string; bold?: boolean; italic?: boolean }>
): string {
  return `tellraw ${target} ${JSON.stringify(parts)}`;
}

function resolveChatTarget(player: string): string {
  return /^[A-Za-z0-9_]{2,16}$/.test(player) ? player : '@a';
}

export async function handleGeminiTrigger(opts: {
  server: ServerRow;
  installedMods: InstalledModRow[];
  trigger: GeminiTrigger;
  sendCommand: (cmd: string) => Promise<string>;
}): Promise<void> {
  const { server, installedMods, trigger, sendCommand } = opts;
  if (!server.gemini_enabled) return;

  const target = resolveChatTarget(trigger.player);
  const bucketKey = `${server.id}:${trigger.player.toLowerCase()}`;

  if (trigger.action === 'help') {
    await sendCommand(
      buildTellrawCommand(target, [
        { text: '[Gemini] ', color: 'aqua', bold: true },
        { text: 'Ask me anything with ', color: 'gray' },
        { text: '/gemini <question>', color: 'green' },
        { text: ' or reset memory with ', color: 'gray' },
        { text: '/gemini clear', color: 'yellow' },
      ])
    ).catch(() => {});
    return;
  }

  if (trigger.action === 'clear') {
    histories.delete(bucketKey);
    await sendCommand(
      buildTellrawCommand(target, [
        { text: '[Gemini] ', color: 'aqua', bold: true },
        { text: 'Conversation memory cleared.', color: 'gray' },
      ])
    ).catch(() => {});
    return;
  }

  const prompt = trigger.prompt.trim();
  if (!prompt) return;

  const { apiKey, model } = getGeminiConfig();
  if (!apiKey) {
    await sendCommand(
      buildTellrawCommand(target, [
        { text: '[Gemini] ', color: 'aqua', bold: true },
        {
          text: 'API key not configured yet. Add your Gemini API key in CraftDock -> Settings.',
          color: 'red',
        },
      ])
    ).catch(() => {});
    return;
  }

  // Prevent spam / overlapping concurrent prompts from the same player
  const now = Date.now();
  const lastAt = lastRequestByPlayer.get(bucketKey) || 0;
  if (inFlightKeys.has(bucketKey) || now - lastAt < PER_PLAYER_COOLDOWN_MS) {
    return;
  }
  inFlightKeys.add(bucketKey);
  lastRequestByPlayer.set(bucketKey, now);

  try {
    // Let the player know Gemini is working right away
    await sendCommand(
      buildTellrawCommand('@a', [
        { text: '[Gemini] ', color: 'aqua', bold: true },
        { text: `${trigger.player}: `, color: 'gold' },
        { text: prompt, color: 'white' },
      ])
    ).catch(() => {});

    await sendCommand(
      buildTellrawCommand(target, [
        { text: '[Gemini] ', color: 'aqua', bold: true },
        { text: 'Thinking...', color: 'gray', italic: true },
      ])
    ).catch(() => {});

    const existing = histories.get(bucketKey);
    const historyMessages: ChatMessage[] =
      existing && now - existing.updatedAt < HISTORY_TTL_MS ? [...existing.messages] : [];

    const modList = installedMods
      .filter((m) => !m.is_automodpack && m.slug !== GEMINI_BUILTIN_SLUG)
      .map((m) => m.name)
      .slice(0, 25);

    const systemPrompt = [
      `You are Gemini, a helpful in-game Minecraft AI assistant inside the "${server.name}" server.`,
      `Server details: Minecraft ${server.mc_version}, ${server.loader.toUpperCase()} loader.`,
      modList.length > 0
        ? `Installed mods on this server: ${modList.join(', ')}.`
        : 'This server has no extra content mods installed yet.',
      `Keep answers concise, helpful, and easy to read in Minecraft chat (plain text, no markdown tables or code blocks, ideally 1-4 short sentences unless asked for steps).`,
    ].join(' ');

    const contents = [
      ...historyMessages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
      { role: 'user', parts: [{ text: `${trigger.player} says: ${prompt}` }] },
    ];

    const url = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': config.userAgent,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          maxOutputTokens: 320,
          temperature: 0.7,
        },
      }),
    });

    const data = (await res.json().catch(() => null)) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      error?: { message?: string };
    } | null;

    if (!res.ok) {
      const errMsg = data?.error?.message || `HTTP ${res.status}`;
      await sendCommand(
        buildTellrawCommand(target, [
          { text: '[Gemini] ', color: 'aqua', bold: true },
          { text: `Error: ${errMsg.slice(0, 140)}`, color: 'red' },
        ])
      ).catch(() => {});
      return;
    }

    const replyText =
      data?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('')
        .trim() || '';

    if (!replyText) {
      await sendCommand(
        buildTellrawCommand(target, [
          { text: '[Gemini] ', color: 'aqua', bold: true },
          { text: 'I could not generate a reply for that prompt.', color: 'yellow' },
        ])
      ).catch(() => {});
      return;
    }

    const nextHistory: ChatMessage[] = [
      ...historyMessages,
      { role: 'user' as const, text: `${trigger.player} says: ${prompt}` },
      { role: 'model' as const, text: replyText },
    ].slice(-MAX_HISTORY_TURNS * 2);

    histories.set(bucketKey, { messages: nextHistory, updatedAt: Date.now() });

    const lines = sanitizeReplyForMinecraft(replyText);
    for (let i = 0; i < lines.length; i++) {
      await sendCommand(
        buildTellrawCommand('@a', [
          { text: i === 0 ? '[Gemini] ' : '  ', color: 'aqua', bold: i === 0 },
          { text: lines[i], color: 'white' },
        ])
      ).catch(() => {});
    }

    activityTracker.recordEvent(
      server.id,
      'action',
      `${trigger.player} asked Gemini: "${prompt.slice(0, 48)}${prompt.length > 48 ? '...' : ''}"`
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Request failed';
    await sendCommand(
      buildTellrawCommand(target, [
        { text: '[Gemini] ', color: 'aqua', bold: true },
        { text: `Could not reach Gemini: ${msg.slice(0, 120)}`, color: 'red' },
      ])
    ).catch(() => {});
  } finally {
    inFlightKeys.delete(bucketKey);
  }
}

export function clearGeminiHistoryForServer(serverId: string): void {
  for (const key of histories.keys()) {
    if (key.startsWith(`${serverId}:`)) {
      histories.delete(key);
    }
  }
}
