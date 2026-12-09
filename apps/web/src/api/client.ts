/*
 * Typed request adapter over the generated OpenAPI `paths` (spec §00: "Claude consumes the shared types
 * through a typed request adapter owned in apps/web").
 *
 * - Same-origin `/api/v1`, cookies sent by the browser (HttpOnly; never read here).
 * - CSRF: unsafe methods send `X-CSRF-Token` from the in-memory token (docs/backend/api-handoff.md).
 * - Every call accepts an AbortSignal so TanStack Query can cancel obsolete requests.
 * - Failures are normalized into ApiError; nothing is retried automatically here.
 */
import type { paths } from './contract';
import { ApiError } from './errors';

export const API_BASE = '/api/v1';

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
/** Subscribe to 401s from any request (used to route the user to session recovery). */
export function onUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => unauthorizedListeners.delete(listener);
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
  const opts = options as { path?: Record<string, unknown>; query?: Record<string, unknown>; body?: unknown; idempotencyKey?: string; signal?: AbortSignal };
  const headers = new Headers({ Accept: 'application/json' });
  const unsafe = method !== 'get';
  if (unsafe) {
    const token = csrf.get();
    if (token) headers.set('X-CSRF-Token', token);
  }
  if (opts.body !== undefined) headers.set('Content-Type', 'application/json');
  if (opts.idempotencyKey) headers.set('Idempotency-Key', opts.idempotencyKey);

  let response: Response;
  try {
    response = await fetch(buildUrl(template as string, opts.path, opts.query), {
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
    if (error.kind === 'unauthenticated') unauthorizedListeners.forEach((listener) => listener(error));
    throw error;
  }
  if (!isJson || payload === undefined) {
    throw new ApiError({ kind: 'invalid_response', status: response.status, code: 'INVALID_RESPONSE', message: 'Expected a JSON response' });
  }
  return payload as ResponseOf<P, M>;
}

/** Shared transport for the non-JSON operations (multipart upload, byte downloads). */
async function send(method: 'GET' | 'POST', url: string, init: { body?: BodyInit; signal?: AbortSignal; accept?: string }): Promise<Response> {
  const headers = new Headers({ Accept: init.accept ?? 'application/json' });
  if (method !== 'GET') {
    const token = csrf.get();
    if (token) headers.set('X-CSRF-Token', token);
  }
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
    if (error.kind === 'unauthenticated') unauthorizedListeners.forEach((listener) => listener(error));
    throw error;
  }
  return response;
}

type UploadPath = '/tasks/{task}/attachments';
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
