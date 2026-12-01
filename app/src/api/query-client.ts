import { QueryClient, type DefaultOptions } from '@tanstack/react-query';

import { isRetryableError } from './errors';
import { isOnline } from './online';

/** Failed queries are tried at most this many more times (network errors and 5xx only). */
export const MAX_QUERY_RETRIES = 2;

/**
 * How long an unused query stays in memory. At least the saved cache's maximum
 * age (30 days, see query-persistence.ts), so a restored query is never thrown
 * away before it can be saved again. `Infinity` rather than 30 days: timers
 * longer than about 24.8 days overflow and would fire at once.
 */
export const QUERY_GC_TIME = Infinity;

/**
 * Retry network errors and 5xx at most twice; never retry 4xx or unexpected
 * errors without a 5xx status, and never while the device is offline (a
 * change must not be sent later, when the user no longer expects it).
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  return failureCount < MAX_QUERY_RETRIES && isRetryableError(error) && isOnline();
}

/**
 * Builds the app's `QueryClient`. The root layout creates one and shares it
 * with the whole app; tests create a fresh one each so cached results never
 * leak between them.
 *
 * Mutations use `networkMode: 'always'`: TanStack Query would otherwise pause
 * a mutation started offline and send it when the connection comes back. Here
 * it runs at once and fails with a network error, and is never queued.
 */
export function createQueryClient(overrides: DefaultOptions['queries'] = {}): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: shouldRetryQuery,
        gcTime: QUERY_GC_TIME,
        // Refetching on focus and app foreground is decided in #36.
        refetchOnWindowFocus: false,
        ...overrides,
      },
      mutations: {
        networkMode: 'always',
        retry: false,
      },
    },
  });
}
