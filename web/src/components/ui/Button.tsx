import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { CircleNotch } from '@phosphor-icons/react';
import { cn } from '../../lib/cn';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-accent text-on-accent font-semibold hover:bg-accent-hover shadow-[var(--primitive-shadow-sm)] hover:shadow-[var(--primitive-shadow-glow)] active:opacity-90',
  secondary:
    'bg-primary text-on-primary border border-border/50 hover:bg-secondary hover:border-border active:opacity-90',
  outline:
    'bg-transparent text-foreground border border-border/60 hover:bg-primary/80 hover:border-foreground/40 active:opacity-90',
  ghost:
    'bg-transparent text-muted-foreground hover:text-foreground hover:bg-muted/70 active:opacity-90',
  danger:
    'bg-destructive/15 text-destructive border border-destructive/40 hover:bg-destructive hover:text-on-primary active:opacity-90',
};

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'min-h-[40px] px-4 py-2 text-sm rounded-xl gap-2',
  md: 'min-h-[48px] px-6 py-3 text-sm rounded-xl gap-2.5',
  lg: 'min-h-[54px] px-8 py-3.5 text-base rounded-2xl gap-3',
  icon: 'h-11 w-11 p-0 rounded-xl justify-center',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    className,
    variant = 'primary',
    size = 'md',
    loading = false,
    disabled,
    leftIcon,
    rightIcon,
    children,
    type = 'button',
    ...props
  },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center whitespace-nowrap font-medium transition-colors duration-200 select-none',
        'disabled:opacity-50 disabled:pointer-events-none',
        variantClasses[variant],
        sizeClasses[size],
        className
      )}
      {...props}
    >
      {loading ? (
        <CircleNotch className="h-4 w-4 animate-spin shrink-0" weight="bold" aria-hidden="true" />
      ) : (
        leftIcon && <span className="shrink-0 inline-flex" aria-hidden="true">{leftIcon}</span>
      )}
      {children}
      {!loading && rightIcon && (
        <span className="shrink-0 inline-flex" aria-hidden="true">{rightIcon}</span>
      )}
    </button>
  );
});
