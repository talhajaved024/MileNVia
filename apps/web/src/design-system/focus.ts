import { type RefObject, useCallback, useLayoutEffect, useRef } from 'react';

/*
 * Focus restoration for overlays opened from state rather than a Radix <Trigger> (spec §03: focus
 * trapping AND restoration). Radix restores focus only to its own Trigger, so dialogs opened from menus,
 * buttons elsewhere or URL state would otherwise drop focus on <body>.
 *
 * A short history of interacted elements is kept because by the time the overlay's layout effect runs,
 * React may already have moved focus into it (autoFocus), so document.activeElement is not the invoker.
 */
const INTERACTIVE = 'button, a[href], input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])';
const history: HTMLElement[] = [];

if (typeof document !== 'undefined') {
  const record = (event: Event) => {
    const el = event.target instanceof Element ? event.target.closest<HTMLElement>(INTERACTIVE) : null;
    if (!el || el.closest('[role="menu"], [role="listbox"]')) return;
    if (history[history.length - 1] !== el) history.push(el);
    if (history.length > 12) history.shift();
  };
  document.addEventListener('focusin', record, true);
  document.addEventListener('pointerdown', record, true);
}

function resolveInvoker(content: HTMLElement | null): HTMLElement | null {
  const inside = (el: Element) => content?.contains(el) ?? false;
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (active && active !== document.body && !inside(active)) {
    const menu = active.closest<HTMLElement>('[role="menu"]');
    if (!menu) return active;
    // Opened from a menu item: return to the button that opened the menu.
    const trigger = menu.id ? document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(menu.id)}"]`) : null;
    if (trigger) return trigger;
  }
  for (const el of [...history].reverse()) {
    if (el.isConnected && !inside(el)) return el;
  }
  return null;
}

/**
 * Call inside overlay content (mounted on open). Attach `ref` to the Radix Content element and pass
 * `onCloseAutoFocus` to it.
 */
export function useReturnFocus<T extends HTMLElement = HTMLDivElement>(): { ref: RefObject<T | null>; onCloseAutoFocus: (event: Event) => void } {
  const ref = useRef<T>(null);
  const target = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    target.current = resolveInvoker(ref.current);
  }, []);
  const onCloseAutoFocus = useCallback((event: Event) => {
    const el = target.current;
    if (el && el.isConnected) {
      event.preventDefault();
      el.focus({ preventScroll: true });
    }
  }, []);
  return { ref, onCloseAutoFocus };
}
