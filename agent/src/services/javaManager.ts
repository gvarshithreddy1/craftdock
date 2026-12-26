import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config.js';

export type JavaProgressCb = (stage: string, detail: string, pct: number) => void;

export interface JavaInstallInfo {
  javaPath: string;
  version: string;
  source: 'managed' | 'system' | 'tlauncher';
}

function getManagedJavaRoot(): string {
  return path.join(config.dataDir, 'runtimes', 'java-21');
}

function getJavaBinaryName(): string {
  return process.platform === 'win32' ? 'java.exe' : 'java';
}

function probeJavaBinary(binPath: string): { major: number; raw: string } | null {
  try {
    if (!fs.existsSync(binPath)) return null;
    const res = spawnSync(binPath, ['-version'], {
      encoding: 'utf8',
      timeout: 5000,
    });
    const combined = `${res.stdout || ''}\n${res.stderr || ''}`;
    const m = combined.match(/version "(\d+)(?:\.(\d+))?/);
    if (!m) return null;

    // Ensure jdk.unsupported (sun.misc.Unsafe) is present — stripped jlink JREs crash Fabric/MixinExtras
    const modsRes = spawnSync(binPath, ['--list-modules'], {
      encoding: 'utf8',
      timeout: 5000,
    });
    if (!`${modsRes.stdout || ''}`.includes('jdk.unsupported')) {
      return null;
    }

    const major = Number(m[1]) === 1 && m[2] ? Number(m[2]) : Number(m[1]);
    return { major, raw: m[0] };
  } catch {
    return null;
  }
}

function findJavaInDir(dir: string): string | null {
  if (!fs.existsSync(dir)) return null;
  const binName = getJavaBinaryName();
  const direct = path.join(dir, 'bin', binName);
  if (fs.existsSync(direct)) return direct;

  // Adoptium archives extract into a nested jdk-21.../bin/java (or Contents/Home/bin/java on macOS)
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const candidate1 = path.join(dir, entry.name, 'bin', binName);
      if (fs.existsSync(candidate1)) return candidate1;
      const candidate2 = path.join(dir, entry.name, 'Contents', 'Home', 'bin', binName);
      if (fs.existsSync(candidate2)) return candidate2;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Checks for an existing Java 21+ runtime (managed CraftDock runtime, system PATH, or common JVM paths).
 */
export function detectExistingJava(minMajor = 21): JavaInstallInfo | null {
  // 1. CraftDock managed runtime
  const managedBin = findJavaInDir(getManagedJavaRoot());
  if (managedBin) {
    const info = probeJavaBinary(managedBin);
    if (info && info.major >= minMajor) {
      return { javaPath: managedBin, version: info.raw, source: 'managed' };
    }
  }

  // 2. System PATH & standard Linux/macOS/Windows locations
  const binName = getJavaBinaryName();
  const candidates: Array<{ p: string; source: 'system' | 'tlauncher' }> = [];
  if (process.env.JAVA_HOME) {
    candidates.push({ p: path.join(process.env.JAVA_HOME, 'bin', binName), source: 'system' });
  }
  candidates.push(
    { p: '/usr/bin/java', source: 'system' },
    { p: '/usr/lib/jvm/java-21-openjdk-amd64/bin/java', source: 'system' },
    { p: '/usr/lib/jvm/java-21-openjdk-arm64/bin/java', source: 'system' }
  );

  // Check Mojang's official Java 21 runtime if already cached in .minecraft/runtime/
  const dotMcRuntime =
    process.platform === 'win32'
      ? path.join(process.env.APPDATA || os.homedir(), '.minecraft', 'runtime')
      : process.platform === 'darwin'
        ? path.join(os.homedir(), 'Library', 'Application Support', 'minecraft', 'runtime')
        : path.join(os.homedir(), '.minecraft', 'runtime');

  for (const rtName of ['java-runtime-delta', 'java-runtime-epsilon']) {
    const rtDir = path.join(dotMcRuntime, rtName);
    if (!fs.existsSync(rtDir)) continue;
    try {
      for (const plat of fs.readdirSync(rtDir, { withFileTypes: true })) {
        if (!plat.isDirectory()) continue;
        const found = findJavaInDir(path.join(rtDir, plat.name));
        if (found) candidates.push({ p: found, source: 'system' });
      }
    } catch {
      // ignore
    }
  }

  // Also check full Minecraft-compatible JREs cached by TLauncher in ~/.tlauncher/jvms (NOT the stripped GUI JRE)
  const tlJvms = path.join(os.homedir(), '.tlauncher', 'jvms');
  if (fs.existsSync(tlJvms)) {
    try {
      for (const entry of fs.readdirSync(tlJvms, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const found = findJavaInDir(path.join(tlJvms, entry.name));
        if (found) candidates.push({ p: found, source: 'tlauncher' });
      }
    } catch {
      // ignore
    }
  }

  for (const c of candidates) {
    const info = probeJavaBinary(c.p);
    if (info && info.major >= minMajor) {
      return { javaPath: c.p, version: info.raw, source: c.source };
    }
  }

  return null;
}

function getAdoptiumPlatform(): { osName: string; arch: string; ext: 'tar.gz' | 'zip' } {
  const platform = process.platform;
  const osName = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'mac' : 'linux';
  const arch =
    process.arch === 'arm64' ? 'aarch64' : process.arch === 'x64' ? 'x64' : process.arch;
  const ext = platform === 'win32' ? 'zip' : 'tar.gz';
  return { osName, arch, ext };
}

/**
 * Ensures Java 21+ is available, automatically downloading Adoptium Temurin JRE 21 if not installed.
 */
export async function ensureJava21(onProgress?: JavaProgressCb): Promise<JavaInstallInfo> {
  const existing = detectExistingJava(21);
  if (existing) {
    onProgress?.('Java 21 ready', existing.javaPath, 100);
    return existing;
  }

  const rootDir = getManagedJavaRoot();
  fs.mkdirSync(rootDir, { recursive: true });
  const { osName, arch, ext } = getAdoptiumPlatform();

  const apiUrl = `https://api.adoptium.net/v3/binary/latest/21/ga/${osName}/${arch}/jre/hotspot/normal/eclipse`;
  onProgress?.('Downloading Java 21 runtime...', `Adoptium Temurin JRE (${osName}/${arch})`, 5);

  const res = await fetch(apiUrl, {
    headers: { 'User-Agent': config.userAgent },
    redirect: 'follow',
  });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download Java 21 runtime (HTTP ${res.status})`);
  }

  const totalBytes = Number(res.headers.get('content-length') || 0);
  const archivePath = path.join(os.tmpdir(), `craftdock-jre21-${Date.now()}.${ext}`);
  const writeStream = fs.createWriteStream(archivePath);
  const reader = res.body.getReader();

  let downloaded = 0;
  let lastEmit = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        writeStream.write(Buffer.from(value));
        downloaded += value.byteLength;
        const now = Date.now();
        if (now - lastEmit >= 200) {
          lastEmit = now;
          const pct = totalBytes > 0 ? Math.min(82, Math.round((downloaded / totalBytes) * 80)) : 40;
          const mb = (downloaded / (1024 * 1024)).toFixed(1);
          const totalMb = totalBytes > 0 ? ` / ${(totalBytes / (1024 * 1024)).toFixed(1)} MB` : ' MB';
          onProgress?.('Downloading Java 21 runtime...', `${mb}${totalMb}`, pct);
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      writeStream.end(() => resolve());
      writeStream.on('error', reject);
    });

    onProgress?.('Extracting Java 21 runtime...', 'Unpacking JRE archive', 88);
    if (ext === 'tar.gz') {
      execFileSync('tar', ['-xzf', archivePath, '-C', rootDir], { stdio: 'ignore' });
    } else if (process.platform === 'win32') {
      execFileSync(
        'powershell',
        ['-NoProfile', '-Command', `Expand-Archive -Force '${archivePath}' '${rootDir}'`],
        { stdio: 'ignore' }
      );
    } else {
      execFileSync('unzip', ['-qo', archivePath, '-d', rootDir], { stdio: 'ignore' });
    }
  } finally {
    try {
      fs.unlinkSync(archivePath);
    } catch {
      // ignore
    }
  }

  const javaBin = findJavaInDir(rootDir);
  if (!javaBin) {
    throw new Error('Java 21 extracted, but java executable could not be located.');
  }
  if (process.platform !== 'win32') {
    fs.chmodSync(javaBin, 0o755);
  }
  onProgress?.('Java 21 ready', javaBin, 100);
  return { javaPath: javaBin, version: '21', source: 'managed' };
}
