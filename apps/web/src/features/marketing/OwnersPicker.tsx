import { Check, Plus, Search, X } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { useId, useState } from 'react';
import type { MarketingPerson } from '@/api/contract';
import { describeError } from '@/api/errors';
import { useMarketingPeople } from '@/api/marketing';
import { Button } from '@/design-system/button';
import { Input } from '@/design-system/field';
import { Spinner } from '@/design-system/spinner';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { cn } from '@/lib/cn';

/**
 * Owner multi-select (contract 0.9.0): one or more active marketing contributors, at most 25. Selected owners are
 * removable chips; search results are toggle buttons (aria-pressed), so it works with keyboard, touch and screen
 * readers without a custom listbox.
 */
export function OwnersPicker({ value, onChange, error, disabled, forTask }: { value: MarketingPerson[]; onChange: (next: MarketingPerson[]) => void; error?: string; disabled?: boolean; /** The row being edited (contract 0.11.0 `forTask`). */ forTask?: string }) {
  const id = useId();
  const { marketingOwners: maxOwners } = useCatalog().limits;
  const [query, setQuery] = useState('');
  const q = useDebouncedValue(query.trim().slice(0, 80), 250);
  const people = useMarketingPeople('owner', q, !disabled, 25, forTask);
  const selected = new Set(value.map((p) => p.id));
  const full = value.length >= maxOwners;
  const toggle = (person: MarketingPerson) =>
    onChange(selected.has(person.id) ? value.filter((p) => p.id !== person.id) : full ? value : [...value, person]);
  const results = people.data?.items ?? [];

  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={error ? `${id}-error` : `${id}-hint`} disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium text-ink">Owners</legend>
      {value.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Selected owners">
          {value.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => toggle(p)}
                className="touch-target inline-flex h-7 items-center gap-1 rounded-full border border-border bg-surface-2 pl-2.5 pr-1.5 text-sm hover:border-border-strong"
                aria-label={`Remove ${p.name}`}
              >
                {p.name}
                <X className="size-3.5 text-muted" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No owners.</p>
      )}
      {disabled ? null : (
        <>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
            <Input type="search" aria-label="Find a contributor" placeholder="Find a contributor" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-8" maxLength={80} />
          </div>
          <div className="max-h-48 overflow-y-auto rounded-md border border-border" aria-busy={people.isFetching}>
            {people.isPending ? (
              <div className="flex justify-center p-3"><Spinner label="Loading contributors" /></div>
            ) : people.isError ? (
              <div role="alert" className="flex flex-wrap items-center gap-2 p-3 text-sm text-danger">
                {describeError(people.error).message}
                <Button size="sm" onClick={() => void people.refetch()}>Retry</Button>
              </div>
            ) : results.length === 0 ? (
              <p className="p-3 text-sm text-muted">{q ? 'No contributor matches that name.' : 'No active marketing contributors.'}</p>
            ) : (
              <ul aria-label="Contributors">
                {results.map((p) => {
                  const on = selected.has(p.id);
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        aria-pressed={on}
                        disabled={!on && full}
                        onClick={() => toggle(p)}
                        className={cn('flex min-h-9 w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-2 disabled:opacity-50', on && 'font-medium')}
                      >
                        {on ? <Check className="size-4 text-accent" aria-hidden="true" /> : <Plus className="size-4 text-muted" aria-hidden="true" />}
                        {p.name}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {people.data?.hasMore ? <p className="border-t border-border px-3 py-2 text-xs text-muted">Showing the first matches. Type more of a name to narrow the list.</p> : null}
          </div>
        </>
      )}
      {error ? <p id={`${id}-error`} className="text-sm text-danger">{error}</p> : null}
      <p id={`${id}-hint`} className="text-xs text-muted">{full ? `The maximum of ${maxOwners} owners is reached.` : 'Owners can update progress, status, completion date, remarks and link.'}</p>
    </fieldset>
  );
}
