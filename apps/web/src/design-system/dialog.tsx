import { AlertDialog as A, Dialog as D } from 'radix-ui';
import { X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { cn } from '@/lib/cn';
import { Button } from './button';
import { useReturnFocus } from './focus';
import { keepModalOpenForPicker, OverlayContainerContext, useModalContainer } from './overlay-container';

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

const overlay = 'fixed inset-0 z-40 bg-overlay animate-fade-in';

/** Modal dialog: focus is trapped and restored to the trigger on close (Radix). */
export function DialogContent(props: { title: string; description?: ReactNode; children?: ReactNode; className?: string; footer?: ReactNode }) {
  return (
    <D.Portal>
      <D.Overlay className={overlay} />
      <DialogPanel {...props} />
    </D.Portal>
  );
}

function DialogPanel({ title, description, children, className, footer }: { title: string; description?: ReactNode; children?: ReactNode; className?: string; footer?: ReactNode }) {
  const { ref, onCloseAutoFocus } = useReturnFocus();
  const { container, layer } = useModalContainer();
  return (
      <D.Content
        ref={ref}
        onCloseAutoFocus={onCloseAutoFocus}
        onEscapeKeyDown={keepModalOpenForPicker}
        className={cn(
          'fixed inset-0 z-50 m-auto flex h-fit max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg flex-col rounded-xl border border-border bg-surface shadow-lg animate-scale-in focus:outline-none',
          className,
        )}
        {...(description ? {} : { 'aria-describedby': undefined })}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <D.Title className="text-lg font-semibold">{title}</D.Title>
            {description ? <D.Description className="mt-1 text-sm text-muted">{description}</D.Description> : null}
          </div>
          <D.Close className="touch-target -mr-1 rounded-md p-1 text-muted hover:bg-surface-2 hover:text-ink" aria-label="Close">
            <X className="size-4" aria-hidden="true" />
          </D.Close>
        </div>
        <OverlayContainerContext.Provider value={container}>
          {children ? <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div> : null}
          {footer ? <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">{footer}</div> : null}
        </OverlayContainerContext.Provider>
        {layer}
      </D.Content>
  );
}

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  onConfirm: () => unknown;
  children?: ReactNode;
}

/** Confirmation for destructive actions (spec §02). Never uses native confirm(). */
export function ConfirmDialog(props: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  return (
    <A.Root open={props.open} onOpenChange={(next) => !busy && props.onOpenChange(next)}>
      <A.Portal>
        <A.Overlay className={overlay} />
        <ConfirmPanel {...props} busy={busy} setBusy={setBusy} />
      </A.Portal>
    </A.Root>
  );
}

function ConfirmPanel({ onOpenChange, title, description, confirmLabel, tone = 'danger', onConfirm, children, busy, setBusy }: ConfirmDialogProps & { busy: boolean; setBusy: (b: boolean) => void }) {
  const { ref, onCloseAutoFocus } = useReturnFocus();
  const { container, layer } = useModalContainer();
  return (
        <A.Content ref={ref} onCloseAutoFocus={onCloseAutoFocus} onEscapeKeyDown={keepModalOpenForPicker} className="fixed inset-0 z-50 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-md overflow-y-auto rounded-xl border border-border bg-surface p-5 shadow-lg animate-scale-in focus:outline-none">
          <A.Title className="text-lg font-semibold">{title}</A.Title>
          <A.Description className="mt-2 text-base text-muted">{description}</A.Description>
          {children ? <OverlayContainerContext.Provider value={container}><div className="mt-4">{children}</div></OverlayContainerContext.Provider> : null}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <A.Cancel asChild>
              <Button disabled={busy}>Cancel</Button>
            </A.Cancel>
            <Button
              variant={tone === 'danger' ? 'danger' : 'primary'}
              loading={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await onConfirm();
                  onOpenChange(false);
                } catch {
                  /* caller surfaces the error; keep dialog open */
                } finally {
                  setBusy(false);
                }
              }}
            >
              {confirmLabel}
            </Button>
          </div>
          {layer}
        </A.Content>
  );
}
