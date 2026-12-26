import type { MetricPoint, ServerRuntimeStats } from '../../lib/types';

function SparkArea({
  values,
  max,
  strokeVar,
  id,
  label,
}: {
  values: number[];
  max: number;
  strokeVar: string;
  id: string;
  label: string;
}) {
  const width = 280;
  const height = 76;
  const safeValues = values.length >= 2 ? values : [values[0] ?? 0, values[0] ?? 0];
  const ceiling = Math.max(max, ...safeValues, 1);

  const points = safeValues.map((val, idx) => {
    const x = (idx / (safeValues.length - 1)) * width;
    const y = height - 8 - (Math.min(val, ceiling) / ceiling) * (height - 16);
    return { x, y };
  });

  const linePath = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${width} ${height} L 0 ${height} Z`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-[76px] overflow-visible"
      role="img"
      aria-label={label}
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeVar} stopOpacity="0.32" />
          <stop offset="100%" stopColor={strokeVar} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <line
        x1="0"
        y1={height - 8}
        x2={width}
        y2={height - 8}
        stroke="var(--color-border)"
        strokeOpacity="0.25"
        strokeDasharray="3 4"
      />
      <path d={areaPath} fill={`url(#${id})`} />
      <path
        d={linePath}
        fill="none"
        stroke={strokeVar}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle
        cx={points[points.length - 1].x}
        cy={points[points.length - 1].y}
        r="4"
        fill={strokeVar}
      />
    </svg>
  );
}

/**
 * Spacious accessible telemetry cards with smooth SVG area sparklines.
 * Pairs every visual trend with explicit numeric labels so color is never the sole indicator.
 */
export function TelemetryCharts({
  stats,
  history,
}: {
  stats: ServerRuntimeStats;
  history: MetricPoint[];
}) {
  const cpuSeries = history.map((p) => p.cpu);
  const ramSeries = history.map((p) => p.memoryMb);
  const tpsSeries = history.map((p) => p.tps);
  const netSeries = history.map((p) => p.netRxKb + p.netTxKb);

  const cpuNow = stats.cpuPercent ?? 0;
  const ramNow = stats.memoryMb ?? 0;
  const ramLimit = stats.memoryLimitMb || 4096;
  const ramPct = Math.min(100, Math.round((ramNow / ramLimit) * 100));
  const tpsNow = stats.status === 'running' ? stats.tps : 0;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-7">
      {/* CPU */}
      <div className="rounded-3xl bg-card border border-border/35 p-7 sm:p-8 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="font-mono text-xs uppercase tracking-[0.16em] text-muted-foreground">
              CPU Utilization
            </p>
            <p className="font-heading text-3xl font-bold text-foreground">
              {stats.status === 'running' ? `${cpuNow.toFixed(1)}%` : '0.0%'}
            </p>
          </div>
          <span className="rounded-full bg-info/15 border border-info/35 px-3 py-1 font-mono text-xs text-info">
            {cpuNow > 85 ? 'High Load' : 'Nominal'}
          </span>
        </div>
        <SparkArea
          values={cpuSeries.length ? cpuSeries : [cpuNow]}
          max={100}
          strokeVar="var(--color-info)"
          id="cd-cpu-grad"
          label={`CPU usage currently ${cpuNow.toFixed(1)} percent`}
        />
      </div>

      {/* Memory */}
      <div className="rounded-3xl bg-card border border-border/35 p-7 sm:p-8 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="font-mono text-xs uppercase tracking-[0.16em] text-muted-foreground">
              Memory Footprint
            </p>
            <p className="font-heading text-3xl font-bold text-foreground">
              {Math.round(ramNow)} <span className="text-lg font-normal text-muted-foreground">/ {ramLimit} MB</span>
            </p>
          </div>
          <span className="rounded-full bg-accent/15 border border-accent/35 px-3 py-1 font-mono text-xs text-accent-bright">
            {ramPct}% allocated
          </span>
        </div>
        <SparkArea
          values={ramSeries.length ? ramSeries : [ramNow]}
          max={ramLimit}
          strokeVar="var(--color-accent)"
          id="cd-ram-grad"
          label={`Memory usage ${Math.round(ramNow)} of ${ramLimit} megabytes`}
        />
      </div>

      {/* Tick Rate (TPS) */}
      <div className="rounded-3xl bg-card border border-border/35 p-7 sm:p-8 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="font-mono text-xs uppercase tracking-[0.16em] text-muted-foreground">
              Server Tick Rate
            </p>
            <p className="font-heading text-3xl font-bold text-foreground">
              {tpsNow.toFixed(1)} <span className="text-lg font-normal text-muted-foreground">TPS</span>
            </p>
          </div>
          <span className="rounded-full bg-accent/15 border border-accent/35 px-3 py-1 font-mono text-xs text-accent-bright">
            Target 20.0
          </span>
        </div>
        <SparkArea
          values={tpsSeries.length ? tpsSeries : [tpsNow]}
          max={20}
          strokeVar="var(--color-accent-bright)"
          id="cd-tps-grad"
          label={`Server tick rate ${tpsNow.toFixed(1)} ticks per second out of 20`}
        />
      </div>

      {/* Network Throughput */}
      <div className="rounded-3xl bg-card border border-border/35 p-7 sm:p-8 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <p className="font-mono text-xs uppercase tracking-[0.16em] text-muted-foreground">
              Network I/O
            </p>
            <p className="font-heading text-3xl font-bold text-foreground">
              {(stats.netRxKb + stats.netTxKb).toFixed(1)}{' '}
              <span className="text-lg font-normal text-muted-foreground">KB/s</span>
            </p>
          </div>
          <span className="rounded-full bg-violet/15 border border-violet/35 px-3 py-1 font-mono text-xs text-violet">
            RX {stats.netRxKb.toFixed(1)} · TX {stats.netTxKb.toFixed(1)}
          </span>
        </div>
        <SparkArea
          values={netSeries.length ? netSeries : [stats.netRxKb + stats.netTxKb]}
          max={Math.max(120, ...netSeries)}
          strokeVar="var(--color-violet)"
          id="cd-net-grad"
          label={`Network traffic ${(stats.netRxKb + stats.netTxKb).toFixed(1)} kilobytes per second`}
        />
      </div>
    </div>
  );
}
