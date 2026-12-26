import 'dotenv/config';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';

export type RuntimeMode = 'auto' | 'docker' | 'native' | 'mock';

const dataDir = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(path.join(dataDir, 'servers'), { recursive: true });

// Persist an auto-generated JWT secret in dataDir if none was provided in env
function resolveJwtSecret(): string {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET !== 'change-me-to-a-long-random-secret') {
    return process.env.JWT_SECRET;
  }
  const secretFile = path.join(dataDir, '.jwt-secret');
  if (fs.existsSync(secretFile)) {
    return fs.readFileSync(secretFile, 'utf8').trim();
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretFile, generated, { mode: 0o600 });
  return generated;
}

export const config = {
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || '0.0.0.0',
  publicHost: process.env.PUBLIC_HOST || '127.0.0.1',
  runtimeMode: (process.env.RUNTIME_MODE || 'auto') as RuntimeMode,
  dataDir,
  serversDir: path.join(dataDir, 'servers'),
  dbPath: path.join(dataDir, 'craftdock.sqlite'),
  jwtSecret: resolveJwtSecret(),
  adminUsername: process.env.ADMIN_USERNAME || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || 'changeme123',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  curseforgeApiKey: process.env.CURSEFORGE_API_KEY || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  mcPortStart: Number(process.env.MC_PORT_START || 25565),
  mcPortEnd: Number(process.env.MC_PORT_END || 25595),
  autoModpackPortStart: Number(process.env.AUTOMODPACK_PORT_START || 30037),
  autoModpackPortEnd: Number(process.env.AUTOMODPACK_PORT_END || 30067),
  userAgent: 'CraftDock/1.0.0 (https://github.com/craftdock)',
};
