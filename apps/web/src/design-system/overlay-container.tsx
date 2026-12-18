import { createContext, useCallback, useContext, useRef, useState } from 'react';

/*
 * Where picker popovers render. Inside a Radix modal (Dialog, Sheet) they must render inside the modal's own content
 * node: outside it, Radix's focus trap pulls focus back, `pointer-events: none` on the body blocks clicks and an outside
 * press closes the modal. `DialogContent` and `Sheet` provide their content element; elsewhere it is null (document body).
 */
export const OverlayContainerContext = createContext<HTMLElement | null>(null);
export const useOverlayContainer = () => useContext(OverlayContainerContext) ?? undefined;

/** Marks an open picker popover so a parent modal can leave the first Escape to the picker. */
export const PICKER_POPOVER_ATTR = 'data-picker-popover';

/**
 * For a Radix modal's `onEscapeKeyDown`: while a picker popover is open, the picker closes first and the modal stays
 * open (Radix listens in the capture phase, before the picker sees the key).
 */
export function keepModalOpenForPicker(event: KeyboardEvent) {
  const target = event.target instanceof Element ? event.target : null;
  if (document.querySelector(`[${PICKER_POPOVER_ATTR}]`) || target?.closest(`[${ESCAPE_OWNER_ATTR}]`)) event.preventDefault();
}

/** Marks a field with an unsaved draft: its own Escape (discard the draft) comes before the modal's. */
export const ESCAPE_OWNER_ATTR = 'data-escape-owner';

/**
 * For a Radix modal panel: `layer` is a full-viewport, click-through element rendered inside the modal content. Picker
 * popovers portal into it, so they stay inside the modal's focus trap and outside-press boundary, while their containing
 * block is the viewport (a container offset from the viewport makes React Aria keep popovers on screen incorrectly).
 * The modal panel itself must not be transformed when open (a transform would re-anchor the fixed layer).
 */
export function useModalContainer() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const layer = <div ref={setContainer} data-picker-layer="" className="pointer-events-none fixed inset-0" />;
  return { container, layer };
}

/**
 * Returns focus to a picker's trigger after its popover closes when nothing else took it. Inside a Radix modal the focus
 * trap moves focus to the dialog container as the popover unmounts, before React Aria's own restore runs; a deliberate
 * move elsewhere (clicking another control) is left alone.
 */
export function useReturnFocusOnClose<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const onOpenChange = useCallback((open: boolean) => {
    if (open) return;
    const settle = () => {
      const active = document.activeElement;
      const target = ref.current;
      if (target?.isConnected && (!active || active === document.body || active.matches('[role="dialog"], [role="alertdialog"]'))) target.focus({ preventScroll: true });
    };
    requestAnimationFrame(() => requestAnimationFrame(settle));
  }, []);
  return { ref, onOpenChange };
}
