import type { AnalyticsWorkspace } from '@/api/analytics';
import { MARKETING_STATUSES, TASK_STATES } from '@/api/contract';
import { MARKETING_STATUS_META, STATE_META } from '@/design-system/badge';
import type { Category } from '@/design-system/charts';

/*
 * Status → series colour, in each workspace's lifecycle order (the stacking and legend order). Both assignments were
 * checked with the dataviz validator against the light and dark surfaces (adjacent pairs: CVD and normal-vision
 * separation pass; see docs/frontend/ui-handoff.md). Never reorder without re-running it.
 */
const SERIES = (name: string) => `var(--series-${name})`;

const SOFTWARE_COLOR: Record<(typeof TASK_STATES)[number], string> = {
  backlog: SERIES('none'),
  todo: SERIES('blue'),
  active: SERIES('orange'),
  review: SERIES('violet'),
  done: SERIES('green'),
  cancelled: SERIES('magenta'),
};

const MARKETING_COLOR: Record<(typeof MARKETING_STATUSES)[number], string> = {
  planned: SERIES('blue'),
  in_progress: SERIES('orange'),
  in_review: SERIES('aqua'),
  blocked: SERIES('red'),
  on_hold: SERIES('violet'),
  completed: SERIES('green'),
  cancelled: SERIES('magenta'),
};

/** Marketing `unspecified` = a row whose status is blank. */
export const UNSPECIFIED = 'unspecified';

export const STATUS_CATEGORIES: Record<AnalyticsWorkspace, Category[]> = {
  software: TASK_STATES.map((s) => ({ key: s, label: STATE_META[s].label, color: SOFTWARE_COLOR[s] })),
  marketing: [
    ...MARKETING_STATUSES.map((s) => ({ key: s, label: MARKETING_STATUS_META[s].label, color: MARKETING_COLOR[s] })),
    { key: UNSPECIFIED, label: 'No status', color: SERIES('none') },
  ],
};

/**
 * The workspace's categories plus any status the server reports that this build does not know yet (shown neutral
 * with its raw value rather than dropped, so totals always add up).
 */
export function categoriesFor(workspace: AnalyticsWorkspace, seen: Iterable<string>): Category[] {
  const known = STATUS_CATEGORIES[workspace];
  const keys = new Set(known.map((c) => c.key));
  const extra = [...new Set(seen)].filter((s) => !keys.has(s)).map((s) => ({ key: s, label: s.replace(/_/g, ' '), color: SERIES('none') }));
  return [...known, ...extra];
}

export const countsOf = (byStatus: ReadonlyArray<{ status: string; count: number }>): Map<string, number> => {
  const m = new Map<string, number>();
  for (const { status, count } of byStatus) m.set(status, (m.get(status) ?? 0) + count);
  return m;
};
