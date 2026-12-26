import type { ServerRow } from '../db.js';

export type ServerStatus = 'running' | 'starting' | 'stopped' | 'error';

export interface ServerRuntimeStats {
  status: ServerStatus;
  cpuPercent: number | null;
  memoryMb: number | null;
  memoryLimitMb: number;
  netRxKb: number;
  netTxKb: number;
  tps: number;
  uptimeSeconds: number | null;
}

export type LogListener = (line: string) => void;

export interface ServerRuntime {
  readonly mode: 'docker' | 'native' | 'mock';
  start(server: ServerRow, serverDir: string): Promise<void>;
  stop(server: ServerRow): Promise<void>;
  restart(server: ServerRow, serverDir: string): Promise<void>;
  remove(server: ServerRow): Promise<void>;
  sendCommand(server: ServerRow, command: string): Promise<string>;
  getStats(server: ServerRow): Promise<ServerRuntimeStats>;
  getRecentLogs(serverId: string): string[];
  subscribeLogs(serverId: string, listener: LogListener): () => void;
}
