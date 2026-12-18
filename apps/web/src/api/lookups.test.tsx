import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import type { Identity, Lookups } from '@/api/contract';
import { qk } from '@/api/query-keys';
import { LookupsGate } from '@/app/LookupsGate';
import { createQueryClient } from '@/app/query-client';
import { catalogChoices, withNone } from '@/design-system/catalog-choices';
import { ChoiceField } from '@/design-system/choice';
import { expectNoAxeViolations } from '@/test/axe';
import { fixtureLookups, testCatalog } from '@/test/catalog';
import { useCatalog } from './lookups';

/*
 * Database-driven vocabulary (contract 0.21.x, docs/backend/claude-lookups.md): the UI shows the server's options in the
 * server's order with the server's labels, keeps an obsolete saved value visible but unselectable, and never falls back
 * to local lists when GET /lookups fails.
 */

const ME: Identity = {
  id: 'u1', name: 'Sam Senior', role: 'senior', csrfToken: 'tok', canManageUsers: false, canCreateProject: false, timezone: 'UTC',
  preferences: {} as Identity['preferences'], specialty: null, canAccessSoftware: true, canAccessMarketing: false, canManageMarketing: false, domain: 'software',
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
  csrf.set(null);
});

/** What a screen inside the gate renders: a select built from the catalog. */
function StatusPicker() {
  const catalog = useCatalog();
  return <ChoiceField label="Status" options={withNone('All statuses', catalogChoices(catalog, 'taskStates'))} value="" onChange={() => undefined} />;
}

function renderGate(lookups: () => Response) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input instanceof Request ? input.url : input), 'http://localhost').pathname.replace(/^\/api\/v1/, '');
      calls.push(path);
      return path === '/lookups' ? lookups() : json(404, { error: { code: 'NOT_FOUND', message: 'not found', details: [] }, requestId: 'r' });
    }),
  );
  const queryClient = createQueryClient();
  queryClient.setQueryData(qk.session(), ME);
  csrf.set('tok');
  render(<QueryClientProvider client={queryClient}><LookupsGate><StatusPicker /></LookupsGate></QueryClientProvider>);
  return { calls, queryClient };
}

/** Opens a ChoiceField and returns its option labels in display order. */
async function optionLabels(trigger: HTMLElement) {
  await userEvent.setup().click(trigger);
  return within(await screen.findByRole('listbox')).getAllByRole('option').map((o) => o.textContent);
}

describe('LookupsGate', () => {
  it('loads the catalog once for the identity and renders choices in server order with server labels', async () => {
    const reordered: Lookups = structuredClone(fixtureLookups);
    reordered.taskStates = [...reordered.taskStates].reverse().map((s) => (s.code === 'review' ? { ...s, label: 'Awaiting QA' } : s));
    const { calls, queryClient } = renderGate(() => json(200, reordered));
    expect(screen.getByRole('status')).toHaveTextContent('Loading your workspace');
    const select = await screen.findByRole('button', { name: /Status/ });
    expect(await optionLabels(select)).toEqual(['All statuses', 'Cancelled', 'Done', 'Awaiting QA', 'In Progress', 'To Do', 'Backlog']);
    expect(calls.filter((p) => p === '/lookups')).toHaveLength(1);
    expect(queryClient.getQueryData(qk.lookups(ME.id))).toBeTruthy();
  });

  it('shows an accessible error with Retry and Sign out and no fallback list, then recovers on Retry', async () => {
    let fail = true;
    const { calls } = renderGate(() => (fail ? json(503, { error: { code: 'UNAVAILABLE', message: 'busy', details: [] }, requestId: 'r' }) : json(200, fixtureLookups)));
    const alert = await screen.findByRole('alert', {}, { timeout: 10_000 });
    expect(within(alert).getByText('The workspace could not load its settings')).toBeInTheDocument();
    expect(within(alert).getByRole('button', { name: 'Sign out' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /Status/ })).toBeNull();
    expect(screen.queryByText('In Progress')).toBeNull();
    await expectNoAxeViolations(document.body);
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('button', { name: /Status/ })).toBeInTheDocument();
    expect(calls.filter((p) => p === '/lookups').length).toBeGreaterThanOrEqual(2);
  }, 20_000);
});

