import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { getAppSetting, setAppSetting } from '../db.js';

export type TunnelStatus =
  | 'idle'
  | 'stopped'
  | 'downloading'
  | 'awaiting_claim'
  | 'connecting'
  | 'connected'
  | 'system_running'
  | 'error';

export interface TunnelState {
  status: TunnelStatus;
  publicAddress: string | null;
  claimUrl: string | null;
  detail: string | null;
  error: string | null;
  managed: boolean;
  systemDetected: boolean;
  systemServiceInstalled: boolean;
  updatedAt: string;
}

const PLAYIT_RELEASES_API = 'https://api.github.com/repos/playit-cloud/playit-agent/releases/latest';
const CLAIM_URL_RE = /(https?:\/\/playit\.gg\/claim\/[A-Za-z0-9_-]+)/i;
const PUBLIC_ADDR_RE = /\b([a-z0-9-]+\.(?:gl\.joinmc\.link|joinmc\.link|tun\.ply\.gg|gl\.at\.ply\.gg|ply\.gg)(?::\d{2,5})?)\b/i;

let proc: ChildProcess | null = null;
let state: TunnelState = {
  status: 'idle',
  publicAddress: null,
  claimUrl: null,
  detail: null,
  error: null,
  managed: false,
  systemDetected: false,
  systemServiceInstalled: false,
  updatedAt: new Date().toISOString(),
};

function updateState(patch: Partial<TunnelState>): TunnelState {
  state = {
    ...state,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  return state;
}

function getManagedPlayitBinPath(): string {
  const name = process.platform === 'win32' ? 'playit.exe' : 'playit';
  return path.join(config.dataDir, 'bin', name);
}

function getManagedPlayitSecretPath(): string {
  return path.join(config.dataDir, 'playit.toml');
}

function isSystemPlayitRunning(): boolean {
  if (process.platform === 'win32') return false;
  try {
    const res = spawnSync('pgrep', ['-f', 'playitd|/opt/playit/agent'], {
      encoding: 'utf8',
      timeout: 1500,
    });
    return res.status === 0 && Boolean(res.stdout?.trim());
  } catch {
    return false;
  }
}

function isSystemPlayitInstalled(): boolean {
  if (process.platform !== 'linux') return false;
  if (fs.existsSync('/opt/playit/playitd') || fs.existsSync('/usr/lib/systemd/system/playit.service')) {
    return true;
  }
  try {
    const res = spawnSync('systemctl', ['list-unit-files', 'playit.service'], {
      encoding: 'utf8',
      timeout: 1500,
    });
    return res.status === 0 && (res.stdout || '').includes('playit.service');
  } catch {
    return false;
  }
}

export function getTunnelState(): TunnelState {
  const savedAddr = (getAppSetting('cloud_vault_public_address') || '').trim() || null;
  const sysRunning = isSystemPlayitRunning();
  const sysInstalled = isSystemPlayitInstalled();

  if (proc && !proc.killed) {
    return {
      ...state,
      publicAddress: state.publicAddress || savedAddr,
      systemDetected: sysRunning,
      systemServiceInstalled: sysInstalled,
    };
  }

  if (sysRunning) {
    return {
      status: 'system_running',
      publicAddress: savedAddr,
      claimUrl: null,
      detail: savedAddr
        ? `playit.gg is running on this PC (${savedAddr})`
        : 'System playit.gg agent is running on this PC',
      error: null,
      managed: false,
      systemDetected: true,
      systemServiceInstalled: sysInstalled,
      updatedAt: new Date().toISOString(),
    };
  }

  const hasSavedTunnel = Boolean(savedAddr || fs.existsSync(getManagedPlayitSecretPath()));
  const nextStatus: TunnelStatus =
    state.status === 'downloading' || state.status === 'error'
      ? state.status
      : hasSavedTunnel
        ? 'stopped'
        : 'idle';

  return {
    ...state,
    status: nextStatus,
    publicAddress: savedAddr,
    detail:
      nextStatus === 'stopped'
        ? `Public tunnel (${savedAddr || 'playit.gg'}) is stopped — friends cannot join until you start it.`
        : state.detail,
    managed: false,
    systemDetected: false,
    systemServiceInstalled: sysInstalled,
  };
}

function resolvePlayitAssetName(): string {
  if (process.platform === 'win32') {
    return process.arch === 'x64' ? 'playit-windows-x86_64-signed.exe' : 'playit-windows-x86-signed.exe';
  }
  if (process.platform === 'linux') {
    if (process.arch === 'arm64') return 'playit-cli-linux-aarch64';
    return 'playit-cli-linux-amd64';
  }
  throw new Error(
    `Automatic playit binary download is available on Linux and Windows. On macOS, install playit via Homebrew (brew install playit).`
  );
}

async function ensurePlayitBinary(): Promise<string> {
  const dest = getManagedPlayitBinPath();
  if (fs.existsSync(dest) && fs.statSync(dest).size > 500_000) {
    return dest;
  }

  updateState({
    status: 'downloading',
    detail: 'Downloading official playit.gg tunnel agent...',
    error: null,
  });

  const assetName = resolvePlayitAssetName();
  const relRes = await fetch(PLAYIT_RELEASES_API, {
    headers: { 'User-Agent': config.userAgent },
  });
  if (!relRes.ok) {
    throw new Error(`Could not fetch playit.gg release info (HTTP ${relRes.status})`);
  }
  const rel = (await relRes.json()) as {
    assets?: Array<{ name: string; browser_download_url: string }>;
  };
  const asset = rel.assets?.find((a) => a.name === assetName);
  if (!asset) {
    throw new Error(`Could not find ${assetName} in latest playit.gg release.`);
  }

  const binRes = await fetch(asset.browser_download_url, {
    headers: { 'User-Agent': config.userAgent },
    redirect: 'follow',
  });
  if (!binRes.ok) {
    throw new Error(`Failed to download ${assetName} (HTTP ${binRes.status})`);
  }

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const buf = Buffer.from(await binRes.arrayBuffer());
  const tmp = `${dest}.part`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, dest);
  if (process.platform !== 'win32') {
    fs.chmodSync(dest, 0o755);
  }
  return dest;
}

