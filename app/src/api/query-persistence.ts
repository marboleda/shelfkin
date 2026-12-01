// The saved query cache: what the app shows offline (#35).
//
// The cache is saved to device storage (AsyncStorage on iOS and Android, the
// same package uses `localStorage` on web) under a key per Firebase user, and
// restored only once Firebase reports that user (see query-provider.tsx).
// Only the queries a read-only offline app needs are saved, and only their
// data, never an error. A cache saved by another app version (the "buster"),
// or that cannot be read, is thrown away, and so is a cache whose newest data
// was fetched from the server more than 30 days ago (saving again offline does
// not make it newer).
// Storage that fails never stops the app: it works as before, without a saved cache.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { dehydrate, hydrate, type Query, type QueryClient } from '@tanstack/react-query';
import type { PersistedClient, Persister } from '@tanstack/react-query-persist-client';
import Constants from 'expo-constants';

/** Bump when the shape of saved data changes, so older saved caches are thrown away. */
export const CACHE_SCHEMA_VERSION = 1;

/** Data fetched from the server longer ago than this is thrown away, not restored. */
export const CACHE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** At most one save per this many ms. */
export const CACHE_SAVE_THROTTLE_MS = 1000;

const KEY_PREFIX = 'shelfkin.queryCache.';

/** The app version plus the schema version: a cache saved under another one is thrown away. */
export function cacheBuster(appVersion: string | undefined = Constants.expoConfig?.version): string {
  return `${appVersion ?? 'unknown'}:${CACHE_SCHEMA_VERSION}`;
}

/** The storage key of one user's saved cache. */
export function cacheStorageKey(uid: string): string {
  return `${KEY_PREFIX}${uid}`;
}

/**
 * Whether a query key is one of the saved ones: the current user (`/me`), the
 * household list, each household's pantry and members, locations, categories,
 * and catalog item details (Item settings). Not catalog search results,
 * invites or the server health check.
 */
export function isSavedQueryKey(queryKey: readonly unknown[]): boolean {
  const [group, id, part] = queryKey;
  switch (group) {
    case 'me':
    case 'locations':
    case 'categories':
      return queryKey.length === 1;
    case 'households':
      if (id === 'list') return queryKey.length === 2;
      if (typeof id !== 'string') return false;
      if (queryKey.length === 3) return part === 'entries' || part === 'members';
      return queryKey.length === 4 && part === 'catalog-items';
    default:
      return false;
  }
}

function shouldSaveQuery(query: Query): boolean {
  return query.state.data !== undefined && isSavedQueryKey(query.queryKey);
}

/** The saved part of the cache: the allowed queries' data as of their last successful fetch. */
export function savedClientState(queryClient: QueryClient): PersistedClient['clientState'] {
  const state = dehydrate(queryClient, {
    shouldDehydrateQuery: shouldSaveQuery,
    shouldDehydrateMutation: () => false,
  });
  return {
    ...state,
    // A failed refresh keeps the last good data, which is what is saved; the error is not.
    queries: state.queries.map((query) => ({
      ...query,
      state: {
        ...query.state,
        status: 'success' as const,
        error: null,
        errorUpdatedAt: 0,
        errorUpdateCount: 0,
        fetchFailureCount: 0,
        fetchFailureReason: null,
        fetchStatus: 'idle' as const,
      },
    })),
  };
}

/**
 * Storage that never throws: a failed read is "nothing saved", a failed write
 * is skipped, and each logs a warning. Once `stop()` is called it writes
 * nothing more, so a throttled save that is still waiting cannot bring a
 * deleted cache back after sign-out.
 */
function safeStorage() {
  let stopped = false;
  return {
    stop() {
      stopped = true;
    },
    storage: {
      async getItem(key: string): Promise<string | null> {
        try {
          return await AsyncStorage.getItem(key);
        } catch (error) {
          console.warn('Could not read the saved pantry', error);
          return null;
        }
      },
      async setItem(key: string, value: string): Promise<void> {
        if (stopped) return;
        try {
          await AsyncStorage.setItem(key, value);
        } catch (error) {
          console.warn('Could not save the pantry for offline use', error);
        }
      },
      async removeItem(key: string): Promise<void> {
        try {
          await AsyncStorage.removeItem(key);
        } catch (error) {
          console.warn('Could not delete the saved pantry', error);
        }
      },
    },
  };
}

