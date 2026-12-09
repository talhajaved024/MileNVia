import { Tooltip as T } from 'radix-ui';
import type { ReactElement, ReactNode } from 'react';
import { Kbd } from './kbd';

export const TooltipProvider = T.Provider;

export function Tooltip({ content, shortcut, children, side = 'bottom' }: { content: ReactNode; shortcut?: string; children: ReactElement; side?: 'top' | 'right' | 'bottom' | 'left' }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          side={side}
          sideOffset={6}
          className="z-50 flex items-center gap-2 rounded-md bg-ink px-2 py-1 text-xs text-canvas shadow-md animate-fade-in"
        >
          {content}
          {shortcut ? <Kbd className="border-transparent bg-white/15 text-canvas">{shortcut}</Kbd> : null}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
