import type { Catalog, LabelGroup } from '@/api/lookups';
import type { ChoiceOption } from './choice';

/**
 * Options for a catalog group (contract 0.21.x) in server order with server labels. A saved value the catalog no longer
 * offers is listed first as a disabled "(no longer available)" option, so the record is shown truthfully but the
 * obsolete value can never be chosen again; `only` narrows the list (the current value always stays).
 */
export function catalogChoices(catalog: Catalog, group: LabelGroup, opts: { current?: string | null; only?: (code: string) => boolean } = {}): ChoiceOption[] {
  const { current, only } = opts;
  const options = (catalog.options(group) as { code: string; label: string }[])
    .filter((o) => !only || only(o.code) || o.code === current)
    .map((o) => ({ id: o.code, label: o.label }));
  return current && !options.some((o) => o.id === current) ? [{ id: current, label: `${current} (no longer available)`, disabled: true }, ...options] : options;
}

/** Prepends an explicit "none/all" choice (id ''), distinct from a required field with nothing chosen. */
export const withNone = (label: string, options: ChoiceOption[]): ChoiceOption[] => [{ id: '', label }, ...options];
