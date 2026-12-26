import { db } from '../db.js';
import {
  extractAutoModpackFingerprintFromLine,
  serializeFingerprint,
} from './automodpack.js';

export type ActivityType = 'join' | 'leave' | 'sync' | 'backup' | 'mod' | 'power' | 'action';

export interface ActivityEvent {
  id: string;
  type: ActivityType;
  text: string;
  ts: string;
}

export interface ConnectionRejection {
  player: string;
  reason: string;
  ts: string;
}

export interface LiveServerState {
  onlinePlayers: string[];
  bootStage: string;
  bootDetail: string | null;
  bootProgress: number;
  bootStartedAt: string | null;
  bootError: string | null;
  recentActivity: ActivityEvent[];
  pendingChanges: number;
  lastRejection: ConnectionRejection | null;
}

export type StateListener = (state: LiveServerState) => void;
export type LiveLogHook = (serverId: string, line: string) => void;

interface InternalState {
  onlinePlayers: Set<string>;
  bootStage: string;
  bootDetail: string | null;
  bootProgress: number;
  bootStartedAt: string | null;
  bootError: string | null;
  lastHeartbeatAt: number;
  downloadFileCount: number;
  recentActivity: ActivityEvent[];
  pendingChanges: number;
  lastRejection: ConnectionRejection | null;
}

const MAX_EVENTS = 50;

