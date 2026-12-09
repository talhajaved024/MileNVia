import { type PointerEvent, useRef } from 'react';
import './glass.css';

const clamp = (v: number) => Math.max(-1, Math.min(1, v));
const MAX_TILT_X = 3; // degrees, kept small so text stays readable while tilted
const MAX_TILT_Y = 4;
const MARGIN = 24; // px around the card that still counts as "over" it

/**
 * Subtle 3D tilt + specular sheen for a `.glass-card` while a mouse is over it (handlers go on the
 * surrounding stage). Elsewhere the card rests flat, so its text stays crisp. Writes CSS variables on
 * the card (no React re-render). Touch/pen and reduced motion always get a flat card.
 */
export function useGlassTilt<T extends HTMLElement = HTMLDivElement>() {
  const cardRef = useRef<T>(null);

  const reset = () => {
    const card = cardRef.current;
    if (!card) return;
    card.style.setProperty('--rx', '0deg');
    card.style.setProperty('--ry', '0deg');
    card.style.setProperty('--sheen', '0');
  };

  const onPointerMove = (e: PointerEvent) => {
    const card = cardRef.current;
    if (!card || e.pointerType !== 'mouse' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const r = card.getBoundingClientRect();
    if (e.clientX < r.left - MARGIN || e.clientX > r.right + MARGIN || e.clientY < r.top - MARGIN || e.clientY > r.bottom + MARGIN) {
      reset();
      return;
    }
    const dx = clamp((e.clientX - (r.left + r.width / 2)) / (r.width / 2));
    const dy = clamp((e.clientY - (r.top + r.height / 2)) / (r.height / 2));
    card.style.setProperty('--ry', `${(dx * MAX_TILT_Y).toFixed(2)}deg`);
    card.style.setProperty('--rx', `${(-dy * MAX_TILT_X).toFixed(2)}deg`);
    card.style.setProperty('--mx', `${Math.round(e.clientX - r.left)}px`);
    card.style.setProperty('--my', `${Math.round(e.clientY - r.top)}px`);
    card.style.setProperty('--sheen', '1');
  };

  return { cardRef, stageProps: { onPointerMove, onPointerLeave: reset } };
}
