import { useEffect, useRef, type ReactNode } from 'react';
import gsap from 'gsap';
import { X } from '@phosphor-icons/react';
import { cn } from '../../lib/cn';
import { prefersReducedMotion } from '../../lib/motion';

export function Modal({
  open,
  onClose,
  title,
  description,
  maxWidth = 'max-w-3xl',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  maxWidth?: string;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Keyboard Escape + scroll lock (never re-runs when parent re-renders)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';

    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  // Entrance animation runs strictly once when `open` becomes true
  useEffect(() => {
    if (!open || !panelRef.current || prefersReducedMotion()) return;

    const ctx = gsap.context(() => {
      gsap.fromTo(
        panelRef.current,
        { opacity: 0, y: 20, scale: 0.98 },
        {
          opacity: 1,
          y: 0,
          scale: 1,
          duration: 0.3,
          ease: 'expo.out',
          clearProps: 'transform,opacity',
        }
      );
    }, panelRef);

    return () => ctx.revert();
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-8"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cd-modal-title"
    >
      <div
        className="fixed inset-0 bg-well/80 backdrop-blur-md"
        onClick={() => onCloseRef.current()}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        className={cn(
          'relative z-10 w-full max-h-[90vh] overflow-y-auto rounded-[28px] bg-card border border-border/50 p-7 sm:p-10 shadow-[var(--modal-shadow)]',
          maxWidth
        )}
      >
        <div className="flex items-start justify-between gap-6 pb-7 border-b border-border/30">
          <div className="space-y-2">
            <h2 id="cd-modal-title" className="font-heading text-2xl sm:text-3xl font-bold text-foreground">
              {title}
            </h2>
            {description && (
              <p className="text-base text-muted-foreground leading-relaxed max-w-xl">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => onCloseRef.current()}
            aria-label="Close dialog"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-muted/70 text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
          >
            <X className="h-5 w-5" weight="bold" aria-hidden="true" />
          </button>
        </div>
        <div className="pt-8">{children}</div>
      </div>
    </div>
  );
}
