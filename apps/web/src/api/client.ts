/*
 * Typed request adapter over the generated OpenAPI `paths` (spec §00: "Claude consumes the shared types
 * through a typed request adapter owned in apps/web").
 *
 * - Same-origin `/api/v1`, cookies sent by the browser (HttpOnly; never read here).
 * - CSRF: unsafe methods send `X-CSRF-Token` from the in-memory token (docs/backend/api-handoff.md).
 * - Every call accepts an AbortSignal so TanStack Query can cancel obsolete requests.
 * - Failures are normalized into ApiError; nothing is retried automatically here.
 * - Session binding (0.13.0): protected requests carry this tab's `X-Session-Instance` marker. A 401 is reported to
 *   the session listeners only for protected requests sent with the tab's current marker. Login failures are
 *   ordinary form errors, and an answer to an older marker (this tab has signed in again since) is dropped.
 */
import type { paths } from './contract';
import { ApiError } from './errors';
import { sessionInstance } from './session-instance';

export const API_BASE = '/api/v1';

/** Operations without session security: never bound to the tab's marker, never a session-ending 401. */
const PUBLIC_PATHS: ReadonlySet<string> = new Set(['/auth/csrf', '/auth/login', '/auth/redeem', '/health/live', '/health/ready']);

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
type Op<P extends keyof paths, M extends Method> = NonNullable<paths[P][M]>;
export type PathsWith<M extends Method> = {
  [P in keyof paths]: [NonNullable<paths[P][M]>] extends [never] ? never : P;
}[keyof paths];

type PathParams<O> = O extends { parameters: { path: infer X } } ? X : never;
type QueryParams<O> = O extends { parameters: { query?: infer Q } } ? Q : never;
type JsonBody<O> = O extends { requestBody: { content: { 'application/json': infer B } } } ? B : never;
type Json<X> = X extends { content: { 'application/json': infer R } } ? R : never;
/** JSON body of the operation's success response: 200, 201, or 202 (asynchronous jobs). */
type Success<O> = O extends { responses: infer Rs }
  ? Rs extends { 200: infer R } ? Json<R> : Rs extends { 201: infer R } ? Json<R> : Rs extends { 202: infer R } ? Json<R> : never
  : never;
type AcceptsIdempotency<O> = O extends { parameters: { header?: { 'Idempotency-Key'?: unknown } } } ? true : false;

export type RequestOptions<O> = ([PathParams<O>] extends [never] ? { path?: never } : { path: PathParams<O> }) &
  ([QueryParams<O>] extends [never] | [undefined] ? { query?: never } : { query?: QueryParams<O> }) &
  ([JsonBody<O>] extends [never] ? { body?: never } : { body: JsonBody<O> }) &
  (AcceptsIdempotency<O> extends true ? { idempotencyKey?: string } : { idempotencyKey?: never }) & {
    signal?: AbortSignal;
    /** Pre-authentication CSRF token for this one request (login, redeem); the in-memory session token is kept. */
    csrfToken?: string;
  };

export type ResponseOf<P extends keyof paths, M extends Method> = Success<Op<P, M>>;
export type BodyOf<P extends keyof paths, M extends Method> = JsonBody<Op<P, M>>;

// ---- CSRF token (memory only; never persisted) ---------------------------------------------------
let csrfToken: string | null = null;
export const csrf = {
  get: () => csrfToken,
  set: (value: string | null) => {
    csrfToken = value;
  },
};

type UnauthorizedListener = (error: ApiError) => void;
const unauthorizedListeners = new Set<UnauthorizedListener>();
/** Subscribe to session-ending 401s (expiry, revocation, `SESSION_REPLACED`) to route the user to sign-in. */
export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
}
/** Report a session-ending 401 that did not come from `fetch` (the SSE `session.replaced` event). */
export function reportUnauthorized(error: ApiError) {
  unauthorizedListeners.forEach((listener) => listener(error));
}

/** Marker headers for a request; returns the marker used, so the answer can be matched to it. */
function bindSession(headers: Headers, url: string): { bound: boolean; marker: string | null } {
  const path = url.slice(API_BASE.length).split('?')[0] ?? '';
  if (PUBLIC_PATHS.has(path)) return { bound: false, marker: null };
  const marker = sessionInstance.get();
  if (marker) headers.set('X-Session-Instance', marker);
  return { bound: true, marker };
}

