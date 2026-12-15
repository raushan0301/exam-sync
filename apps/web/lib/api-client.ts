/**
 * Typed fetch wrapper — Milestone 2's real data layer, replacing the M1
 * placeholder. Adds: automatic bearer-token injection, single-flight
 * 401-triggered token refresh with one retry, and typed responses.
 *
 * Refresh-storm prevention: `refreshPromise` is a MODULE-LEVEL singleton.
 * Every concurrent request that hits a 401 calls `getRefreshPromise()`,
 * which returns the SAME in-flight promise if one is already running
 * instead of firing a new POST /auth/refresh. Once it settles (success or
 * failure) the slot is cleared so a later 401 can start a fresh refresh.
 * Across tabs, `withRefreshLock` does the same job.
 */

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3000';

import { getAccessToken, getRefreshToken, setTokens, clearTokens } from './token-storage';

export interface ApiErrorBody {
  message?: string;
  error?: { message?: string };
  details?: unknown;
  [key: string]: unknown;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: ApiErrorBody | null,
  ) {
    super(body?.message ?? body?.error?.message ?? `Request failed with status ${status}`);
    this.name = 'ApiError';
  }

  /** Structured validation/conflict details the backend attached, if any. */
  get details(): unknown {
    return this.body?.details;
  }
}

export class NetworkError extends Error {
  constructor(cause?: unknown) {
    super('Network request failed');
    this.name = 'NetworkError';
    this.cause = cause;
  }
}

interface TokenPair {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

// Paths that must never trigger the 401-refresh-retry dance (avoids loops).
const AUTH_EXEMPT_PATHS = ['/auth/login', '/auth/refresh', '/auth/logout'];

let refreshPromise: Promise<RefreshOutcome> | null = null;

/**
 * - `ok`: new tokens stored.
 * - `expired`: the server rejected the refresh token (expired, revoked, missing), so the user must sign in again.
 * - `unavailable`: the server didn't answer it (rate limited, down, offline). The session may well still be valid, so
 *   the user is NOT signed out: the request fails with a "try again" error and the next one refreshes again.
 */
type RefreshOutcome = 'ok' | 'expired' | 'unavailable';

/** Give up on a refresh after this long, so a hung request can't keep other tabs waiting for the lock. */
const REFRESH_TIMEOUT_MS = 20_000;

/**
 * One refresh at a time across ALL tabs: tabs share the same stored tokens, and a refresh token works only once, so two
 * tabs refreshing together would look like a stolen token to the server. Browsers without Web Locks just run it.
 */
async function withRefreshLock(run: () => Promise<RefreshOutcome>): Promise<RefreshOutcome> {
  if (typeof navigator === 'undefined' || !navigator.locks) return run();
  return await navigator.locks.request('exam-sync-token-refresh', run);
}

/**
 * Returns this tab's single in-flight refresh promise, starting one if needed. `failedToken` is the access token the
 * server just rejected: if storage already holds a different one, another tab has refreshed and there is nothing to do.
 */
function getRefreshPromise(failedToken: string | null): Promise<RefreshOutcome> {
  if (refreshPromise) return refreshPromise;

  refreshPromise = withRefreshLock(async (): Promise<RefreshOutcome> => {
    const current = getAccessToken();
    if (current && current !== failedToken) return 'ok';
    const refreshToken = getRefreshToken();
    if (!refreshToken) return 'expired';

    try {
      const res = await fetch(new URL('/auth/refresh', API_BASE_URL).toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
        signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
      });
      if (res.status === 429 || res.status >= 500) return 'unavailable';
      if (!res.ok) {
        // Another tab may have stored a newer pair while this was in flight (browsers without Web Locks).
        const latest = getRefreshToken();
        return latest && latest !== refreshToken ? 'ok' : 'expired';
      }
      const data = (await res.json()) as TokenPair;
      // Refresh tokens rotate server-side — always persist the NEW pair.
      setTokens(data.access_token, data.refresh_token);
      return 'ok';
    } catch {
      return 'unavailable';
    }
  }).finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

function redirectToLogin(): void {
  clearTokens();
  if (typeof window !== 'undefined') {
    const redirect = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.href = `/login?redirect=${redirect}`;
  }
}

export interface ApiFetchOptions {
  method?: string;
  body?: unknown;
  query?: Record<string, string | undefined>;
  signal?: AbortSignal;
  /** Extra request headers — e.g. `If-Match` for optimistic-concurrency writes (BR-051). */
  headers?: Record<string, string>;
  /** Internal: set on the retry attempt to prevent infinite retry loops. */
  _isRetry?: boolean;
}

export async function apiFetch<T = unknown>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const url = new URL(path, API_BASE_URL);
  if (options.query) {
    for (const [key, value] of Object.entries(options.query)) {
      if (value !== undefined && value !== '') url.searchParams.set(key, value);
    }
  }

  const isExempt = AUTH_EXEMPT_PATHS.some((p) => path.startsWith(p));
  const token = getAccessToken();

  let res: Response;
  try {
    res = await fetch(url.toString(), {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(token && !isExempt ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (err) {
    // fetch throws before a response is received — distinct from a 5xx.
    throw new NetworkError(err);
  }

  const isNoContent = res.status === 204;
  const data = isNoContent ? null : await res.json().catch(() => null);

  if (!res.ok) {
    if (res.status === 401 && !isExempt && !options._isRetry) {
      const outcome = await getRefreshPromise(token);
      if (outcome === 'ok') {
        return apiFetch<T>(path, { ...options, _isRetry: true });
      }
      if (outcome === 'unavailable') {
        // Keep the user signed in; this request reads as "busy, try again".
        throw new ApiError(429, data);
      }
      redirectToLogin();
      throw new ApiError(401, data);
    }
    throw new ApiError(res.status, data);
  }

  return data as T;
}