describe('catalogChoices in ChoiceField', () => {
  it('follows a database rename, reorder and removal; a removed saved value stays visible but cannot be chosen', async () => {
    const user = userEvent.setup();
    const changed = testCatalog((l) => {
      l.taskPriorities = l.taskPriorities.filter((p) => p.code !== 'low').reverse().map((p) => (p.code === 'urgent' ? { ...p, label: 'Critical' } : p));
    });
    render(<ChoiceField label="Priority" options={catalogChoices(changed, 'taskPriorities', { current: 'low' })} value="low" onChange={() => undefined} />);
    const trigger = screen.getByRole('button', { name: /Priority/ });
    expect(trigger).toHaveTextContent('low (no longer available)');
    await user.click(trigger);
    const labels = within(await screen.findByRole('listbox')).getAllByRole('option').map((o) => o.textContent);
    expect(labels[0]).toBe('low (no longer available)');
    expect(labels.slice(1)).toEqual(changed.options('taskPriorities').map((p) => p.label));
    expect(labels).toContain('Critical');
    expect(screen.getByRole('option', { name: 'low (no longer available)' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('never selects anything the person did not choose: no saved value means no obsolete entry and no preselection', () => {
    const options = withNone('Not specified', catalogChoices(testCatalog(), 'taskTypes'));
    expect(options.some((o) => o.disabled)).toBe(false);
    render(<ChoiceField label="Type" options={options} value="" onChange={() => undefined} />);
    expect(screen.getByRole('button', { name: /Type/ })).toHaveTextContent('Not specified');
    const { unmount } = render(<ChoiceField label="Kind" options={catalogChoices(testCatalog(), 'taskTypes')} value={null} onChange={() => undefined} placeholder="Choose a type" />);
    expect(screen.getByRole('button', { name: /Kind/ })).toHaveTextContent('Choose a type');
    unmount();
  });
});

describe('Catalog helpers', () => {
  it('orders record codes by the catalog, keeps unknown codes at the end and labels them raw', () => {
    const catalog = testCatalog((l) => { l.taskStates = [...l.taskStates].reverse(); });
    expect(catalog.sorted('taskStates', ['todo', 'triage', 'done', 'backlog'])).toEqual(['done', 'todo', 'backlog', 'triage']);
    expect(catalog.label('taskStates', 'triage')).toBe('triage');
    expect(catalog.has('taskStates', 'triage')).toBe(false);
  });

  it('derives role eligibility and labels from role metadata, not role codes', () => {
    const catalog = testCatalog((l) => {
      l.roles = l.roles.map((r) => (r.code === 'junior' ? { ...r, canBeReviewer: true, label: 'Associate Developer' } : r));
    });
    expect(catalog.canBeReviewer('junior')).toBe(true);
    expect(catalog.roleLabel('junior')).toBe('Associate Developer');
    expect(catalog.canBeAssignee('bug_reporter')).toBe(false);
    expect(catalog.roleLabel('marketing_department_manager', 'marketing')).toBe('Manager');
    expect(catalog.roleLabel('marketing_department_manager')).toBe('Manager (Marketing)');
  });

  it('reads groups a server omits (0.21.1 optional groups) as empty instead of inventing them', () => {
    const catalog = testCatalog((l) => { delete (l as Partial<Lookups>).weekdays; delete (l as Partial<Lookups>).reportRanges; });
    expect(catalog.options('weekdays')).toEqual([]);
    expect(catalog.label('weekdays', '1')).toBe('1');
    expect(catalog.options('reportRanges')).toEqual([]);
  });
});
