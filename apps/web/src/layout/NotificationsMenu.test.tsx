import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { csrf } from '@/api/client';
import type { Notification } from '@/api/contract';
import { createQueryClient } from '@/app/query-client';
import { TooltipProvider } from '@/design-system/tooltip';
import { expectNoAxeViolations } from '@/test/axe';
import { actorLabel, NotificationsMenu } from './NotificationsMenu';

const TASK_ID = '11111111-1111-4111-8111-111111111111';
const MOVE: Notification = { id: '22222222-2222-4222-8222-222222222222', taskId: TASK_ID, type: 'move', actorName: 'Sam Rivera', createdAt: Date.now() - 60_000, read: false };
const COMMENT: Notification = { id: '33333333-3333-4333-8333-333333333333', taskId: TASK_ID, type: 'comment', actorName: 'Ana <b>Lee</b>', createdAt: Date.now() - 120_000, read: true };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function stubApi(items: Notification[]) {
  const writes: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost');
      if ((init.method ?? 'GET') !== 'GET') {
        writes.push(`${init.method} ${url.pathname}`);
        return json(200, { ok: true });
      }
      if (url.pathname.endsWith('/notifications')) return json(200, { items, hasMore: false, nextCursor: null });
      if (url.pathname.endsWith(`/tasks/${TASK_ID}`)) return json(200, { id: TASK_ID, projectKey: 'APP', number: 7, title: 'Ship the board' });
      return json(404, { error: { code: 'NOT_FOUND', message: 'not found', details: [] }, requestId: 'r' });
    }),
  );
  return writes;
}

function renderMenu() {
  csrf.set('tok');
  render(
    <QueryClientProvider client={createQueryClient()}>
      <TooltipProvider>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<NotificationsMenu />} />
          <Route path="/tasks/:id" element={<p>Task page</p>} />
        </Routes>
      </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  csrf.set(null);
});

describe('NotificationsMenu (contract 0.8.1 actorName)', () => {
  it('prefixes each event with the actor name, followed by the task detail', async () => {
    stubApi([MOVE, COMMENT]);
    renderMenu();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const dialog = await screen.findByRole('dialog');
    // Name first, then the event, the unread marker and the task detail (jsdom drops the space before "(unread)").
    const move = await within(dialog).findByRole('button', { name: /^Sam Rivera moved the task\s*\(unread\)\s*APP-7 Ship the board/ });
    expect(move).toBeInTheDocument();
    // Rendered as text, never as markup.
    expect(within(dialog).getByRole('button', { name: /^Ana <b>Lee<\/b> commented/ })).toBeInTheDocument();
    expect(dialog.querySelector('b')).toBeNull();
    await expectNoAxeViolations(dialog);
  });

  it('opening an item marks it read and navigates to the task', async () => {
    const writes = stubApi([MOVE]);
    renderMenu();
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Sam Rivera moved the task/ }));
    expect(await screen.findByText('Task page')).toBeInTheDocument();
    await waitFor(() => expect(writes).toEqual([`POST /api/v1/notifications/${MOVE.id}/read`]));
  });

  it('falls back to "Someone" for a blank, null or missing name', () => {
    expect(actorLabel({ actorName: '  ' })).toBe('Someone');
    expect(actorLabel({ actorName: null })).toBe('Someone');
    expect(actorLabel({})).toBe('Someone');
    expect(actorLabel({ actorName: ' Sam Rivera ' })).toBe('Sam Rivera');
  });

  it('does not crash when an API older than 0.8.1 omits actorName (regression: whole-app error screen)', async () => {
    const legacy: Partial<Notification> = { ...MOVE };
    delete legacy.actorName;
    stubApi([legacy as Notification]);
    renderMenu();
    // The list is built on every render, so a throw would surface before the menu is even opened.
    fireEvent.click(await screen.findByRole('button', { name: 'Notifications, 1 unread' }));
    const dialog = await screen.findByRole('dialog', { name: 'Notifications' });
    expect(await within(dialog).findByRole('button', { name: /^Someone moved the task/ })).toBeInTheDocument();
  });
});
