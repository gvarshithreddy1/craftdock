import {
  forwardRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import {
  CaretDown,
  Check,
  Eye,
  EyeSlash,
  MagnifyingGlass,
  Minus,
  Plus,
  Sparkle,
} from '@phosphor-icons/react';
import { cn } from '../../lib/cn';
import { prefersReducedMotion } from '../../lib/motion';

/* ============================================================================
 * Tactile Machined Text Input (with focus halo, inner depth & password peek)
 * ========================================================================== */
export interface CraftInputProps extends InputHTMLAttributes<HTMLInputElement> {
  leftIcon?: ReactNode;
  suffix?: string;
}

export const Input = forwardRef<HTMLInputElement, CraftInputProps>(function Input(
  { className, leftIcon, suffix, type = 'text', disabled, ...props },
  ref
) {
  const [revealPassword, setRevealPassword] = useState(false);
  const isPassword = type === 'password';
  const effectiveType = isPassword && revealPassword ? 'text' : type;

  return (
    <div
      className={cn(
        'group/input relative flex items-center rounded-2xl bg-gradient-to-b from-well to-canvas/95',
        'border border-border/50 shadow-[var(--primitive-shadow-sm)]',
        'transition-all duration-200',
        'hover:border-border/90 hover:bg-well',
        'focus-within:border-accent focus-within:shadow-[var(--primitive-shadow-glow)]',
        disabled && 'opacity-50 pointer-events-none'
      )}
    >
      {/* Subtle animated bottom accent filament on focus */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-4 bottom-0 h-[2px] scale-x-0 rounded-full bg-gradient-to-r from-transparent via-accent to-transparent opacity-0 transition-all duration-300 group-focus-within/input:scale-x-100 group-focus-within/input:opacity-100"
      />

      {leftIcon && (
        <span
          aria-hidden="true"
          className="pl-4 text-muted-foreground transition-colors duration-200 group-focus-within/input:text-accent shrink-0 inline-flex"
        >
          {leftIcon}
        </span>
      )}

      <input
        ref={ref}
        type={effectiveType}
        disabled={disabled}
        className={cn(
          'w-full min-h-[50px] bg-transparent px-4 py-3 text-[15px] text-foreground',
          'placeholder:text-muted-foreground/65 focus:outline-none',
          '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none',
          leftIcon && 'pl-3',
          (suffix || isPassword) && 'pr-3',
          className
        )}
        {...props}
      />

      {suffix && (
        <span className="mr-3.5 shrink-0 rounded-lg bg-primary/80 border border-border/35 px-2.5 py-1 font-mono text-[11px] uppercase tracking-wider text-muted-foreground select-none">
          {suffix}
        </span>
      )}

      {isPassword && (
        <button
          type="button"
          onClick={() => setRevealPassword((v) => !v)}
          aria-label={revealPassword ? 'Hide password' : 'Show password'}
          className="mr-2.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted/70 transition-colors"
        >
          {revealPassword ? (
            <EyeSlash className="h-4 w-4" weight="duotone" aria-hidden="true" />
          ) : (
            <Eye className="h-4 w-4" weight="duotone" aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
});

/* ============================================================================
 * Tactile Textarea
 * ========================================================================== */
export const Textarea = forwardRef<
  HTMLTextAreaElement,
  TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className, ...props }, ref) {
  return (
    <div
      className={cn(
        'group/input relative rounded-2xl bg-gradient-to-b from-well to-canvas/95',
        'border border-border/50 shadow-[var(--primitive-shadow-sm)]',
        'transition-all duration-200',
        'hover:border-border/90',
        'focus-within:border-accent focus-within:shadow-[var(--primitive-shadow-glow)]'
      )}
    >
      <textarea
        ref={ref}
        className={cn(
          'w-full min-h-[120px] resize-y rounded-2xl bg-transparent px-4 py-3.5 text-sm text-foreground',
          'placeholder:text-muted-foreground/65 leading-relaxed focus:outline-none',
          className
        )}
        {...props}
      />
    </div>
  );
});

/* ============================================================================
 * Tactile Machined Number Stepper (replaces bland numeric inputs)
 * ========================================================================== */
export function NumberStepper({
  id,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  unit,
  disabled,
}: {
  id?: string;
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  disabled?: boolean;
}) {
  const clamp = (n: number) => Math.max(min, Math.min(max, n));

  return (
    <div
      className={cn(
        'group/input relative flex items-center justify-between gap-2 rounded-2xl bg-gradient-to-b from-well to-canvas/95',
        'border border-border/50 px-2 min-h-[50px] shadow-[var(--primitive-shadow-sm)]',
        'transition-all duration-200 hover:border-border/90',
        'focus-within:border-accent focus-within:shadow-[var(--primitive-shadow-glow)]',
        disabled && 'opacity-50 pointer-events-none'
      )}
    >
      <button
        type="button"
        disabled={disabled || value <= min}
        onClick={() => onChange(clamp(value - step))}
        aria-label="Decrease value"
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/80 border border-border/40 text-muted-foreground hover:text-foreground hover:border-accent/60 hover:bg-secondary/80 disabled:opacity-35 transition-colors"
      >
        <Minus className="h-4 w-4" weight="bold" aria-hidden="true" />
      </button>

      <div className="flex items-baseline justify-center gap-1.5 min-w-0 flex-1">
        <input
          id={id}
          type="text"
          inputMode="numeric"
          value={value}
          disabled={disabled}
          onChange={(e) => {
            const digits = e.target.value.replace(/[^0-9-]/g, '');
            if (digits === '' || digits === '-') return;
            const parsed = Number(digits);
            if (Number.isFinite(parsed)) onChange(clamp(parsed));
          }}
          className="w-16 bg-transparent text-center font-heading text-base font-bold text-foreground focus:outline-none"
        />
        {unit && (
          <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground select-none">
            {unit}
          </span>
        )}
      </div>

      <button
        type="button"
        disabled={disabled || value >= max}
        onClick={() => onChange(clamp(value + step))}
        aria-label="Increase value"
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/80 border border-border/40 text-muted-foreground hover:text-foreground hover:border-accent/60 hover:bg-secondary/80 disabled:opacity-35 transition-colors"
      >
        <Plus className="h-4 w-4" weight="bold" aria-hidden="true" />
      </button>
    </div>
  );
}

/* ============================================================================
 * Custom Portal Glassmorphic Select Dropdown (zero native OS <select> chrome)
 * ========================================================================== */
export interface SelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  accentTag?: string;
}

export function Select({
  id,
  value,
  onChange,
  options,
  placeholder = 'Select an option',
  searchable,
  searchPlaceholder = 'Filter options...',
  leftIcon,
  disabled,
  className,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  leftIcon?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const showSearch = searchable ?? options.length >= 8;

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value) || null,
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    if (!query.trim()) return options;
    const q = query.toLowerCase();
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.value.toLowerCase().includes(q) ||
        (o.badge && o.badge.toLowerCase().includes(q)) ||
        (o.description && o.description.toLowerCase().includes(q))
    );
  }, [options, query]);

  const computePosition = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const estimatedHeight = Math.min(340, options.length * 48 + (showSearch ? 68 : 20));
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estimatedHeight && rect.top > estimatedHeight;
    setCoords({
      top: openUp ? rect.top - 8 : rect.bottom + 8,
      left: Math.min(rect.left, window.innerWidth - Math.max(rect.width, 290) - 16),
      width: Math.max(rect.width, 290),
      openUp,
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    computePosition();
    const selectedIdx = filteredOptions.findIndex((o) => o.value === value);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Animate popover entrance
  useEffect(() => {
    if (!open || !menuRef.current) return;
    if (showSearch) {
      window.setTimeout(() => searchRef.current?.focus(), 20);
    }
    if (prefersReducedMotion()) return;
    const ctx = gsap.context(() => {
      gsap.fromTo(
        menuRef.current,
        { opacity: 0, y: coords?.openUp ? 8 : -8, scale: 0.98 },
        { opacity: 1, y: 0, scale: 1, duration: 0.2, ease: 'expo.out', clearProps: 'transform,opacity' }
      );
    }, menuRef);
    return () => ctx.revert();
  }, [open, coords?.openUp, showSearch]);

  // Close on outside click, escape, or scroll/resize reposition
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onReposition = () => computePosition();
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const choose = (val: string) => {
    onChange(val);
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => Math.min(filteredOptions.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredOptions[activeIndex];
      if (target) choose(target.value);
    }
  };

  return (
    <div className={cn('relative', className)}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => {
          setQuery('');
          setOpen((v) => !v);
        }}
        onKeyDown={handleKeyDown}
        className={cn(
          'group/select relative flex w-full min-h-[50px] items-center justify-between gap-3 rounded-2xl',
          'bg-gradient-to-b from-well to-canvas/95 border px-4 py-2.5 text-left',
          'shadow-[var(--primitive-shadow-sm)] transition-all duration-200',
          open
            ? 'border-accent shadow-[var(--primitive-shadow-glow)] bg-well'
            : 'border-border/50 hover:border-border/90 hover:bg-well',
          disabled && 'opacity-50 pointer-events-none'
        )}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {leftIcon && (
            <span
              aria-hidden="true"
              className={cn(
                'shrink-0 inline-flex transition-colors',
                open ? 'text-accent' : 'text-muted-foreground group-hover/select:text-foreground'
              )}
            >
              {leftIcon}
            </span>
          )}
          <span
            className={cn(
              'truncate text-[15px] font-medium',
              selectedOption ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </div>

        <CaretDown
          className={cn(
            'h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200',
            open && 'rotate-180 text-accent'
          )}
          weight="bold"
          aria-hidden="true"
        />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            onKeyDown={handleKeyDown}
            style={{
              position: 'fixed',
              left: coords.left,
              width: coords.width,
              ...(coords.openUp
                ? { bottom: window.innerHeight - coords.top }
                : { top: coords.top }),
            }}
            className="z-[70] overflow-hidden rounded-2xl bg-card/95 border border-border/60 shadow-[var(--modal-shadow)] backdrop-blur-xl"
          >
            {showSearch && (
              <div className="p-2.5 border-b border-border/35 bg-well/65">
                <div className="relative flex items-center">
                  <MagnifyingGlass
                    className="pointer-events-none absolute left-3 h-4 w-4 text-muted-foreground"
                    weight="bold"
                    aria-hidden="true"
                  />
                  <input
                    ref={searchRef}
                    type="text"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setActiveIndex(0);
                    }}
                    placeholder={searchPlaceholder}
                    className="w-full h-10 rounded-xl bg-canvas/90 border border-border/45 pl-9 pr-3 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-accent focus:outline-none"
                  />
                </div>
              </div>
            )}

            <ul
              role="listbox"
              className="max-h-72 overflow-y-auto p-2 space-y-1"
            >
              {filteredOptions.length === 0 ? (
                <li className="px-4 py-6 text-center text-sm text-muted-foreground">
                  No matching options
                </li>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isActive = idx === activeIndex;
                  return (
                    <li key={opt.value} role="option" aria-selected={isSelected}>
                      <button
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => choose(opt.value)}
                        className={cn(
                          'flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors duration-150',
                          isSelected
                            ? 'bg-accent/15 text-foreground border border-accent/45'
                            : isActive
                              ? 'bg-primary text-foreground border border-transparent'
                              : 'text-foreground/90 border border-transparent hover:bg-primary/70'
                        )}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={cn(
                                'font-mono text-sm',
                                isSelected ? 'font-bold text-accent-bright' : 'font-medium'
                              )}
                            >
                              {opt.label}
                            </span>
                            {opt.badge && (
                              <span className="rounded-full bg-info/15 border border-info/35 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-info">
                                {opt.badge}
                              </span>
                            )}
                            {opt.accentTag && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 border border-accent/35 px-2 py-0.5 font-mono text-[10px] font-semibold text-accent-bright">
                                <Sparkle className="h-2.5 w-2.5" weight="fill" aria-hidden="true" />
                                <span>{opt.accentTag}</span>
                              </span>
                            )}
                          </div>
                          {opt.description && (
                            <p className="text-xs text-muted-foreground leading-snug">
                              {opt.description}
                            </p>
                          )}
                        </div>

                        <span
                          aria-hidden="true"
                          className={cn(
                            'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition-opacity',
                            isSelected ? 'bg-accent text-on-accent opacity-100' : 'opacity-0'
                          )}
                        >
                          <Check className="h-3.5 w-3.5" weight="bold" />
                        </span>
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          </div>,
          document.body
        )}
    </div>
  );
}

