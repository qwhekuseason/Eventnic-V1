/**
 * Client for the Eventnic API on Postgres (our own auth, cookie sessions).
 *
 * Requests go to the same origin: Vercel rewrites /api to
 * Render in production and Vite proxies /api to the local backend in development, so the
 * HttpOnly session cookie is first-party and never readable from JavaScript.
 */

/** Same origin by default; VITE_API_ORIGIN only for setups without the rewrite/proxy. */
export const apiOrigin = (import.meta.env.VITE_API_ORIGIN as string | undefined)?.replace(/\/$/, '') ?? '';

export interface FieldIssue {
  path: string;
  message: string;
}

/** Error from the API. `status` 0 means the request never got an answer. */
export class ApiError extends Error {
  status: number;
  code: string;
  issues: FieldIssue[];
  data: Record<string, unknown>;

  constructor(status: number, code: string, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.issues = Array.isArray(data.issues) ? (data.issues as FieldIssue[]) : [];
    this.data = data;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
  /** Defaults to 20 s; image-carrying event saves get longer. */
  timeoutMs?: number;
}

const OFFLINE = 'We could not reach Eventnic. Check your connection and try again.';

export async function api<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, query, signal, timeoutMs = 20_000 } = opts;
  let url = `${apiOrigin}${path}`;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    const s = qs.toString();
    if (s) url += `${url.includes('?') ? '&' : '?'}${s}`;
  }

  const timeout = AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'include',
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError(0, timeout.aborted ? 'timeout' : 'offline', OFFLINE);
  }

  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const message = typeof data.error === 'string' ? data.error
      : res.status >= 500 ? 'Something went wrong on our side. Please try again.'
      : 'That did not work. Please try again.';
    throw new ApiError(res.status, typeof data.code === 'string' ? data.code : `http_${res.status}`, message, data);
  }
  return data as T;
}

/** A readable message for any error, for toasts. */
export const errorMessage = (err: unknown, fallback = 'Something went wrong. Please try again.') =>
  err instanceof ApiError ? err.message : err instanceof Error && err.message ? err.message : fallback;

/** The first validation message for a field, if the API sent one. */
export const fieldError = (err: unknown, field: string) =>
  err instanceof ApiError ? err.issues.find((i) => i.path === field || i.path.startsWith(`${field}.`))?.message : undefined;
