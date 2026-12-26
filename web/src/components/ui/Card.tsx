import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
  spacious?: boolean;
  children: ReactNode;
}

export function Card({
  interactive = false,
  spacious = true,
  className,
  children,
  ...props
}: CardProps) {
  return (
    <div
      className={cn(
        'rounded-3xl bg-card text-card-foreground border border-border/35 shadow-[var(--card-shadow)]',
        spacious ? 'p-7 sm:p-9 lg:p-10' : 'p-6 sm:p-7',
        interactive &&
          'transition-colors duration-200 hover:border-accent/55 hover:bg-card/95',
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function SectionHeader({
  eyebrow,
  title,
  description,
  action,
  className,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between', className)}>
      <div className="space-y-2 max-w-2xl">
        {eyebrow && (
          <p className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-accent">
            {eyebrow}
          </p>
        )}
        <h2 className="font-heading text-2xl sm:text-3xl font-bold text-foreground">{title}</h2>
        {description && (
          <p className="text-base text-muted-foreground leading-relaxed">{description}</p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
