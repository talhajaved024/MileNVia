import { Toast as T } from 'radix-ui';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { describeError } from '@/api/errors';
import { cn } from '@/lib/cn';

type ToastTone = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  description?: string;
}

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function push(tone: ToastTone, title: string, description?: string) {
  items = [...items.slice(-3), { id: nextId++, tone, title, description }];
  emit();
}
function dismiss(id: number) {
  items = items.filter((t) => t.id !== id);
  emit();
}

/** Non-blocking feedback. Radix Toast announces politely to screen readers. */
export const toast = {
  success: (title: string, description?: string) => push('success', title, description),
  info: (title: string, description?: string) => push('info', title, description),
  error: (title: string, description?: string) => push('error', title, description),
  fromError: (error: unknown, fallbackTitle?: string) => {
    const d = describeError(error);
    push('error', fallbackTitle ?? d.title, d.message);
  },
};

const icons = { success: CheckCircle2, error: AlertTriangle, info: Info };

export function Toaster() {
  const list = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => items,
    () => items,
  );
  return (
    <T.Provider swipeDirection="right" duration={5000}>
      {list.map((t) => {
        const Icon = icons[t.tone];
        return (
          <T.Root
            key={t.id}
            type={t.tone === 'error' ? 'foreground' : 'background'}
            duration={t.tone === 'error' ? 8000 : 5000}
            onOpenChange={(open) => !open && dismiss(t.id)}
            className="grid grid-cols-[auto_1fr_auto] items-start gap-3 rounded-lg border border-border bg-surface p-3 shadow-lg animate-slide-in-up data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)]"
          >
            <Icon className={cn('mt-0.5 size-4', t.tone === 'success' && 'text-success', t.tone === 'error' && 'text-danger', t.tone === 'info' && 'text-info')} aria-hidden="true" />
            <div className="min-w-0">
              <T.Title className="text-base font-medium">{t.title}</T.Title>
              {t.description ? <T.Description className="mt-0.5 text-sm text-muted">{t.description}</T.Description> : null}
            </div>
            <T.Close className="rounded p-0.5 text-muted hover:bg-surface-2 hover:text-ink" aria-label="Dismiss notification">
              <X className="size-4" aria-hidden="true" />
            </T.Close>
          </T.Root>
        );
      })}
      <T.Viewport className="fixed bottom-0 right-0 z-[60] flex w-full max-w-sm flex-col gap-2 p-4 outline-none max-md:bottom-16" />
    </T.Provider>
  );
}
