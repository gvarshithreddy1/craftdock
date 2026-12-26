import fs from 'node:fs';
import path from 'node:path';
import { readServerProperties } from './configManager.js';
import { activityTracker } from './activityParser.js';

export interface PlayerEntry {
  uuid?: string;
  name: string;
  level?: number;
  reason?: string;
  created?: string;
}

export interface PlayersSnapshot {
  online: string[];
  ops: PlayerEntry[];
  whitelist: PlayerEntry[];
  whitelistEnabled: boolean;
  banned: PlayerEntry[];
}

function readJsonArray<T>(filePath: string): T[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function parseRconListOutput(output: string): string[] {
  // Standard: "There are 2 of a max of 10 players online: Alex, Sam"
  const idx = output.indexOf(':');
  if (idx === -1) return [];
  const tail = output.slice(idx + 1).trim();
  if (!tail) return [];
  return tail
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[A-Za-z0-9_]{2,16}$/.test(s));
}

export function getPlayersSnapshot(serverId: string, serverDir: string): PlayersSnapshot {
  const live = activityTracker.getState(serverId);
  const ops = readJsonArray<PlayerEntry>(path.join(serverDir, 'ops.json'));
  const whitelist = readJsonArray<PlayerEntry>(path.join(serverDir, 'whitelist.json'));
  const banned = readJsonArray<PlayerEntry>(path.join(serverDir, 'banned-players.json'));
  const props = readServerProperties(serverDir);

  return {
    online: live.onlinePlayers,
    ops,
    whitelist,
    whitelistEnabled: props['white-list'] === 'true',
    banned,
  };
}

export type PlayerActionType =
  | 'op'
  | 'deop'
  | 'kick'
  | 'ban'
  | 'pardon'
  | 'gamemode'
  | 'whitelist_add'
  | 'whitelist_remove'
  | 'whitelist_on'
  | 'whitelist_off'
  | 'broadcast'
  | 'set_day_clear'
  | 'keep_inventory_on'
  | 'keep_inventory_off'
  | 'teleport';

export function buildMinecraftCommand(
  action: PlayerActionType,
  params: { player?: string; value?: string; target?: string }
): { commands: string[]; activityText: string } {
  const safePlayer = (params.player || '').replace(/[^A-Za-z0-9_]/g, '');
  const safeTarget = (params.target || '').replace(/[^A-Za-z0-9_]/g, '');
  const safeValue = (params.value || '').replace(/[\r\n]/g, ' ').trim();

  switch (action) {
    case 'op':
      if (!safePlayer) throw new Error('Player name required');
      return { commands: [`op ${safePlayer}`], activityText: `Granted OP to ${safePlayer}` };
    case 'deop':
      if (!safePlayer) throw new Error('Player name required');
      return { commands: [`deop ${safePlayer}`], activityText: `Removed OP from ${safePlayer}` };
    case 'kick':
      if (!safePlayer) throw new Error('Player name required');
      return {
        commands: [safeValue ? `kick ${safePlayer} ${safeValue}` : `kick ${safePlayer}`],
        activityText: `Kicked ${safePlayer}`,
      };
    case 'ban':
      if (!safePlayer) throw new Error('Player name required');
      return {
        commands: [safeValue ? `ban ${safePlayer} ${safeValue}` : `ban ${safePlayer}`],
        activityText: `Banned ${safePlayer}`,
      };
    case 'pardon':
      if (!safePlayer) throw new Error('Player name required');
      return { commands: [`pardon ${safePlayer}`], activityText: `Unbanned ${safePlayer}` };
    case 'gamemode': {
      if (!safePlayer) throw new Error('Player name required');
      const mode = ['survival', 'creative', 'adventure', 'spectator'].includes(safeValue)
        ? safeValue
        : 'survival';
      return {
        commands: [`gamemode ${mode} ${safePlayer}`],
        activityText: `Set ${safePlayer} to ${mode}`,
      };
    }
    case 'teleport':
      if (!safePlayer || !safeTarget) throw new Error('Player and target required');
      return {
        commands: [`tp ${safePlayer} ${safeTarget}`],
        activityText: `Teleported ${safePlayer} to ${safeTarget}`,
      };
    case 'whitelist_add':
      if (!safePlayer) throw new Error('Player name required');
      return {
        commands: [`whitelist add ${safePlayer}`],
        activityText: `Whitelisted ${safePlayer}`,
      };
    case 'whitelist_remove':
      if (!safePlayer) throw new Error('Player name required');
      return {
        commands: [`whitelist remove ${safePlayer}`],
        activityText: `Removed ${safePlayer} from whitelist`,
      };
    case 'whitelist_on':
      return { commands: ['whitelist on'], activityText: 'Enabled server whitelist' };
    case 'whitelist_off':
      return { commands: ['whitelist off'], activityText: 'Disabled server whitelist' };
    case 'broadcast':
      if (!safeValue) throw new Error('Message required');
      return { commands: [`say ${safeValue}`], activityText: `Broadcast: "${safeValue}"` };
    case 'set_day_clear':
      return {
        commands: ['time set day', 'weather clear'],
        activityText: 'Set time to Day & cleared weather',
      };
    case 'keep_inventory_on':
      return {
        commands: ['gamerule keepInventory true'],
        activityText: 'Enabled Keep Inventory',
      };
    case 'keep_inventory_off':
      return {
        commands: ['gamerule keepInventory false'],
        activityText: 'Disabled Keep Inventory',
      };
  }
}
