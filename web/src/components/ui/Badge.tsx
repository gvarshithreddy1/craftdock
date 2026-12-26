import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import type { ServerStatus } from '../../lib/types';

export type BadgeTone =
  | 'accent'
  | 'info'
  | 'warning'
  | 'destructive'
  | 'violet'
  | 'neutral';

const toneMap: Record<BadgeTone, string> = {
  accent: 'bg-accent/15 text-accent-bright border-accent/35',
  info: 'bg-info/15 text-info border-info/35',
  warning: 'bg-warning/15 text-warning border-warning/35',
  destructive: 'bg-destructive/15 text-destructive border-destructive/35',
  violet: 'bg-violet/15 text-violet border-violet/35',
  neutral: 'bg-muted text-muted-foreground border-border/40',
};

export function Badge({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: BadgeTone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-2 whitespace-nowrap rounded-full border px-3.5 py-1.5 font-mono text-xs font-medium tracking-wide',
        toneMap[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

export function StatusBeacon({ status }: { status: ServerStatus }) {
  const config: Record<
    ServerStatus,
    { label: string; tone: BadgeTone; dotClass: string; pulse?: boolean }
  > = {
    running: {
      label: 'Online',
      tone: 'accent',
      dotClass: 'bg-accent',
      pulse: true,
    },
    starting: {
      label: 'Booting',
      tone: 'warning',
      dotClass: 'bg-warning',
      pulse: true,
    },
    stopped: {
      label: 'Stopped',
      tone: 'neutral',
      dotClass: 'bg-muted-foreground',
    },
    error: {
      label: 'Error',
      tone: 'destructive',
      dotClass: 'bg-destructive',
    },
  };

  const item = config[status] || config.stopped;
  return (
    <Badge tone={item.tone}>
      <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
        {item.pulse && (
          <span
            className={cn(
              'animate-cd-pulse-ring absolute inline-flex h-full w-full rounded-full opacity-75',
              item.dotClass
            )}
          />
        )}
        <span className={cn('relative inline-flex h-2.5 w-2.5 rounded-full', item.dotClass)} />
      </span>
      <span>{item.label}</span>
    </Badge>
  );
}