/* ============================================================================
 * Field Wrapper (focus-illuminating mono eyebrow label + hint + error)
 * ========================================================================== */
export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="group/field space-y-2.5">
      <div className="flex items-center justify-between gap-4">
        <label
          htmlFor={htmlFor}
          className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground transition-colors duration-200 group-focus-within/field:text-accent"
        >
          {label}
        </label>
        {hint && (
          <span className="font-mono text-[11px] text-muted-foreground/85">{hint}</span>
        )}
      </div>
      {children}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/* ============================================================================
 * Tactile Hardware Toggle Switch
 * ========================================================================== */
export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex items-start justify-between gap-6 rounded-2xl border p-5 transition-all duration-200',
        checked
          ? 'bg-accent/[0.06] border-accent/40'
          : 'bg-well/75 border-border/35 hover:border-border/70',
        disabled && 'opacity-50'
      )}
    >
      <div className="space-y-1">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className={cn(
              'h-2 w-2 rounded-full transition-colors duration-200',
              checked ? 'bg-accent shadow-[var(--primitive-shadow-glow)]' : 'bg-muted-foreground/50'
            )}
          />
          <span className="text-sm font-semibold text-foreground">{label}</span>
        </div>
        {description && (
          <span className="block text-sm text-muted-foreground leading-relaxed">{description}</span>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-8 w-14 shrink-0 items-center rounded-full border transition-all duration-200',
          checked
            ? 'bg-accent border-accent shadow-[var(--primitive-shadow-glow)]'
            : 'bg-canvas border-border/60 hover:border-border',
          disabled && 'pointer-events-none'
        )}
      >
        <span
          className={cn(
            'inline-flex h-6 w-6 items-center justify-center rounded-full transition-transform duration-200',
            checked ? 'translate-x-7 bg-on-accent' : 'translate-x-1 bg-foreground/90'
          )}
        />
      </button>
    </div>
  );
}