/** Raise a failed response, telling the session listeners only when it ends this tab's current session. */
function fail(error: ApiError, session: { bound: boolean; marker: string | null }): never {
  if (error.kind === 'unauthenticated' && session.bound) {
    if (session.marker !== sessionInstance.get()) {
      // This tab signed in again while the request was in flight: the answer belongs to the old session.
      throw new ApiError({ kind: 'aborted', status: 0, code: 'SUPERSEDED', message: 'Superseded by a newer sign-in' });
    }
    unauthorizedListeners.forEach((listener) => listener(error));
  }
  throw error;
}

/** `GET /events` URL. Native EventSource cannot send headers, so the marker goes in the query (contract 0.13.0). */
export function eventsUrl(marker = sessionInstance.get()): string {
  return marker ? `${API_BASE}/events?sessionInstance=${encodeURIComponent(marker)}` : `${API_BASE}/events`;
}

function buildUrl(template: string, path?: Record<string, unknown>, query?: Record<string, unknown>): string {
  const resolved = template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = path?.[name];
    if (value === undefined || value === null || value === '') throw new Error(`Missing path parameter "${name}"`);
    return encodeURIComponent(String(value));
  });
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') search.append(key, String(value));
  }
  const qs = search.toString();
  return `${API_BASE}${resolved}${qs ? `?${qs}` : ''}`;
}

async function request<P extends keyof paths, M extends Method>(
  method: M,
  template: P,
  options: RequestOptions<Op<P, M>>,
): Promise<ResponseOf<P, M>> {
  const opts = options as { path?: Record<string, unknown>; query?: Record<string, unknown>; body?: unknown; idempotencyKey?: string; signal?: AbortSignal; csrfToken?: string };
  const headers = new Headers({ Accept: 'application/json' });
  const unsafe = method !== 'get';
  if (unsafe) {
    const token = opts.csrfToken ?? csrf.get();
    if (token) headers.set('X-CSRF-Token', token);
  }
  if (opts.body !== undefined) headers.set('Content-Type', 'application/json');
  if (opts.idempotencyKey) headers.set('Idempotency-Key', opts.idempotencyKey);
  const url = buildUrl(template as string, opts.path, opts.query);
  const session = bindSession(headers, url);

  let response: Response;
  try {
    response = await fetch(url, {
      method: method.toUpperCase(),
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      credentials: 'same-origin',
      signal: opts.signal,
    });
  } catch (cause) {
    if (opts.signal?.aborted) throw new ApiError({ kind: 'aborted', status: 0, code: 'ABORTED', message: 'Request cancelled' });
    throw new ApiError({ kind: 'network', status: 0, code: 'NETWORK', message: cause instanceof Error ? cause.message : 'Network error' });
  }

  const isJson = response.headers.get('content-type')?.includes('application/json') ?? false;
  let payload: unknown = undefined;
  if (isJson) {
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }
  }

  if (!response.ok) {
    // Vite's proxy answers 502/504 with an empty/HTML body when the API is down.
    const error =
      !isJson && (response.status === 502 || response.status === 504)
        ? new ApiError({ kind: 'network', status: response.status, code: 'UPSTREAM_UNAVAILABLE', message: 'API unavailable' })
        : ApiError.fromResponse(response.status, payload, response.headers);
    fail(error, session);
  }
  if (!isJson || payload === undefined) {
    throw new ApiError({ kind: 'invalid_response', status: response.status, code: 'INVALID_RESPONSE', message: 'Expected a JSON response' });
  }
  return payload as ResponseOf<P, M>;
}

