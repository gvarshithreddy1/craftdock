export interface MetricPoint {
  ts: number;
  cpu: number;
  memoryMb: number;
  netRxKb: number;
  netTxKb: number;
  tps: number;
}

const MAX_POINTS = 30;

class MetricsTracker {
  private history = new Map<string, MetricPoint[]>();
  private lastNet = new Map<string, { rx: number; tx: number; ts: number }>();
  private lastTps = new Map<string, number>();

  computeNetRates(
    serverId: string,
    rxBytes: number,
    txBytes: number
  ): { rxKb: number; txKb: number } {
    const now = Date.now();
    const prev = this.lastNet.get(serverId);
    this.lastNet.set(serverId, { rx: rxBytes, tx: txBytes, ts: now });
    if (!prev || now <= prev.ts) return { rxKb: 0, txKb: 0 };
    const dtSec = (now - prev.ts) / 1000;
    const rxKb = Math.max(0, (rxBytes - prev.rx) / 1024 / dtSec);
    const txKb = Math.max(0, (txBytes - prev.tx) / 1024 / dtSec);
    return {
      rxKb: Number(rxKb.toFixed(1)),
      txKb: Number(txKb.toFixed(1)),
    };
  }

  setTps(serverId: string, tps: number): void {
    if (Number.isFinite(tps) && tps >= 0 && tps <= 20) {
      this.lastTps.set(serverId, Number(tps.toFixed(2)));
    }
  }

  getTps(serverId: string): number {
    return this.lastTps.get(serverId) ?? 20.0;
  }

  record(
    serverId: string,
    sample: { cpu: number; memoryMb: number; netRxKb: number; netTxKb: number; tps?: number }
  ): void {
    const tps = sample.tps ?? this.getTps(serverId);
    let arr = this.history.get(serverId);
    if (!arr) {
      arr = [];
      this.history.set(serverId, arr);
    }
    const now = Date.now();
    // Avoid recording multiple points within 3 seconds
    if (arr.length > 0 && now - arr[arr.length - 1].ts < 3000) {
      arr[arr.length - 1] = {
        ts: now,
        cpu: sample.cpu,
        memoryMb: sample.memoryMb,
        netRxKb: sample.netRxKb,
        netTxKb: sample.netTxKb,
        tps,
      };
      return;
    }
    arr.push({
      ts: now,
      cpu: sample.cpu,
      memoryMb: sample.memoryMb,
      netRxKb: sample.netRxKb,
      netTxKb: sample.netTxKb,
      tps,
    });
    if (arr.length > MAX_POINTS) arr.shift();
  }

  getHistory(serverId: string): MetricPoint[] {
    return [...(this.history.get(serverId) || [])];
  }

  clear(serverId: string): void {
    this.history.delete(serverId);
    this.lastNet.delete(serverId);
    this.lastTps.delete(serverId);
  }
}

export const metricsTracker = new MetricsTracker();
