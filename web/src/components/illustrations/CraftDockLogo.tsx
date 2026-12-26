import { cn } from '../../lib/cn';

/**
 * Custom CraftDock geometric isometric dock + glowing emerald core logo mark.
 * Uses semantic CSS tokens so it stays 100% brand-compliant.
 */
export function CraftDockLogo({
  size = 40,
  showWordmark = true,
  subtitle,
  className,
}: {
  size?: number;
  showWordmark?: boolean;
  subtitle?: string;
  className?: string;
}) {
  return (
    <div className={cn('inline-flex items-center gap-3.5 select-none', className)}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        {/* Outer isometric dock cradle */}
        <path
          d="M24 4L42 14.4V33.6L24 44L6 33.6V14.4L24 4Z"
          fill="var(--color-primary)"
          stroke="var(--color-border)"
          strokeWidth="1.5"
        />
        {/* Left obsidian facet */}
        <path
          d="M6 14.4L24 24.8V44L6 33.6V14.4Z"
          fill="var(--color-well)"
          fillOpacity="0.65"
        />
        {/* Right slate facet */}
        <path
          d="M42 14.4L24 24.8V44L42 33.6V14.4Z"
          fill="var(--color-secondary)"
          fillOpacity="0.45"
        />
        {/* Floating emerald core cube */}
        <path
          d="M24 12.5L33.5 18V29L24 34.5L14.5 29V18L24 12.5Z"
          fill="var(--color-accent)"
          fillOpacity="0.2"
          stroke="var(--color-accent)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {/* Top bright face of core */}
        <path
          d="M24 12.5L33.5 18L24 23.5L14.5 18L24 12.5Z"
          fill="var(--color-accent)"
        />
        {/* Center telemetry conduit */}
        <path
          d="M24 23.5V34.5"
          stroke="var(--color-accent-bright)"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      {showWordmark && (
        <div className="flex flex-col">
          <span className="font-heading text-lg font-bold tracking-tight text-foreground leading-none">
            Craft<span className="text-accent">Dock</span>
          </span>
          {subtitle && (
            <span className="mt-1 font-mono text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
