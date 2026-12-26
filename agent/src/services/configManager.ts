import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_EXTS = new Set([
  '.toml',
  '.json',
  '.json5',
  '.properties',
  '.yml',
  '.yaml',
  '.cfg',
  '.txt',
  '.conf',
]);
const MAX_CONFIG_FILE_BYTES = 512 * 1024; // 512 KB

export interface ConfigFileItem {
  path: string; // relative to config/
  sizeBytes: number;
  updatedAt: string;
}

const DEFAULT_PROPERTIES: Record<string, string> = {
  pvp: 'true',
  'enable-command-block': 'false',
  'allow-flight': 'true',
  'spawn-protection': '0',
  'view-distance': '10',
  'simulation-distance': '8',
  'allow-nether': 'true',
  'spawn-monsters': 'true',
  'spawn-animals': 'true',
  hardcore: 'false',
  'white-list': 'false',
};

export function readServerProperties(serverDir: string): Record<string, string> {
  const result: Record<string, string> = { ...DEFAULT_PROPERTIES };
  const propPath = path.join(serverDir, 'server.properties');
  if (!fs.existsSync(propPath)) return result;

  const lines = fs.readFileSync(propPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    result[key] = val;
  }
  return result;
}

export function writeServerProperties(
  serverDir: string,
  updates: Record<string, string | boolean | number>
): Record<string, string> {
  fs.mkdirSync(serverDir, { recursive: true });
  const propPath = path.join(serverDir, 'server.properties');
  const normalized: Record<string, string> = {};
  for (const [k, v] of Object.entries(updates)) {
    if (!/^[a-z0-9._-]+$/i.test(k)) continue;
    normalized[k] = String(v).replace(/[\r\n]/g, '');
  }

  let lines: string[] = [];
  if (fs.existsSync(propPath)) {
    lines = fs.readFileSync(propPath, 'utf8').split(/\r?\n/);
  } else {
    lines = ['#Minecraft server properties (managed by CraftDock)'];
  }

  const seen = new Set<string>();
  const out = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eq = trimmed.indexOf('=');
    if (eq === -1) return line;
    const key = trimmed.slice(0, eq).trim();
    if (key in normalized) {
      seen.add(key);
      return `${key}=${normalized[key]}`;
    }
    return line;
  });

  for (const [k, v] of Object.entries(normalized)) {
    if (!seen.has(k)) {
      out.push(`${k}=${v}`);
    }
  }

  fs.writeFileSync(propPath, out.join('\n').replace(/\n*$/, '\n'), 'utf8');
  return readServerProperties(serverDir);
}

function safeResolveConfigFile(serverDir: string, relPath: string): string {
  const configRoot = path.resolve(serverDir, 'config');
  const resolved = path.resolve(configRoot, relPath);
  if (resolved !== configRoot && !resolved.startsWith(configRoot + path.sep)) {
    throw new Error('Invalid config file path');
  }
  const ext = path.extname(resolved).toLowerCase();
  if (!ALLOWED_EXTS.has(ext)) {
    throw new Error(`Unsupported config file type (${ext || 'none'})`);
  }
  return resolved;
}

export function listModConfigFiles(serverDir: string): ConfigFileItem[] {
  const configRoot = path.resolve(serverDir, 'config');
  if (!fs.existsSync(configRoot)) return [];

  const items: ConfigFileItem[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 3 || items.length >= 250) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!ALLOWED_EXTS.has(ext)) continue;
        const st = fs.statSync(full);
        if (st.size > MAX_CONFIG_FILE_BYTES) continue;
        items.push({
          path: path.relative(configRoot, full).replace(/\\/g, '/'),
          sizeBytes: st.size,
          updatedAt: st.mtime.toISOString(),
        });
      }
    }
  };

  walk(configRoot, 0);
  return items.sort((a, b) => a.path.localeCompare(b.path));
}

export function readModConfigFile(serverDir: string, relPath: string): { path: string; content: string } {
  const full = safeResolveConfigFile(serverDir, relPath);
  if (!fs.existsSync(full)) throw new Error('Config file not found');
  const st = fs.statSync(full);
  if (st.size > MAX_CONFIG_FILE_BYTES) {
    throw new Error('Config file is too large to edit in the browser (>512 KB)');
  }
  return {
    path: relPath,
    content: fs.readFileSync(full, 'utf8'),
  };
}

export function writeModConfigFile(serverDir: string, relPath: string, content: string): void {
  if (Buffer.byteLength(content, 'utf8') > MAX_CONFIG_FILE_BYTES) {
    throw new Error('Config file exceeds 512 KB limit');
  }
  const full = safeResolveConfigFile(serverDir, relPath);
  if (path.extname(full).toLowerCase() === '.json') {
    try {
      JSON.parse(content);
    } catch (err) {
      throw new Error(`Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}
