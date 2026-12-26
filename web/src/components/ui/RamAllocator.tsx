import { useMemo } from 'react';
import { Cpu } from '@phosphor-icons/react';
import { cn } from '../../lib/cn';
import { Badge, type BadgeTone } from './Badge';

const PRESETS_MB = [2048, 4096, 6144, 8192, 12288, 16384] as const;

interface TierMeta {
  label: string;
  tone: BadgeTone;
  hint: string;
}

function getTierMeta(ramMb: number): TierMeta {
  if (ramMb <= 2560) {
    return { label: 'Light', tone: 'info', hint: 'Paper & light survival (1–4 players)' };
  }
  if (ramMb <= 6144) {
    return { label: 'Recommended', tone: 'accent', hint: '40–120 mods · 4–10 friends' };
  }
  if (ramMb <= 10240) {
    return { label: 'Large Pack', tone: 'violet', hint: '120–250 mods & heavy chunks' };
  }
  return { label: 'Heavy Pack', tone: 'warning', hint: '250+ mods & high view distance' };
}

/**
 * Compact, sleek Memory Allocation control:
 * single unified precision track with glowing gradient fill, flush machined thumb,
 * live tier pill, and inline quick presets.
 */
export function RamAllocator({
  valueMb,
  onChange,
  minMb = 2048,
  maxMb = 16384,
  stepMb = 512,
}: {
  valueMb: number;
  onChange: (nextMb: number) => void;
  minMb?: number;
  maxMb?: number;
  stepMb?: number;
}) {
  const clamped = Math.max(minMb, Math.min(maxMb, valueMb));
  const gbValue = clamped / 1024;
  const pct = ((clamped - minMb) / (maxMb - minMb)) * 100;
  const tier = useMemo(() => getTierMeta(clamped), [clamped]);

  return (
    <div className="rounded-2xl bg-well/85 border border-border/40 px-6 py-5 space-y-4">
      {/* Compact Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-accent/12 border border-accent/30 flex items-center justify-center shrink-0">
            <Cpu className="h-4 w-4 text-accent" weight="duotone" aria-hidden="true" />
          </div>
          <span className="font-heading text-sm font-bold text-foreground">
            Allocated Memory
          </span>
          <Badge tone={tier.tone} className="px-2.5 py-0.5 text-[11px]">
            {tier.label}
          </Badge>
        </div>

        <div className="flex items-baseline gap-2 font-mono">
          <span className="font-heading text-2xl font-bold text-accent cd-glow-text">
            {gbValue.toFixed(1)} GB
          </span>
          <span className="text-xs text-muted-foreground">({clamped} MB)</span>
        </div>
      </div>

      {/* Unified Precision Track */}
      <div className="relative flex items-center h-8 select-none group">
        {/* Track with subtle internal tick dividers */}
        <div className="relative w-full h-2.5 rounded-full bg-canvas border border-border/45 overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-accent-hover via-accent to-accent-bright transition-[width] duration-150"
            style={{ width: `${pct}%` }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 grid grid-cols-7 divide-x divide-well/65"
          >
            {Array.from({ length: 7 }, (_, i) => (
              <span key={i} />
            ))}
          </div>
        </div>

        {/* Flush Machined Thumb */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 h-6 w-6 rounded-full bg-card border-2 border-accent shadow-[var(--primitive-shadow-glow)] flex items-center justify-center transition-transform duration-150 group-hover:scale-105 group-focus-within:scale-110 group-focus-within:ring-2 group-focus-within:ring-foreground"
          style={{ left: `calc(${pct}% - ${(pct / 100) * 24}px)` }}
        >
          <span className="h-2 w-2 rounded-full bg-accent-bright" />
        </div>

        <input
          type="range"
          min={minMb}
          max={maxMb}
          step={stepMb}
          value={clamped}
          aria-label="Allocated RAM in megabytes"
          aria-valuetext={`${gbValue.toFixed(1)} gigabytes (${clamped} megabytes)`}
          onChange={(e) => onChange(Number(e.target.value))}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
        />
      </div>

      {/* Inline Hint + Compact Preset Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-0.5">
        <span className="text-xs text-muted-foreground">{tier.hint}</span>

        <div
          className="inline-flex items-center gap-1 rounded-xl bg-canvas/80 border border-border/35 p-1"
          role="group"
          aria-label="Memory presets"
        >
          {PRESETS_MB.map((preset) => {
            const active = clamped === preset;
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={active}
                onClick={() => onChange(preset)}
                className={cn(
                  'h-8 rounded-lg px-2.5 font-mono text-xs font-semibold transition-colors duration-150',
                  active
                    ? 'bg-accent text-on-accent'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                )}
              >
                {preset / 1024}G
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
