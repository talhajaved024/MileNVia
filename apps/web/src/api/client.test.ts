import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, csrf, onUnauthorized } from './client';
import { ApiError, describeError } from './errors';

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

describe('typed API client', () => {
  const fetchMock = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    csrf.set(null);
  });
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it('builds /api/v1 URLs with encoded path params and drops empty query values', async () => {
    fetchMock.mockResolvedValue(json(200, { items: [], hasMore: false, nextCursor: null }));
    await api.get('/projects/{project}/tasks', { path: { project: 'a/b' }, query: { limit: 50, cursor: undefined } });
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/projects/a%2Fb/tasks?limit=50');
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
    expect(new Headers(init?.headers).has('X-CSRF-Token')).toBe(false);
  });

  it('sends the in-memory CSRF token, JSON body and idempotency key on unsafe requests', async () => {
    csrf.set('tok-123');
    fetchMock.mockResolvedValue(json(200, { id: 'p', key: 'ABC', name: 'n', version: 1, archived: false, canManage: true }));
    await api.post('/projects', { body: { key: 'ABC', name: 'n' }, idempotencyKey: 'k-1' });
    const headers = new Headers(fetchMock.mock.calls[0]?.[1]?.headers);
    expect(headers.get('X-CSRF-Token')).toBe('tok-123');
    expect(headers.get('Idempotency-Key')).toBe('k-1');
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ key: 'ABC', name: 'n' }));
  });

  it.each([
    [400, 'validation'],
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'not_found'],
    [409, 'conflict'],
    [413, 'too_large'],
    [429, 'rate_limited'],
    [503, 'busy'],
    [500, 'server'],
  ] as const)('maps HTTP %i to %s using the error envelope', async (status, kind) => {
    fetchMock.mockResolvedValue(json(status, { error: { code: 'CODE_X', message: 'msg', details: ['d1'] }, requestId: 'req-1' }, { 'retry-after': '7' }));
    const error = await api.get('/auth/me', {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ kind, status, code: 'CODE_X', details: ['d1'], requestId: 'req-1', retryAfterSeconds: 7 });
  });

  it('notifies 401 listeners so the session can be recovered', async () => {
    const listener = vi.fn();
    const off = onUnauthorized(listener);
    fetchMock.mockResolvedValue(json(401, { error: { code: 'UNAUTHENTICATED', message: 'x', details: [] }, requestId: 'r' }));
    await api.get('/projects', {}).catch(() => undefined);
    off();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('treats a proxy 502 without JSON and fetch rejections as network errors', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Bad gateway', { status: 502 }));
    await expect(api.get('/auth/me', {})).rejects.toMatchObject({ kind: 'network' });
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(api.get('/auth/me', {})).rejects.toMatchObject({ kind: 'network' });
  });

  it('reports cancellation as aborted, not as a failure', async () => {
    const controller = new AbortController();
    controller.abort();
    fetchMock.mockRejectedValue(new DOMException('aborted', 'AbortError'));
    await expect(api.get('/auth/me', { signal: controller.signal })).rejects.toMatchObject({ kind: 'aborted' });
  });

  it('rejects non-JSON success bodies instead of guessing', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    await expect(api.get('/auth/me', {})).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('describes CSRF failures distinctly from permission failures', () => {
    const csrfError = new ApiError({ kind: 'forbidden', status: 403, code: 'BAD_CSRF', message: 'x' });
    const forbidden = new ApiError({ kind: 'forbidden', status: 403, code: 'FORBIDDEN', message: 'x' });
    expect(describeError(csrfError).title).toBe('Security check failed');
    expect(describeError(forbidden).title).toBe('Not permitted');
  });
});

describe('fieldErrors (contract 0.6.0 validation details)', () => {
  it('maps JSON-pointer details to per-field messages and readable copy', async () => {
    const { ApiError, fieldErrors, describeError } = await import('./errors');
    const error = ApiError.fromResponse(400, { error: { code: 'INVALID_REQUEST', message: 'invalid request', details: ['/key: pattern', '/name: minLength', '/columns/0/name: maxLength', 'body: unknown'] }, requestId: 'r' }, new Headers());
    expect(fieldErrors(error)).toEqual({
      key: 'This value has an invalid format.',
      name: 'This field is required or too short.',
      'columns.0.name': 'This value is too long.',
      '': 'This value was not accepted.',
    });
    expect(describeError(error).message).toContain('Key: this value has an invalid format.');
    expect(fieldErrors(new Error('x'))).toEqual({});
  });
});

describe('describeError catalog (api-handoff 0.6.0)', () => {
  const make = (status: number, code: string, details: string[] = []) =>
    ApiError.fromResponse(status, { error: { code, message: code, details }, requestId: 'r' }, new Headers());
  it('uses code-specific copy for workflow and account conflicts', () => {
    expect(describeError(make(409, 'TIMER_ACTIVE')).title).toBe('Timer already running');
    expect(describeError(make(409, 'REVIEW_REQUIRED')).title).toBe('Review required');
    expect(describeError(make(409, 'DEPENDENCY_CYCLE')).title).toBe('Circular dependency');
    expect(describeError(make(401, 'MFA_REQUIRED')).title).toBe('Verification code required');
  });
  it('keeps field details for INVALID_REQUEST and falls back to class copy for unknown codes', () => {
    expect(describeError(make(400, 'INVALID_REQUEST', ['/name: minLength'])).message).toMatch(/^Name:/);
    expect(describeError(make(409, 'SOMETHING_NEW')).title).toBe('Conflict');
  });
});
