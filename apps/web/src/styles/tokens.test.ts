import { describe, expect, it } from 'vitest';
import css from './index.css?raw';

/*
 * Guards the colour tokens against WCAG 2.2 AA regressions: 4.5:1 for text pairs, 3:1 for form-control
 * boundaries (1.4.11). axe checks rendered text contrast but not non-text contrast, hence this test.
 */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  const body = css.slice(start, css.indexOf('}', start));
  return Object.fromEntries([...body.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrast(a: string | undefined, b: string | undefined): number {
  if (!a || !b) throw new Error('missing token');
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT_PAIRS = [
  ['ink', 'canvas'], ['ink', 'surface'], ['muted', 'canvas'], ['muted', 'surface'], ['muted', 'surface-2'],
  ['accent-ink', 'accent'], ['accent', 'surface'], ['accent', 'accent-soft'],
  ['success', 'success-soft'], ['warning', 'warning-soft'], ['danger', 'danger-soft'], ['info', 'info-soft'],
] as const;
const CONTROL_PAIRS = [['control-border', 'surface'], ['control-border', 'surface-2'], ['control-border', 'canvas']] as const;

describe.each([
  ['light', ':root {'],
  ['dark', "[data-theme='dark'] {"],
])('%s theme tokens', (_name, selector) => {
  const t = tokens(selector);
  it.each(TEXT_PAIRS)('%s on %s meets 4.5:1', (fg, bg) => {
    expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(4.5);
  });
  it.each(CONTROL_PAIRS)('%s on %s meets 3:1', (fg, bg) => {
    expect(contrast(t[fg], t[bg])).toBeGreaterThanOrEqual(3);
  });
});