function extractDownloadTarget(line: string): string | null {
  // Match URLs or jar/zip filenames
  const urlMatch = line.match(/https?:\/\/\S+\/([^/\s?#]+)/i);
  if (urlMatch?.[1]) return urlMatch[1];
  const fileMatch = line.match(/\b([A-Za-z0-9._-]+\.(?:jar|zip|json|tar\.gz|xz|sh))\b/i);
  if (fileMatch?.[1]) return fileMatch[1];
  const dlMatch = line.match(/(?:Downloading|Fetching)\s+(.{4,64}?)(?:\s*(?:\.\.\.|$|from\s+http))/i);
  if (dlMatch?.[1]) return dlMatch[1].trim();
  return null;
}

function cleanSnippet(line: string): string {
  const stripped = line
    .replace(/^\[[\d:.\-T\s]+\]\s*/g, '')
    .replace(/^\[[^\]]+\/(?:INFO|WARN|ERROR)\]:?\s*/i, '')
    .replace(/^\[init\]\s*/i, '')
    .trim();
  if (stripped.length <= 96) return stripped;
  return `${stripped.slice(0, 93)}...`;
}

class ActivityTracker {
  private states = new Map<string, InternalState>();
  private stateListeners = new Map<string, Set<StateListener>>();
  private liveLogHook: LiveLogHook | null = null;

  setLiveLogHook(hook: LiveLogHook | null): void {
    this.liveLogHook = hook;
  }

  private getOrCreate(serverId: string): InternalState {
    let s = this.states.get(serverId);
    if (!s) {
      s = {
        onlinePlayers: new Set(),
        bootStage: 'Idle',
        bootDetail: null,
        bootProgress: 0,
        bootStartedAt: null,
        bootError: null,
        lastHeartbeatAt: 0,
        downloadFileCount: 0,
        recentActivity: [],
        pendingChanges: 0,
        lastRejection: null,
      };
      this.states.set(serverId, s);
    }
    return s;
  }

  private emitState(serverId: string): void {
    const listeners = this.stateListeners.get(serverId);
    if (!listeners || listeners.size === 0) return;
    const snapshot = this.getState(serverId);
    for (const fn of listeners) {
      try {
        fn(snapshot);
      } catch {
        // ignore listener errors
      }
    }
  }

  subscribeState(serverId: string, listener: StateListener): () => void {
    let set = this.stateListeners.get(serverId);
    if (!set) {
      set = new Set();
      this.stateListeners.set(serverId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.stateListeners.delete(serverId);
      }
    };
  }

  recordEvent(serverId: string, type: ActivityType, text: string): void {
    const s = this.getOrCreate(serverId);
    s.recentActivity.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      type,
      text,
      ts: new Date().toISOString(),
    });
    if (s.recentActivity.length > MAX_EVENTS) {
      s.recentActivity.length = MAX_EVENTS;
    }
  }

  markStarting(serverId: string): void {
    const s = this.getOrCreate(serverId);
    s.onlinePlayers.clear();
    s.bootStage = 'Preparing server runtime...';
    s.bootDetail = 'Checking container image & configuration';
    s.bootProgress = 5;
    s.bootStartedAt = new Date().toISOString();
    s.bootError = null;
    s.lastHeartbeatAt = Date.now();
    s.downloadFileCount = 0;
    s.pendingChanges = 0;
    this.recordEvent(serverId, 'power', 'Server starting up');
    this.emitState(serverId);
  }

  updateBootProgress(
    serverId: string,
    progress: number,
    stage: string,
    detail?: string | null,
    opts?: { allowDecrease?: boolean }
  ): void {
    const s = this.getOrCreate(serverId);
    const clamped = Math.max(0, Math.min(100, Math.round(progress)));
    const nextProgress = opts?.allowDecrease ? clamped : Math.max(s.bootProgress, clamped);
    const nextDetail = detail !== undefined ? detail : s.bootDetail;

    const changed =
      nextProgress !== s.bootProgress ||
      stage !== s.bootStage ||
      nextDetail !== s.bootDetail;

    s.bootProgress = nextProgress;
    s.bootStage = stage;
    s.bootDetail = nextDetail;
    s.bootError = null;

    if (changed) {
      this.emitState(serverId);
    }
  }

  markBootError(serverId: string, message: string): void {
    const s = this.getOrCreate(serverId);
    s.bootStage = 'Startup failed';
    s.bootDetail = message;
    s.bootError = message;
    s.bootProgress = 0;
    s.bootStartedAt = null;
    this.recordEvent(serverId, 'power', `Startup failed: ${message}`);
    this.emitState(serverId);
  }

  markStopped(serverId: string): void {
    const s = this.getOrCreate(serverId);
    s.onlinePlayers.clear();
    s.bootStage = 'Stopped';
    s.bootDetail = null;
    s.bootProgress = 0;
    s.bootStartedAt = null;
    s.bootError = null;
    s.downloadFileCount = 0;
    s.pendingChanges = 0;
    this.recordEvent(serverId, 'power', 'Server stopped');
    this.emitState(serverId);
  }

  markPendingChange(serverId: string, isRunning: boolean): void {
    if (!isRunning) return;
    const s = this.getOrCreate(serverId);
    s.pendingChanges += 1;
    this.emitState(serverId);
  }

  clearPendingChanges(serverId: string): void {
    const s = this.getOrCreate(serverId);
    s.pendingChanges = 0;
    this.emitState(serverId);
  }

  setOnlinePlayers(serverId: string, players: string[]): void {
    const s = this.getOrCreate(serverId);
    s.onlinePlayers = new Set(players);
  }

  ingestLogLine(serverId: string, line: string, opts?: { isReplay?: boolean }): void {
    const s = this.getOrCreate(serverId);
    const prevStage = s.bootStage;
    const prevDetail = s.bootDetail;
    const prevProgress = s.bootProgress;

    if (!opts?.isReplay && this.liveLogHook) {
      try {
        this.liveLogHook(serverId, line);
      } catch {
        // ignore hook errors
      }
    }

    // Capture AutoModpack v5 signing key (#amp2=) or v4 certificate fingerprint
    const fp = extractAutoModpackFingerprintFromLine(line);
    if (fp) {
      try {
        db.prepare('UPDATE servers SET automodpack_fingerprint = ? WHERE id = ?').run(
          serializeFingerprint(fp),
          serverId
        );
      } catch {
        // ignore if server deleted
      }
    }

    const isBooting = s.bootProgress > 0 && s.bootProgress < 100;

    // Boot milestones (monotonic progress from 5% -> 100%)
    if (/Done \([\d.]+s\)!|Done!\s*\(Simulated/i.test(line)) {
      s.bootStage = 'Online';
      s.bootDetail = null;
      s.bootProgress = 100;
      this.recordEvent(serverId, 'power', 'Server is online and ready for players');
    } else if (/Pulling itzg\/minecraft-server/i.test(line)) {
      s.bootStage = 'Downloading server image (first run)...';
      s.bootDetail = 'Connecting to Docker registry';
      s.bootProgress = Math.max(s.bootProgress, 8);
    } else if (/Pulled itzg\/minecraft-server.*successfully/i.test(line)) {
      s.bootStage = 'Server image downloaded';
      s.bootDetail = 'Creating Minecraft container...';
      s.bootProgress = Math.max(s.bootProgress, 30);
    } else if (/\[init\]\s*(?:Running as|Checking version|Resolved version|Getting version|Switching to user)/i.test(line)) {
      s.bootStage = 'Resolving Minecraft & loader version...';
      s.bootDetail = cleanSnippet(line);
      s.bootProgress = Math.max(s.bootProgress, 32);
    } else if (
      /(?:\[init\]|mc-image-helper|installer|fabric|paper|forge|neoforge|curl|wget).*(?:Downloading|Fetching)/i.test(line) ||
      /^\s*(?:Downloading|Fetching)\s+/i.test(line)
    ) {
      s.downloadFileCount += 1;
      const target = extractDownloadTarget(line);
      const pctMatch = line.match(/\b(\d{1,3}(?:\.\d+)?)%/);
      const countMatch = line.match(/(\d+)\s*\/\s*(\d+)/);

      let nextPct = Math.min(56, 34 + s.downloadFileCount * 2);
      if (countMatch) {
        const cur = Number(countMatch[1]);
        const tot = Number(countMatch[2]);
        if (tot > 0 && cur <= tot) {
          nextPct = Math.max(nextPct, 34 + Math.round((cur / tot) * 22));
        }
      } else if (pctMatch) {
        const pct = Math.min(100, Number(pctMatch[1]));
        nextPct = Math.max(nextPct, 34 + Math.round(pct * 0.22));
      }

      s.bootStage = 'Downloading Minecraft & loader files...';
      s.bootDetail = target
        ? `Downloading ${target}${pctMatch ? ` (${pctMatch[1]}%)` : ''}`
        : cleanSnippet(line);
      s.bootProgress = Math.max(s.bootProgress, Math.min(56, nextPct));
    } else if (/(?:Unpacking|Extracting|Patching|Applying patches|Decompiling|Remapping|Installing (?:Neo)?Forge|Building processors)/i.test(line)) {
      s.bootStage = 'Installing loader & patching server jar...';
      s.bootDetail = cleanSnippet(line);
      s.bootProgress = Math.max(s.bootProgress, Math.min(58, Math.max(44, s.bootProgress + 2)));
    } else if (
      /Loading Minecraft .+ with Fabric Loader|ModLauncher running|Starting org\.bukkit\.craftbukkit|Starting net\.minecraft\.server|\[init\]\s*Starting server/i.test(
        line
      )
    ) {
      s.bootStage = 'Launching Minecraft runtime...';
      s.bootDetail = cleanSnippet(line);
      s.bootProgress = Math.max(s.bootProgress, 58);
    } else if (/Loading (\d+) mods|Loaded (\d+) server|Found mod file|Loading server plugin/i.test(line)) {
      const m = line.match(/Loading (\d+) mods|Loaded (\d+) server/i);
      const count = m ? m[1] || m[2] : null;
      s.bootStage = count ? `Loading ${count} mods & libraries...` : 'Loading mods & plugins...';
      s.bootDetail = cleanSnippet(line);
      s.bootProgress = Math.max(s.bootProgress, Math.min(70, Math.max(62, s.bootProgress + 1)));
    } else if (
      /Starting minecraft server version|Loading properties|Default game type|Generating keypair|Starting Minecraft server on/i.test(
        line
      )
    ) {
      s.bootStage = 'Initializing Minecraft server...';
      s.bootDetail = cleanSnippet(line);
      s.bootProgress = Math.max(s.bootProgress, 72);
    } else if (/Preparing level\b/i.test(line)) {
      s.bootStage = 'Loading world data...';
      s.bootDetail = cleanSnippet(line);
      s.bootProgress = Math.max(s.bootProgress, 75);
    } else if (/Preparing start region for dimension/i.test(line)) {
      s.bootStage = 'Preparing world dimensions...';
      s.bootDetail = cleanSnippet(line);
      s.bootProgress = Math.max(s.bootProgress, 77);
    } else if (/Preparing spawn area:\s*(\d+)%/i.test(line)) {
      const m = line.match(/Preparing spawn area:\s*(\d+)%/i);
      const pct = m ? Math.min(100, Number(m[1])) : 50;
      s.bootStage = `Preparing spawn area (${pct}%)...`;
      s.bootDetail = `Generating & loading spawn chunks`;
      s.bootProgress = Math.max(s.bootProgress, Math.min(93, 77 + Math.round(pct * 0.16)));
    } else if (/Time elapsed:\s*\d+\s*ms/i.test(line)) {
      s.bootStage = 'World ready, finalizing services...';
      s.bootDetail = cleanSnippet(line);
      s.bootProgress = Math.max(s.bootProgress, 93);
    } else if (/AutoModpack.*(?:Generating|Creating|Scanning|Hashing|Updating modpack)/i.test(line)) {
      s.bootStage = 'Building AutoModpack client manifest...';
      s.bootDetail = cleanSnippet(line);
      s.bootProgress = Math.max(s.bootProgress, 94);
    } else if (/Starting modpack host server|Hosting modpack/i.test(line)) {
      s.bootStage = 'AutoModpack client sync ready';
      s.bootDetail = cleanSnippet(line);
      s.bootProgress = Math.max(s.bootProgress, 96);
      this.recordEvent(serverId, 'sync', 'AutoModpack client sync host online');
    } else if (/RCON running on/i.test(line)) {
      s.bootStage = 'Network & RCON ready, finishing boot...';
      s.bootDetail = cleanSnippet(line);
      s.bootProgress = Math.max(s.bootProgress, 97);
    } else if (isBooting && !line.startsWith('>')) {
      // Gentle heartbeat update while container is actively printing startup/download output
      const now = Date.now();
      const snippet = cleanSnippet(line);
      if (snippet.length >= 6 && now - s.lastHeartbeatAt >= 1200) {
        s.lastHeartbeatAt = now;
        s.bootDetail = snippet;
        // Nudge within current phase ceiling so progress stays alive without overshooting
        const ceiling =
          s.bootProgress < 55 ? 54 : s.bootProgress < 70 ? 69 : s.bootProgress < 92 ? 91 : s.bootProgress;
        if (s.bootProgress < ceiling) {
          s.bootProgress += 1;
        }
      }
    }

    let stateChanged =
      s.bootStage !== prevStage ||
      s.bootDetail !== prevDetail ||
      s.bootProgress !== prevProgress;

    // Player join / leave
    const joinMatch = line.match(/:\s*([A-Za-z0-9_]{2,16}) joined the game/);
    if (joinMatch) {
      const name = joinMatch[1];
      s.onlinePlayers.add(name);
      s.lastRejection = null;
      this.recordEvent(serverId, 'join', `${name} joined the game`);
      this.emitState(serverId);
      return;
    }

    const rejectMatch = line.match(/:\s*([A-Za-z0-9_]{2,16}) \([^)]+\) lost connection:\s*(.+)$/);
    if (rejectMatch) {
      const player = rejectMatch[1];
      const reason = rejectMatch[2].trim();
      if (!/disconnected/i.test(reason)) {
        s.lastRejection = { player, reason, ts: new Date().toISOString() };
        this.recordEvent(serverId, 'action', `${player} blocked: ${reason}`);
        stateChanged = true;
      }
      if (stateChanged) this.emitState(serverId);
      return;
    }

    const leaveMatch = line.match(/:\s*([A-Za-z0-9_]{2,16}) left the game/);
    if (leaveMatch) {
      const name = leaveMatch[1];
      s.onlinePlayers.delete(name);
      this.recordEvent(serverId, 'leave', `${name} left the game`);
      this.emitState(serverId);
      return;
    }

    // AutoModpack client download event
    const syncMatch = line.match(/AutoModpack.*(?:sending|synced|downloading).*?([A-Za-z0-9_]{2,16})/i);
    if (syncMatch) {
      this.recordEvent(serverId, 'sync', `AutoModpack synced mods to ${syncMatch[1]}`);
      stateChanged = true;
    }

    if (stateChanged) {
      this.emitState(serverId);
    }
  }

  getState(serverId: string): LiveServerState {
    const s = this.getOrCreate(serverId);
    return {
      onlinePlayers: Array.from(s.onlinePlayers),
      bootStage: s.bootStage,
      bootDetail: s.bootDetail,
      bootProgress: s.bootProgress,
      bootStartedAt: s.bootStartedAt,
      bootError: s.bootError,
      recentActivity: s.recentActivity.slice(0, 15),
      pendingChanges: s.pendingChanges,
      lastRejection: s.lastRejection,
    };
  }

  clearServer(serverId: string): void {
    this.states.delete(serverId);
    this.stateListeners.delete(serverId);
  }
}

export const activityTracker = new ActivityTracker();
