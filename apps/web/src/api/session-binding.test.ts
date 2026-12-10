import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, csrf, eventsUrl, onUnauthorized } from './client';
import { reloadSessionInstanceForTests, sessionInstance, storedSessionKeysForTests } from './session-instance';

/* Contract 0.13.0, BE-AUTH-04: per-tab session binding in the typed client. */

const M1 = 'A'.repeat(43);
const M2 = 'B'.repeat(43);
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const err = (status: number, code: string) => json(status, { error: { code, message: code, details: [] }, requestId: 'r' });
const sent = (mock: ReturnType<typeof vi.fn<typeof fetch>>, i = 0) => new Headers(mock.mock.calls[i]?.[1]?.headers);

describe('session binding in the typed client (0.13.0)', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    csrf.set(null);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it('sends the tab marker on protected JSON, upload and download requests, never on public ones', async () => {
    sessionInstance.install(M1);
    fetchMock.mockImplementation(async () => json(200, { csrfToken: 'pre', items: [], id: 'x' }));
    await api.get('/projects', {});
    await api.post('/auth/logout', {});
    await api.upload('/tasks/{task}/attachments', { path: { task: 't' }, file: new File(['x'], 'a.txt') });
    fetchMock.mockImplementationOnce(async () => new Response('bytes', { status: 200, headers: { 'content-type': 'application/octet-stream' } }));
    await api.download('/jobs/{job}/result', { path: { job: 'j' } });
    for (const i of [0, 1, 2, 3]) expect(sent(fetchMock, i).get('X-Session-Instance')).toBe(M1);

    fetchMock.mockClear();
    await api.get('/auth/csrf', {});
    await api.post('/auth/login', { body: { email: 'a@b.c', password: 'pw' } });
    await api.post('/auth/redeem', { body: { token: 't', password: 'pw' } });
    for (const i of [0, 1, 2]) expect(sent(fetchMock, i).has('X-Session-Instance')).toBe(false);
  });

  it('sends no marker header when the tab has none (fresh tab, pre-0.13 API)', async () => {
    fetchMock.mockResolvedValue(json(200, { items: [] }));
    await api.get('/projects', {});
    expect(sent(fetchMock).has('X-Session-Instance')).toBe(false);
  });

  it('puts the marker in the native EventSource URL', () => {
    expect(eventsUrl()).toBe('/api/v1/events');
    sessionInstance.install(M1);
    expect(eventsUrl()).toBe(`/api/v1/events?sessionInstance=${M1}`);
  });

  it('scopes a pre-authentication CSRF token to its request; the session token stays in memory', async () => {
    csrf.set('session-token');
    fetchMock.mockResolvedValue(err(401, 'UNAUTHENTICATED'));
    await api.post('/auth/login', { body: { email: 'a@b.c', password: 'wrong' }, csrfToken: 'pre-token' }).catch(() => undefined);
    expect(sent(fetchMock).get('X-CSRF-Token')).toBe('pre-token');
    expect(csrf.get()).toBe('session-token');
  });

  it('a failed login (wrong password, MFA challenge) is a form error, not a session ending', async () => {
    const listener = vi.fn();
    const off = onUnauthorized(listener);
    fetchMock.mockResolvedValueOnce(err(401, 'UNAUTHENTICATED')).mockResolvedValueOnce(err(401, 'MFA_REQUIRED'));
    await api.post('/auth/login', { body: { email: 'a@b.c', password: 'x' } }).catch(() => undefined);
    await api.post('/auth/login', { body: { email: 'a@b.c', password: 'x' } }).catch(() => undefined);
    off();
    expect(listener).not.toHaveBeenCalled();
  });

  it('reports SESSION_REPLACED for the current marker', async () => {
    sessionInstance.install(M1);
    const listener = vi.fn();
    const off = onUnauthorized(listener);
    fetchMock.mockResolvedValue(err(401, 'SESSION_REPLACED'));
    await expect(api.get('/projects', {})).rejects.toMatchObject({ kind: 'unauthenticated', code: 'SESSION_REPLACED' });
    off();
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ code: 'SESSION_REPLACED' }));
  });

  it('drops a 401 answering an older marker after this tab signed in again', async () => {
    sessionInstance.install(M1);
    const listener = vi.fn();
    const off = onUnauthorized(listener);
    let answer: (r: Response) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise<Response>((resolve) => { answer = resolve; }));
    const inflight = api.get('/projects', {});
    sessionInstance.install(M2); // explicit login in this tab while the request was in flight
    answer(err(401, 'SESSION_REPLACED'));
    await expect(inflight).rejects.toMatchObject({ kind: 'aborted', code: 'SUPERSEDED' });
    off();
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('per-tab marker storage', () => {
  it('survives a refresh in sessionStorage, with the displaced state, until an explicit login', () => {
    sessionInstance.install(M1);
    sessionInstance.markDisplaced();
    reloadSessionInstanceForTests(); // the same tab after a refresh
    expect(sessionInstance.get()).toBe(M1);
    expect(sessionInstance.isDisplaced()).toBe(true);
    expect(sessionInstance.mayAdopt()).toBe(false);
    sessionInstance.install(M2);
    reloadSessionInstanceForTests();
    expect(sessionInstance.get()).toBe(M2);
    expect(sessionInstance.isDisplaced()).toBe(false);
  });

  it('lets only a tab without a marker adopt, and stores nothing but the marker and a flag', () => {
    expect(sessionInstance.mayAdopt()).toBe(true);
    sessionInstance.install(M1);
    expect(sessionInstance.mayAdopt()).toBe(false);
    sessionInstance.clear();
    expect(sessionInstance.mayAdopt()).toBe(true);
    sessionInstance.install(M1);
    sessionInstance.markDisplaced();
    expect(storedSessionKeysForTests()).toEqual(['pm.session-displaced.v1', 'pm.session-instance.v1']);
  });

  it('ignores a malformed marker', () => {
    sessionInstance.install('not a marker!');
    expect(sessionInstance.get()).toBeNull();
  });
});
