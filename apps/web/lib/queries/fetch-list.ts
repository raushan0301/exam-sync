import { apiFetch } from '../api-client';
import type { PaginatedResult } from './types';

/** The server clamps every list request to this many rows per page (`MAX_PAGE_LIMIT` in the API). */
const SERVER_MAX_PAGE_SIZE = 200;
/** Safety stop so a bug or runaway dataset can't loop forever: 100 pages = 20,000 rows. */
const MAX_PAGES = 100;

/** Thrown when a "load everything" list is longer than the safety stop: showing part of it as if it were all would mislead. */
export class ListTooLargeError extends Error {
  constructor(readonly path: string) {
    super(`This list has more than ${(SERVER_MAX_PAGE_SIZE * MAX_PAGES).toLocaleString('en-IN')} rows — too many to load at once. Narrow it with a filter.`);
    this.name = 'ListTooLargeError';
  }
}

/**
 * Follows `next_cursor` until the list is exhausted and returns everything as
 * one page (`next_cursor: null`), so pick-lists show EVERY row instead of
 * silently stopping at the server's 200-row page cap. Past the safety stop it
 * throws `ListTooLargeError`: no caller checks a leftover cursor, so a partial
 * list would pass for the whole one (counts, "already enrolled" checks).
 */
export async function fetchAllPages<T>(
  path: string,
  query: Record<string, string | undefined> = {},
): Promise<PaginatedResult<T>> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await apiFetch<PaginatedResult<T>>(path, {
      query: { ...query, limit: String(SERVER_MAX_PAGE_SIZE), cursor },
    });
    items.push(...result.items);
    if (!result.next_cursor) return { items, next_cursor: null };
    cursor = result.next_cursor;
  }
  throw new ListTooLargeError(path);
}

/**
 * One page by default; every page when the query carries `all: 'true'` (set by
 * a hook's `all: true` option). `all` is a client-side switch — never sent to the API.
 */
export function fetchList<T>(
  path: string,
  query: Record<string, string | undefined>,
): Promise<PaginatedResult<T>> {
  const { all, ...rest } = query;
  return all === 'true' ? fetchAllPages<T>(path, rest) : apiFetch<PaginatedResult<T>>(path, { query: rest });
}
