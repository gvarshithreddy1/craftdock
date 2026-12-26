import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { CheckCircle, Info, WarningCircle, X } from '@phosphor-icons/react';
import { cn } from '../../lib/cn';

type ToastTone = 'success' | 'error' | 'info';

interface ToastRecord {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
}

interface ToastContextValue {
  notify: (title: string, tone?: ToastTone, description?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastRecord[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (title: string, tone: ToastTone = 'success', description?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setItems((prev) => [...prev.slice(-3), { id, title, tone, description }]);
      window.setTimeout(() => dismiss(id), 4500);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="fixed bottom-6 right-6 z-50 flex w-full max-w-md flex-col gap-3 pointer-events-none px-4 sm:px-0"
      >
        {items.map((item) => (
          <div
            key={item.id}
            role="status"
            className={cn(
              'pointer-events-auto flex items-start gap-4 rounded-2xl border p-5 shadow-[var(--modal-shadow)] backdrop-blur-md',
              item.tone === 'success' && 'bg-card/95 border-accent/50',
              item.tone === 'error' && 'bg-card/95 border-destructive/60',
              item.tone === 'info' && 'bg-card/95 border-info/50'
            )}
          >
            <span className="mt-0.5 shrink-0" aria-hidden="true">
              {item.tone === 'success' && (
                <CheckCircle className="h-5 w-5 text-accent" weight="duotone" />
              )}
              {item.tone === 'error' && (
                <WarningCircle className="h-5 w-5 text-destructive" weight="duotone" />
              )}
              {item.tone === 'info' && (
                <Info className="h-5 w-5 text-info" weight="duotone" />
              )}
            </span>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-sm font-semibold text-foreground">{item.title}</p>
              {item.description && (
                <p className="text-xs text-muted-foreground leading-relaxed">{item.description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(item.id)}
              aria-label="Dismiss notification"
              className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
            >
              <X className="h-4 w-4" weight="bold" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
