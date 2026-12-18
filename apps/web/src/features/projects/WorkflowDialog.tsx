import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useCatalog } from '@/api/lookups';
import { useState } from 'react';
import type { TaskState, Workflow } from '@/api/contract';
import { describeError, fieldErrors } from '@/api/errors';
import { useConfigureWorkflow } from '@/api/tasks-extra';
import { Checkbox } from '@/design-system/checkbox';
import { ChoiceField } from '@/design-system/choice';
import { catalogChoices } from '@/design-system/catalog-choices';
import { Button, IconButton } from '@/design-system/button';
import { Dialog, DialogContent } from '@/design-system/dialog';
import { Input } from '@/design-system/field';
import { toast } from '@/design-system/toast';

interface Col {
  key: string;
  id?: string;
  name: string;
  /** Empty for a new column until the person picks a category from the catalog. */
  category: TaskState | '';
}

const MAX_COLUMNS = 32;
let seq = 0;

/**
 * Workflow editor (configureFlow): rename and reorder columns, add columns for any category and choose
 * the allowed column-to-column transitions. Existing columns keep their category (the server rejects a
 * change with COLUMN_MISMATCH) and cannot be removed through this operation.
 */
export function WorkflowDialog({ open, onOpenChange, projectId, flow }: { open: boolean; onOpenChange: (o: boolean) => void; projectId: string; flow: Workflow }) {
  const configure = useConfigureWorkflow(projectId);
  const catalog = useCatalog();
  const [cols, setCols] = useState<Col[]>(() => [...flow.columns].sort((a, b) => a.order - b.order).map((c) => ({ key: c.id, id: c.id, name: c.name, category: c.category })));
  const [edges, setEdges] = useState<ReadonlySet<string>>(() => new Set(flow.transitions.map((e) => `${e.from}>${e.to}`)));
  const [error, setError] = useState<string | null>(null);

  const update = (key: string, patch: Partial<Col>) => setCols((prev) => prev.map((c) => (c.key === key ? { ...c, ...patch } : c)));
  const shift = (index: number, by: -1 | 1) =>
    setCols((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      if (item) next.splice(index + by, 0, item);
      return next;
    });
  const remove = (key: string) => {
    setCols((prev) => prev.filter((c) => c.key !== key));
    setEdges((prev) => new Set([...prev].filter((e) => !e.split('>').includes(key))));
  };
  const toggle = (from: string, to: string) =>
    setEdges((prev) => {
      const next = new Set(prev);
      const k = `${from}>${to}`;
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const save = () => {
    const names = cols.map((c) => c.name.trim().toLowerCase());
    if (names.some((n) => !n)) return setError('Every column needs a name.');
    if (new Set(names).size !== names.length) return setError('Column names must be unique.');
    const columns = cols.flatMap((c, order) => (c.category && (c.id || catalog.has('taskStates', c.category)) ? [{ ...(c.id ? { id: c.id } : {}), name: c.name.trim(), category: c.category, order }] : []));
    if (columns.length !== cols.length) return setError('Choose a category for every new column.');
    setError(null);
    const ref = new Map(cols.map((c) => [c.key, c.id ?? c.name.trim()]));
    const transitions = [...edges].flatMap((e) => {
      const [from, to] = e.split('>');
      const a = from ? ref.get(from) : undefined;
      const b = to ? ref.get(to) : undefined;
      return a && b ? [{ from: a, to: b }] : [];
    });
    configure.mutate(
      { expectedVersion: flow.version, columns, transitions },
      {
        onSuccess: () => {
          toast.success('Workflow saved');
          onOpenChange(false);
        },
        onError: (e) => {
          const f = fieldErrors(e);
          const d = describeError(e);
          setError(Object.keys(f).length ? Object.values(f).join(' ') : `${d.title}. ${d.message}`);
        },
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Configure workflow"
        description="Columns map to a status category. Transitions decide where a card in each column may move."
        className="max-w-3xl"
        footer={
          <>
            <Button onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button variant="primary" onClick={save} loading={configure.isPending}>Save workflow</Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          {error ? <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p> : null}
          <section aria-labelledby="wf-columns" className="flex flex-col gap-2">
            <h3 id="wf-columns" className="text-sm font-semibold">Columns</h3>
            <ol className="flex flex-col gap-2">
              {cols.map((c, i) => (
                <li key={c.key} className="flex flex-wrap items-center gap-2">
                  <span className="w-5 text-right text-xs text-muted tabular" aria-hidden="true">{i + 1}</span>
                  <Input aria-label={`Column ${i + 1} name`} value={c.name} maxLength={200} onChange={(e) => update(c.key, { name: e.target.value })} className="h-8 min-w-40 flex-1" />
                  <ChoiceField label={`Column ${i + 1} category`} hideLabel size="sm" className="w-36" value={c.category || null} disabled={Boolean(c.id)} placeholder="Choose…"
                    options={catalogChoices(catalog, 'taskStates', { current: c.category })} onChange={(code) => update(c.key, { category: code as TaskState })} />
                  <IconButton size="sm" label={`Move ${c.name || 'column'} up`} icon={<ArrowUp />} disabled={i === 0} onClick={() => shift(i, -1)} tooltip={false} />
                  <IconButton size="sm" label={`Move ${c.name || 'column'} down`} icon={<ArrowDown />} disabled={i === cols.length - 1} onClick={() => shift(i, 1)} tooltip={false} />
                  {c.id ? <span className="w-8" aria-hidden="true" /> : <IconButton size="sm" label={`Remove new column ${c.name || i + 1}`} icon={<Trash2 />} onClick={() => remove(c.key)} tooltip={false} />}
                </li>
              ))}
            </ol>
            <div className="flex items-center gap-3">
              <Button size="sm" disabled={cols.length >= MAX_COLUMNS} onClick={() => setCols((prev) => [...prev, { key: `new-${++seq}`, name: '', category: '' }])}><Plus aria-hidden="true" /> Add column</Button>
              <span className="text-xs text-muted">Saved columns keep their category and cannot be removed here. Up to {MAX_COLUMNS} columns.</span>
            </div>
          </section>
          <section aria-labelledby="wf-transitions" className="flex flex-col gap-2">
            <h3 id="wf-transitions" className="text-sm font-semibold">Allowed transitions</h3>
            <p className="text-xs text-muted">Rows are the current column; tick each column a card may move to.</p>
            <div className="relative max-w-full overflow-x-auto rounded-lg border border-border">
              <table className="text-sm">
                <caption className="sr-only">Allowed transitions from each column (rows) to each column (columns)</caption>
                <thead className="bg-surface-2">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left font-medium text-muted">From \ To</th>
                    {cols.map((c, i) => <th key={c.key} scope="col" className="max-w-24 truncate px-2 py-2 text-center font-medium">{c.name || `Column ${i + 1}`}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {cols.map((from, i) => (
                    <tr key={from.key} className="border-t border-border">
                      <th scope="row" className="max-w-40 truncate px-3 py-1.5 text-left font-medium">{from.name || `Column ${i + 1}`}</th>
                      {cols.map((to, j) => (
                        <td key={to.key} className="px-2 py-1.5 text-center">
                          {from.key === to.key ? (
                            <span className="text-muted" aria-label="Same column">—</span>
                          ) : (
                            <Checkbox
                              className="justify-center"
                              aria-label={`${from.name || `Column ${i + 1}`} to ${to.name || `Column ${j + 1}`}`}
                              checked={edges.has(`${from.key}>${to.key}`)}
                              onChange={() => toggle(from.key, to.key)}
                            />
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