/** Shared transport for the non-JSON operations (multipart upload, byte downloads). */
async function send(method: 'GET' | 'POST', url: string, init: { body?: BodyInit; signal?: AbortSignal; accept?: string; idempotencyKey?: string }): Promise<Response> {
  const headers = new Headers({ Accept: init.accept ?? 'application/json' });
  if (method !== 'GET') {
    const token = csrf.get();
    if (token) headers.set('X-CSRF-Token', token);
  }
  if (init.idempotencyKey) headers.set('Idempotency-Key', init.idempotencyKey);
  const session = bindSession(headers, url);
  let response: Response;
  try {
    response = await fetch(url, { method, headers, body: init.body, credentials: 'same-origin', signal: init.signal });
  } catch (cause) {
    if (init.signal?.aborted) throw new ApiError({ kind: 'aborted', status: 0, code: 'ABORTED', message: 'Request cancelled' });
    throw new ApiError({ kind: 'network', status: 0, code: 'NETWORK', message: cause instanceof Error ? cause.message : 'Network error' });
  }
  if (!response.ok) {
    const isJson = response.headers.get('content-type')?.includes('application/json') ?? false;
    const payload: unknown = isJson ? await response.json().catch(() => undefined) : undefined;
    const error =
      !isJson && (response.status === 502 || response.status === 504)
        ? new ApiError({ kind: 'network', status: response.status, code: 'UPSTREAM_UNAVAILABLE', message: 'API unavailable' })
        : ApiError.fromResponse(response.status, payload, response.headers);
    fail(error, session);
  }
  return response;
}

type UploadPath = '/tasks/{task}/attachments';
/** multipart/form-data operations with text parts as well as an optional file (contract 0.20.0 `reportBug`). */
type FormPath = '/bugs/projects/{project}/reports';
type FormParts<O> = O extends { requestBody: { content: { 'multipart/form-data': infer F } } } ? F : never;
type DownloadPath = '/tasks/{task}/attachments/{attachment}' | '/jobs/{job}/result';

export const api = {
  get: <P extends PathsWith<'get'>>(path: P, options: RequestOptions<Op<P, 'get'>>) => request('get', path, options),
  post: <P extends PathsWith<'post'>>(path: P, options: RequestOptions<Op<P, 'post'>>) => request('post', path, options),
  patch: <P extends PathsWith<'patch'>>(path: P, options: RequestOptions<Op<P, 'patch'>>) => request('patch', path, options),
  delete: <P extends PathsWith<'delete'>>(path: P, options: RequestOptions<Op<P, 'delete'>>) => request('delete', path, options),
  /** multipart/form-data upload (contract: one field named `file`). */
  upload: async <P extends UploadPath>(path: P, options: { path: PathParams<Op<P, 'post'>>; file: File; signal?: AbortSignal }): Promise<ResponseOf<P, 'post'>> => {
    const form = new FormData();
    form.append('file', options.file, options.file.name);
    const response = await send('POST', buildUrl(path, options.path as Record<string, unknown>), { body: form, signal: options.signal });
    return (await response.json()) as ResponseOf<P, 'post'>;
  },
  /**
   * multipart/form-data submission with typed text parts and at most one file (contract 0.20.0 `reportBug`). The
   * browser sets the multipart boundary (no Content-Type here); CSRF, the tab's session marker and the
   * Idempotency-Key travel as headers like every other write. Never retried here.
   */
  submitForm: async <P extends FormPath>(
    path: P,
    options: { path: PathParams<Op<P, 'post'>>; fields: Omit<FormParts<Op<P, 'post'>>, 'file'>; file?: File | null; idempotencyKey: string; signal?: AbortSignal },
  ): Promise<ResponseOf<P, 'post'>> => {
    const form = new FormData();
    for (const [name, value] of Object.entries(options.fields as Record<string, string>)) form.append(name, value);
    if (options.file) form.append('file', options.file, options.file.name);
    const response = await send('POST', buildUrl(path, options.path as Record<string, unknown>), { body: form, signal: options.signal, idempotencyKey: options.idempotencyKey });
    const payload: unknown = await response.json().catch(() => undefined);
    if (payload === undefined) throw new ApiError({ kind: 'invalid_response', status: response.status, code: 'INVALID_RESPONSE', message: 'Expected a JSON response' });
    return payload as ResponseOf<P, 'post'>;
  },
  /** Byte download (attachments, CSV job results); parsed as a Blob, never interpreted as HTML. */
  download: async <P extends DownloadPath>(path: P, options: { path: PathParams<Op<P, 'get'>>; signal?: AbortSignal }): Promise<Blob> => {
    const response = await send('GET', buildUrl(path, options.path as Record<string, unknown>), { signal: options.signal, accept: '*/*' });
    return response.blob();
  },
};

/** Saves a Blob through a temporary object URL (no navigation to API URLs, no inline rendering). */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}
