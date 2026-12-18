import { Dialog as D } from 'radix-ui';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useReturnFocus } from './focus';
import { keepModalOpenForPicker, OverlayContainerContext, useModalContainer } from './overlay-container';

/**
 * Side sheet (right drawer on >=768px, full-screen sheet on mobile) for detail views and mobile nav.
 * Built on Dialog so focus is trapped and restored, Esc closes, and the background is inert.
 */
interface SheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  side?: 'right' | 'left';
  children: ReactNode;
  headerActions?: ReactNode;
  className?: string;
  hideTitle?: boolean;
}

export function Sheet({ open, onOpenChange, ...rest }: SheetProps) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-overlay animate-fade-in" />
        <SheetPanel {...rest} />
      </D.Portal>
    </D.Root>
  );
}

function SheetPanel({ title, side = 'right', children, headerActions, className, hideTitle = false }: Omit<SheetProps, 'open' | 'onOpenChange'>) {
  const { ref, onCloseAutoFocus } = useReturnFocus();
  const { container, layer } = useModalContainer();
  return (
        <D.Content
          ref={ref}
          onCloseAutoFocus={onCloseAutoFocus}
          onEscapeKeyDown={keepModalOpenForPicker}
          aria-describedby={undefined}
          className={cn(
            'fixed inset-y-0 z-50 flex w-full flex-col border-border bg-surface shadow-lg focus:outline-none',
            side === 'right' ? 'right-0 animate-slide-in-right md:w-[min(720px,90vw)] md:border-l' : 'left-0 animate-slide-in-left w-[min(300px,85vw)] border-r',
            className,
          )}
        >
          <OverlayContainerContext.Provider value={container}>
          <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
            <D.Title className={cn('min-w-0 flex-1 truncate text-base font-semibold', hideTitle && 'sr-only')}>{title}</D.Title>
            {hideTitle ? <div className="flex-1" /> : null}
            {headerActions}
            <D.Close className="touch-target rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-ink" aria-label="Close">
              <X className="size-4" aria-hidden="true" />
            </D.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
          </OverlayContainerContext.Provider>
          {layer}
        </D.Content>
  );
}
