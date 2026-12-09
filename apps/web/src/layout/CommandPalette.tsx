import { Dialog as D } from 'radix-ui';
import { CircleDot, CornerDownLeft, FolderKanban, type LucideIcon, Moon, Plus, Search, Sun } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { flattenPages, useProjectSearch, useProjects, useTaskSearch } from '@/api/queries';
import { describeError } from '@/api/errors';
import { usePreferences } from '@/app/preferences';
import { useIdentity } from '@/auth/session';
import { useReturnFocus } from '@/design-system/focus';
import { Kbd } from '@/design-system/kbd';
import { Spinner } from '@/design-system/spinner';
import { cn } from '@/lib/cn';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { useNavItems } from './nav-items';

interface Command {
  id: string;
  group: 'Navigate' | 'Actions' | 'Projects' | 'Tasks';
  label: string;
  hint?: string;
  icon: LucideIcon;
  run: () => void;
}

/**
 * Global command palette (spec §03 Search). Commands filter locally; projects (`GET /projects?q=`) and tasks
 * (`GET /search`) are searched on the server, so results never exceed the user's visibility and are not limited
 * to the first loaded page. Requests are debounced and cancelled when the query changes.
 */
export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const identity = useIdentity();
  const { theme, update } = usePreferences();
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query.trim().slice(0, 80), 250);
  const [active, setActive] = useState(0);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const projects = useProjects();
  const projectSearch = useProjectSearch(debounced);
  const taskSearch = useTaskSearch(debounced);
  const searching = debounced.length > 0;
  const { ref: contentRef, onCloseAutoFocus } = useReturnFocus();

  const navItems = useNavItems();
  const commands = useMemo<Command[]>(() => {
    const go = (to: string) => () => {
      onOpenChange(false);
      navigate(to);
    };
    const list: Command[] = navItems.map((n) => ({ id: `nav:${n.to}`, group: 'Navigate', label: `Go to ${n.label}`, icon: n.icon, run: go(n.to) }));
    if (identity.canCreateProject) list.push({ id: 'act:new-project', group: 'Actions', label: 'Create project', icon: Plus, run: go('/projects?new=1') });
    const dark = document.documentElement.dataset.theme === 'dark';
    list.push({ id: 'act:theme', group: 'Actions', label: dark ? 'Switch to light theme' : 'Switch to dark theme', icon: dark ? Sun : Moon, run: () => { update({ theme: dark ? 'light' : 'dark' }); onOpenChange(false); } });
    const q = debounced.toLowerCase();
    const local = q ? list.filter((c) => c.label.toLowerCase().includes(q)) : list;
    const projectItems = searching ? (projectSearch.data?.items ?? []) : flattenPages(projects.data).slice(0, 8);
    for (const p of projectItems) {
      local.push({ id: `project:${p.id}`, group: 'Projects', label: p.name, hint: p.key + (p.archived ? ' · Archived' : ''), icon: FolderKanban, run: go(`/projects/${p.id}`) });
    }
    if (searching) {
      for (const t of taskSearch.data?.items ?? []) {
        local.push({ id: `task:${t.id}`, group: 'Tasks', label: t.title, hint: `${t.projectKey}-${t.number}`, icon: CircleDot, run: go(`/projects/${t.projectId}/list?task=${t.id}`) });
      }
    }
    return local;
    // theme is a dependency so the toggle label stays in sync
  }, [navItems, identity.canCreateProject, navigate, onOpenChange, projects.data, projectSearch.data, taskSearch.data, searching, debounced, update, theme]); // eslint-disable-line react-hooks/exhaustive-deps

  const results = commands;
  const searchError = projectSearch.error ?? taskSearch.error;
  const pending = query.trim().slice(0, 80) !== debounced || projectSearch.isFetching || taskSearch.isFetching || (!searching && projects.isFetching);

  // The palette unmounts when closed, so query/active reset naturally; clamp active to the result set.
  const current = Math.max(0, Math.min(active, results.length - 1));
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(Math.min(current + 1, results.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(Math.max(current - 1, 0)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(results.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); results[current]?.run(); }
  };

  let lastGroup: string | null = null;
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-overlay animate-fade-in" />
        <D.Content
          ref={contentRef}
          onCloseAutoFocus={onCloseAutoFocus}
          aria-describedby={undefined}
          className="fixed left-1/2 top-[12vh] z-50 flex max-h-[min(560px,76vh)] w-[calc(100vw-1.5rem)] max-w-xl -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-lg animate-scale-in focus:outline-none max-md:top-3"
        >
          <D.Title className="sr-only">Command palette</D.Title>
          <div className="flex items-center gap-2 border-b border-border px-4">
            <Search className="size-4 text-muted" aria-hidden="true" />
            <input
              autoFocus
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={results[current] ? `${listId}-${current}` : undefined}
              aria-autocomplete="list"
              aria-label="Search commands, projects and tasks"
              placeholder="Search commands, projects and tasks…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              maxLength={200}
              className="h-12 flex-1 bg-transparent text-base outline-none placeholder:text-muted"
            />
            {pending ? <Spinner label="Searching" /> : null}
          </div>
          <div ref={listRef} id={listId} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {results.length === 0 ? (
              <p className="px-3 py-8 text-center text-base text-muted" role="status">{pending ? 'Searching…' : 'No matching commands, projects or tasks.'}</p>
            ) : (
              results.map((c, i) => {
                const header = c.group !== lastGroup ? c.group : null;
                lastGroup = c.group;
                const Icon = c.icon;
                return (
                  <div key={c.id}>
                    {header ? <div className="px-2.5 pb-1 pt-2.5 text-xs font-medium text-muted" aria-hidden="true">{header}</div> : null}
                    <div
                      id={`${listId}-${i}`}
                      data-index={i}
                      role="option"
                      aria-selected={i === current}
                      onMouseMove={() => setActive(i)}
                      onClick={() => c.run()}
                      className={cn('flex h-10 cursor-pointer items-center gap-3 rounded-md px-2.5 text-base', i === current && 'bg-surface-2')}
                    >
                      <Icon className="size-4 shrink-0 text-muted" aria-hidden="true" />
                      <span className="min-w-0 flex-1 truncate">{c.label}</span>
                      {c.hint ? <span className="font-mono text-xs text-muted">{c.hint}</span> : null}
                      {i === current ? <CornerDownLeft className="size-3.5 text-muted" aria-hidden="true" /> : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>
          <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2 text-xs text-muted">
            <span role="status" className={searchError ? 'text-danger' : undefined}>
              {searchError ? `Search failed: ${describeError(searchError).title}` : searching && !pending ? `${results.length} result${results.length === 1 ? '' : 's'}` : ''}
            </span>
            <span className="hidden items-center gap-1 sm:flex"><Kbd>↑</Kbd><Kbd>↓</Kbd> to move <Kbd>Esc</Kbd> to close</span>
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