/** Reads a saved cache; corrupt JSON counts as nothing saved (and is then deleted). */
function deserialize(value: string): PersistedClient {
  try {
    return JSON.parse(value) as PersistedClient;
  } catch (error) {
    console.warn('The saved pantry could not be read and was discarded', error);
    // No timestamp: `restore` deletes it.
    return { buster: '', timestamp: 0, clientState: { queries: [], mutations: [] } };
  }
}

/**
 * When the saved data was last fetched from the server: the newest
 * `dataUpdatedAt` of the saved queries, or null when there is none. The time
 * the cache was written is not used, since every save (even offline) renews it.
 */
export function lastFetchedAt(clientState: PersistedClient['clientState']): number | null {
  let newest: number | null = null;
  for (const query of clientState.queries ?? []) {
    const fetchedAt = query.state?.dataUpdatedAt;
    if (typeof fetchedAt === 'number' && fetchedAt > 0 && (newest === null || fetchedAt > newest)) newest = fetchedAt;
  }
  return newest;
}

/**
 * The saved queries to restore, or null when the whole cache is too old:
 * nothing in it was fetched from the server within `maxAge` of `now`. The
 * cache expires as a whole, so a query that is fetched only once (locations,
 * categories) is kept as long as the rest of the cache is fresh.
 */
export function restorableState(
  clientState: PersistedClient['clientState'],
  now = Date.now(),
  maxAge = CACHE_MAX_AGE_MS,
): PersistedClient['clientState'] | null {
  const newest = lastFetchedAt(clientState);
  if (newest === null || now - newest > maxAge) return null;
  return { ...clientState, mutations: [] };
}

export type CacheSession = {
  uid: string;
  /**
   * Restores the user's saved cache into the client (or discards it when
   * busted, unreadable or older than 30 days). `stillWanted` is asked once the
   * saved cache has been read: when it says no (the user signed out, or
   * another user signed in, while storage was being read), nothing is restored.
   */
  restore: (stillWanted: () => boolean) => Promise<void>;
  /** Saves the client's cache on every change until stopped. Returns a function that stops. */
  startSaving: () => () => void;
  /** Stops saving for good: no write from this session lands any more, even one already waiting. */
  stop: () => void;
};

/** The saved cache of one signed-in user for `queryClient`. */
export function createCacheSession(queryClient: QueryClient, uid: string): CacheSession {
  const { storage, stop } = safeStorage();
  const persister: Persister = createAsyncStoragePersister({
    storage,
    key: cacheStorageKey(uid),
    throttleTime: CACHE_SAVE_THROTTLE_MS,
    deserialize,
  });
  const buster = cacheBuster();

  return {
    uid,
    stop,
    restore: async (stillWanted) => {
      let saved: PersistedClient | undefined;
      try {
        saved = await persister.restoreClient();
      } catch (error) {
        console.warn('The saved pantry could not be restored', error);
        await persister.removeClient();
        return;
      }
      if (!saved || !stillWanted()) return;
      if (!saved.timestamp || saved.buster !== buster || !saved.clientState) {
        await persister.removeClient();
        return;
      }
      const clientState = restorableState(saved.clientState);
      if (!clientState) {
        await persister.removeClient();
        return;
      }
      try {
        hydrate(queryClient, clientState);
      } catch (error) {
        console.warn('The saved pantry could not be restored', error);
        await persister.removeClient();
      }
    },
    startSaving: () => {
      const save = () => {
        let clientState: PersistedClient['clientState'];
        try {
          clientState = savedClientState(queryClient);
        } catch (error) {
          console.warn('Could not save the pantry for offline use', error);
          return;
        }
        void Promise.resolve(persister.persistClient({ buster, timestamp: Date.now(), clientState })).catch(
          (error: unknown) => console.warn('Could not save the pantry for offline use', error),
        );
      };
      return queryClient.getQueryCache().subscribe((event) => {
        if (event.type === 'added' || event.type === 'removed' || event.type === 'updated') save();
      });
    },
  };
}

/**
 * Deletes every saved cache on the device except `keepUid`'s (the user still
 * signed in, if any). Called on sign-out, so the next person never gets the
 * previous user's data, and nothing is left behind for an account that was deleted.
 */
export async function deleteSavedCaches(keepUid: string | null = null): Promise<void> {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const keep = keepUid ? cacheStorageKey(keepUid) : null;
    const doomed = keys.filter((key) => key.startsWith(KEY_PREFIX) && key !== keep);
    if (doomed.length > 0) await AsyncStorage.multiRemove(doomed);
  } catch (error) {
    console.warn('Could not delete the saved pantry', error);
  }
}
