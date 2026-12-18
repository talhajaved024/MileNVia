import type { AnalyticsWorkspace } from '@/api/analytics';
import type { Catalog } from '@/api/lookups';
import type { Category } from '@/design-system/charts';

/*
 * Status → series colour, keyed by code (presentation only). Order and labels come from the catalog (`taskStates`,
 * `marketingStatuses`); the colour assignments below were checked with the dataviz validator against the light and
 * dark surfaces for the catalog's default order (adjacent pairs: CVD and normal-vision separation pass; see
 * docs/frontend/ui-handoff.md). A status without a colour here is drawn neutral.
 */
const SERIES = (name: string) => `var(--series-${name})`;

const COLOR: Record<AnalyticsWorkspace, Record<string, string>> = {
  software: { backlog: SERIES('none'), todo: SERIES('blue'), active: SERIES('orange'), review: SERIES('violet'), done: SERIES('green'), cancelled: SERIES('magenta') },
  marketing: { planned: SERIES('blue'), in_progress: SERIES('orange'), in_review: SERIES('aqua'), blocked: SERIES('red'), on_hold: SERIES('violet'), completed: SERIES('green'), cancelled: SERIES('magenta') },
};

/** Marketing `unspecified` = a row whose status is blank (an analytics bucket, not a catalog status). */
export const UNSPECIFIED = 'unspecified';

/**
 * The workspace's statuses in catalog order with catalog labels, plus any status the server reports that the catalog
 * does not list (shown neutral with its raw value rather than dropped, so totals always add up).
 */
export function categoriesFor(workspace: AnalyticsWorkspace, seen: Iterable<string>, catalog: Catalog): Category[] {
  const colors = COLOR[workspace];
  const known: Category[] = catalog
    .options(workspace === 'software' ? 'taskStates' : 'marketingStatuses')
    .map((o) => ({ key: o.code, label: o.label, color: colors[o.code] ?? SERIES('none') }));
  if (workspace === 'marketing') known.push({ key: UNSPECIFIED, label: 'No status', color: SERIES('none') });
  const keys = new Set(known.map((c) => c.key));
  const extra = [...new Set(seen)].filter((s) => !keys.has(s)).map((s) => ({ key: s, label: s.replace(/_/g, ' '), color: SERIES('none') }));
  return [...known, ...extra];
}

export const countsOf = (byStatus: ReadonlyArray<{ status: string; count: number }>): Map<string, number> => {
  const m = new Map<string, number>();
  for (const { status, count } of byStatus) m.set(status, (m.get(status) ?? 0) + count);
  return m;
};
