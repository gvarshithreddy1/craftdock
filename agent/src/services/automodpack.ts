import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import type { ServerLoader, ServerRow } from '../db.js';
import { getModrinthLatestVersion } from '../providers/modrinth.js';
import type { ModDownloadableVersion } from '../providers/types.js';
import { releaseCache } from '../utils/cache.js';

export const AUTOMODPACK_MODRINTH_SLUG = 'automodpack';
const AMP_CACHE_TTL_MS = 10 * 60 * 1000;

export function supportsAutoModpack(loader: ServerLoader): boolean {
  return loader === 'fabric' || loader === 'neoforge' || loader === 'forge';
}

export async function getAutoModpackRelease(
  loader: ServerLoader,
  mcVersion: string
): Promise<ModDownloadableVersion | null> {
  if (!supportsAutoModpack(loader)) return null;
  const key = `automodpack_v5:${loader}:${mcVersion}`;
  const cached = releaseCache.get(key) as ModDownloadableVersion | null | undefined;
  if (cached !== undefined) return cached;

  try {
    // Prefer AutoModpack v5+ (including beta/RC) so servers get #amp2= address-pinned verification
    const release = await getModrinthLatestVersion(AUTOMODPACK_MODRINTH_SLUG, loader, mcVersion, {
      preferLatestIncludingBeta: true,
    });
    releaseCache.set(key, release, AMP_CACHE_TTL_MS);
    return release;
  } catch {
    releaseCache.set(key, null, 60_000);
    return null;
  }
}

export function getAutoModpackClientModsDir(serverDir: string): string {
  return path.join(serverDir, 'automodpack', 'host-modpack', 'main', 'mods');
}

export interface AutoModpackFingerprint {
  type: 'amp2' | 'cert';
  value: string;
}

const SIGNING_FP_RE = /signing key[^\r\n]*fingerprint[:\s]+([0-9a-f]{64})/i;
const CERT_FP_RE = /(?<!host\s)certificate fingerprint[:\s]+([0-9a-f]{64})/i;

export function serializeFingerprint(fp: AutoModpackFingerprint): string {
  return `${fp.type}:${fp.value.toLowerCase()}`;
}

export function parseStoredFingerprint(raw: string | null | undefined): AutoModpackFingerprint | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const prefixed = trimmed.match(/^(amp2|cert):([0-9a-f]{64})$/i);
  if (prefixed) {
    return {
      type: prefixed[1].toLowerCase() as 'amp2' | 'cert',
      value: prefixed[2].toLowerCase(),
    };
  }
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return { type: 'amp2', value: trimmed.toLowerCase() };
  }
  return null;
}

export function extractAutoModpackFingerprintFromLine(line: string): AutoModpackFingerprint | null {
  const signingMatch = line.match(SIGNING_FP_RE);
  if (signingMatch) {
    return { type: 'amp2', value: signingMatch[1].toLowerCase() };
  }
  const certMatch = line.match(CERT_FP_RE);
  if (certMatch) {
    return { type: 'cert', value: certMatch[1].toLowerCase() };
  }
  return null;
}

export function extractSigningFingerprintFromLine(line: string): string | null {
  const m = line.match(SIGNING_FP_RE);
  return m ? m[1].toLowerCase() : null;
}

export function detectAutoModpackFingerprintFromDisk(serverDir: string): AutoModpackFingerprint | null {
  const logPath = path.join(serverDir, 'logs', 'latest.log');
  if (!fs.existsSync(logPath)) return null;
  try {
    const text = fs.readFileSync(logPath, 'utf8');
    // Prefer AutoModpack v5 signing key fingerprint (#amp2= address pinning)
    const signingMatches = [...text.matchAll(new RegExp(SIGNING_FP_RE.source, 'gi'))];
    if (signingMatches.length > 0) {
      return {
        type: 'amp2',
        value: signingMatches[signingMatches.length - 1][1].toLowerCase(),
      };
    }
    // Fallback: AutoModpack v4 TLS certificate fingerprint
    const certMatches = [...text.matchAll(new RegExp(CERT_FP_RE.source, 'gi'))];
    if (certMatches.length > 0) {
      return {
        type: 'cert',
        value: certMatches[certMatches.length - 1][1].toLowerCase(),
      };
    }
  } catch {
    // ignore read errors
  }
  return null;
}

export function writeAutoModpackServerConfig(serverDir: string, server: ServerRow): void {
  if (!supportsAutoModpack(server.loader) || !server.automodpack_enabled) {
    return;
  }

  const ampDir = path.join(serverDir, 'automodpack');
  const clientModsDir = getAutoModpackClientModsDir(serverDir);
  fs.mkdirSync(ampDir, { recursive: true });
  fs.mkdirSync(clientModsDir, { recursive: true });

  // AutoModpack v5+ migrates automodpack-server.json to server.toml — don't overwrite with legacy JSON
  const tomlPath = path.join(ampDir, 'server.toml');
  if (fs.existsSync(tomlPath)) {
    return;
  }

  const cfgPath = path.join(ampDir, 'automodpack-server.json');
  const cfg = {
    DO_NOT_CHANGE_IT: 2,
    modpackName: server.name,
    modpackHost: true,
    generateModpackOnStart: true,
    syncedFiles: ['/mods/*.jar', '/config/**', '/kubejs/**', '!/kubejs/server_scripts/**'],
    allowEditsInFiles: ['/options.txt', '/config/**'],
    forceCopyFilesToStandardLocation: [],
    nonModpackFilesToDelete: {},
    autoExcludeServerSideMods: true,
    autoExcludeUnnecessaryFiles: true,
    requireAutoModpackOnClient: true,
    nagUnModdedClients: true,
    nagMessage: `Install AutoModpack (${server.loader} ${server.mc_version}) to auto-sync mods!`,
    nagClickableMessage: 'Download AutoModpack on Modrinth',
    nagClickableLink: 'https://modrinth.com/mod/automodpack',
    bindAddress: '0.0.0.0',
    bindPort: server.automodpack_port,
    addressToSend: config.publicHost,
    portToSend: server.automodpack_port,
    disableInternalTLS: false,
    requireMagicPackets: false,
    updateIpsOnEveryStart: false,
    bandwidthLimit: 0,
    validateSecrets: true,
    secretLifetime: 336,
    selfUpdater: false,
    acceptedLoaders: [server.loader],
  };

  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
}