function handlePlayitOutput(chunk: string): void {
  // Strip ANSI escape codes so regexes match cleanly
  const clean = chunk.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');

  const claimMatch = clean.match(CLAIM_URL_RE);
  if (claimMatch?.[1]) {
    updateState({
      status: 'awaiting_claim',
      claimUrl: claimMatch[1],
      detail: 'Click "Approve Tunnel in Browser" once to activate your free public address.',
      error: null,
    });
  }

  const addrMatch = clean.match(PUBLIC_ADDR_RE);
  if (addrMatch?.[1]) {
    const addr = addrMatch[1].toLowerCase();
    setAppSetting('cloud_vault_public_address', addr);
    updateState({
      status: 'connected',
      publicAddress: addr,
      claimUrl: null,
      detail: `Tunnel live at ${addr}`,
      error: null,
    });
  }
}

/**
 * Automatically downloads (if needed) and starts CraftDock's built-in playit.gg tunnel agent,
 * capturing the 1-click claim URL and the assigned public Minecraft address automatically!
 */
export async function startManagedTunnel(): Promise<TunnelState> {
  if (proc && !proc.killed) {
    return getTunnelState();
  }

  if (isSystemPlayitRunning()) {
    return getTunnelState();
  }

  // If this Linux machine uses the system playit.service (and doesn't have a separate CraftDock-managed playit.toml),
  // start playit.service via pkexec so the user keeps their exact existing public tunnel address in 1 click.
  if (isSystemPlayitInstalled() && !fs.existsSync(getManagedPlayitSecretPath())) {
    updateState({
      status: 'connecting',
      detail: 'Starting system playit.gg service...',
      error: null,
      managed: false,
    });
    const res = spawnSync('pkexec', ['systemctl', 'start', 'playit'], {
      encoding: 'utf8',
      timeout: 60_000,
    });
    if (res.status === 0) {
      await new Promise((r) => setTimeout(r, 1200));
      if (isSystemPlayitRunning()) {
        return getTunnelState();
      }
    }
    const errMsg =
      res.status === 126 || res.status === 127
        ? 'Authentication cancelled. Run "sudo systemctl start playit" in terminal to start your tunnel.'
        : (res.stderr || '').trim() || 'Could not start system playit.service. Run "sudo systemctl start playit".';
    return updateState({
      status: 'error',
      detail: errMsg,
      error: errMsg,
      managed: false,
    });
  }

  const binPath = await ensurePlayitBinary();
  const secretPath = getManagedPlayitSecretPath();

  updateState({
    status: 'connecting',
    claimUrl: null,
    detail: 'Starting playit.gg tunnel agent...',
    error: null,
    managed: true,
  });

  const child = spawn(binPath, ['--secret_path', secretPath, '--stdout'], {
    cwd: config.dataDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc = child;

  child.stdout?.on('data', (b: Buffer) => handlePlayitOutput(b.toString('utf8')));
  child.stderr?.on('data', (b: Buffer) => handlePlayitOutput(b.toString('utf8')));

  child.on('exit', (code) => {
    if (proc === child) proc = null;
    if (code && code !== 0 && code !== 143) {
      updateState({
        status: 'error',
        managed: false,
        detail: `Tunnel exited (code ${code})`,
        error: `playit agent exited with code ${code}`,
      });
    } else {
      updateState({
        status: 'idle',
        managed: false,
        claimUrl: null,
        detail: null,
      });
    }
  });

  child.on('error', (err) => {
    if (proc === child) proc = null;
    updateState({
      status: 'error',
      managed: false,
      detail: err.message,
      error: err.message,
    });
  });

  // Give playit a brief moment (~1.2s) to emit either its claim URL or active tunnel address
  await new Promise((r) => setTimeout(r, 1200));
  return getTunnelState();
}

export function stopManagedTunnel(): TunnelState {
  if (proc && !proc.killed) {
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  proc = null;
  return updateState({
    status: 'idle',
    managed: false,
    claimUrl: null,
    detail: null,
    error: null,
  });
}

/**
 * If the user previously claimed CraftDock's built-in playit tunnel, auto-start it on agent boot.
 */
export function autoResumeManagedTunnelIfClaimed(): void {
  if (isSystemPlayitRunning()) return;
  if (fs.existsSync(getManagedPlayitSecretPath()) && fs.existsSync(getManagedPlayitBinPath())) {
    void startManagedTunnel().catch(() => {});
  }
}
