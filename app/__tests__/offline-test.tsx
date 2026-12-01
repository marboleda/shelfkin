// Read-only offline mode (#35): the saved cache, the offline banner, the
// offline states of the screens, and how writes behave while offline.
// Connectivity is driven through a mocked expo-network (which the app's
// `onlineManager` follows) and `onlineManager.setOnline`.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { renderRouter, screen } from 'expo-router/testing-library';
import { HttpResponse } from 'msw';

import { OFFLINE_CHANGES_MESSAGE, OFFLINE_PANTRY_MESSAGE } from '@/api/online';
import { queryKeys } from '@/api/query-keys';
import {
  cacheBuster,
  CACHE_MAX_AGE_MS,
  cacheStorageKey,
  isSavedQueryKey,
  savedClientState,
} from '@/api/query-persistence';
import { signOut } from '@/auth/session';
import { OFFLINE_HOUSEHOLDS_MESSAGE } from '@/components/household-gate';
import { offlineBannerText } from '@/components/offline-banner';
import { OFFLINE_ITEM_MESSAGE } from '@/components/item-settings';
import { SERVER_STATUS_TEXT } from '@/components/server-status';
import { confirmedEntryCountForTests } from '@/pantry/entry-mutations';
import type { Pantry } from '@/pantry/pantry';
import { setupApiServer } from '../test-utils/api';
import { mockFirebase, signedInApiHandlers, signInTestUser, testHousehold, testMe } from '../test-utils/auth';
import {
  fakePantryApi,
  TEST_CATEGORIES,
  TEST_LOCATIONS,
  testEntry,
  testGroup,
  testPantry,
} from '../test-utils/pantry';

jest.setTimeout(120000);

// Fonts never really load in Jest: report them as loaded so the app renders (see font-loading-test).
jest.mock('expo-font', () => ({
  ...jest.requireActual('expo-font'),
  useFonts: () => [true, null],
  loadAsync: () => Promise.resolve(),
  isLoaded: () => true,
}));

// The device's connectivity, as expo-network reports it.
type MockNetworkState = { isConnected: boolean; isInternetReachable: boolean };
jest.mock('expo-network', () => {
  const listeners = new Set<(state: MockNetworkState) => void>();
  let state: MockNetworkState = { isConnected: true, isInternetReachable: true };
  return {
    addNetworkStateListener: jest.fn((listener: (state: MockNetworkState) => void) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    }),
    getNetworkStateAsync: jest.fn(async () => state),
    __control: {
      set(connected: boolean) {
        state = { isConnected: connected, isInternetReachable: connected };
        for (const listener of [...listeners]) listener(state);
      },
    },
  };
});

const mockNetwork = (jest.requireMock('expo-network') as { __control: { set: (connected: boolean) => void } })
  .__control;

// Retry without delay, and keep the app's QueryClient so a test can inspect the cache.
const mockCreatedClients: QueryClient[] = [];
jest.mock('@/api/query-client', () => {
  const actual = jest.requireActual('@/api/query-client');
  return {
    ...actual,
    createQueryClient: jest.fn(() => {
      const client = actual.createQueryClient({ retryDelay: 0, gcTime: Infinity });
      mockCreatedClients.push(client);
      return client;
    }),
  };
});

const APP_DIR = './src/app';
const HOUR = 60 * 60 * 1000;

const ME = testMe();
const HOME = testHousehold({ id: '0190f3a1-0000-7000-8000-00000000000a', name: 'Home', role: 'owner' });
const CABIN = testHousehold({ id: '0190f3a1-0000-7000-8000-00000000000b', name: 'Cabin', role: 'member' });

const MILK_ENTRY = testEntry({ level: 'full', locationId: 1, expiresOn: '2026-11-04', expiryStatus: 'soon' });
const MILK = testGroup('Milk', [MILK_ENTRY]);
const PANTRY = testPantry([MILK]);

const server = setupApiServer(...signedInApiHandlers(ME, [HOME]));

let uid = '';
/** Every API request, as "METHOD /path". */
let requests: string[] = [];
let api: ReturnType<typeof fakePantryApi>;

beforeEach(() => {
  uid = signInTestUser().uid;
  requests = [];
  server.events.on('request:start', ({ request }) => {
    requests.push(`${request.method} ${new URL(request.url).pathname}`);
  });
  api = fakePantryApi(PANTRY, { actor: { id: ME.id, name: ME.displayName } });
  server.use(...api.handlers);
});

const cleanups: (() => void)[] = [];

afterEach(async () => {
  while (cleanups.length) cleanups.pop()?.();
  server.events.removeAllListeners();
  await act(async () => {
    mockNetwork.set(true);
    onlineManager.setOnline(true);
  });
  jest.restoreAllMocks();
});

function appQueryClient(): QueryClient {
  const client = mockCreatedClients[mockCreatedClients.length - 1];
  if (!client) throw new Error('The app has not created a QueryClient');
  return client;
}

async function setOnline(online: boolean) {
  await act(async () => {
    mockNetwork.set(online);
    onlineManager.setOnline(online);
  });
}

type SavedData = {
  me?: typeof ME;
  households?: (typeof HOME)[];
  /** Pantries by household ID. */
  pantries?: Record<string, Pantry>;
  locations?: boolean;
  categories?: boolean;
  /** Members by household ID. */
  members?: Record<string, unknown[]>;
  /** When the data was fetched. */
  fetchedAt?: number;
  /** When locations and categories were fetched (they are fetched once), if not `fetchedAt`. */
  referenceFetchedAt?: number;
  buster?: string;
  /** When the cache was saved. */
  savedAt?: number;
};

/** Saves a cache for `forUid` in device storage, as the app would have. */
async function saveCache(forUid: string, data: SavedData = {}) {
  const {
    me = ME,
    households = [HOME],
    pantries = { [HOME.id]: PANTRY },
    locations = true,
    categories = true,
    members = {},
    fetchedAt = Date.now() - 2 * HOUR,
    referenceFetchedAt = fetchedAt,
    buster = cacheBuster(),
    savedAt = Date.now(),
  } = data;
  const client = new QueryClient();
  const options = { updatedAt: fetchedAt };
  client.setQueryData(queryKeys.me(), me, options);
  client.setQueryData(queryKeys.households.list(), households, options);
  for (const [householdId, pantry] of Object.entries(pantries)) {
    client.setQueryData(queryKeys.households.pantry(householdId), pantry, options);
  }
  for (const [householdId, list] of Object.entries(members)) {
    client.setQueryData(queryKeys.households.members(householdId), list, options);
  }
  const referenceOptions = { updatedAt: referenceFetchedAt };
  if (locations) client.setQueryData(queryKeys.locations(), TEST_LOCATIONS, referenceOptions);
  if (categories) client.setQueryData(queryKeys.categories(), TEST_CATEGORIES, referenceOptions);
  await AsyncStorage.setItem(
    cacheStorageKey(forUid),
    JSON.stringify({ buster, timestamp: savedAt, clientState: savedClientState(client) }),
  );
  client.clear();
}

/** What device storage holds under `forUid`'s cache key, read synchronously from the in-memory mock. */
function storedCache(forUid: string): string | undefined {
  return (AsyncStorage as unknown as { __INTERNAL_MOCK_STORAGE__: Record<string, string | undefined> })
    .__INTERNAL_MOCK_STORAGE__[cacheStorageKey(forUid)];
}

function savedCache(forUid: string) {
  const value = storedCache(forUid);
  return value ? (JSON.parse(value) as { clientState: { queries: { queryKey: unknown[] }[] } }) : null;
}

const banner = () => screen.queryByTestId('offline-banner');
const notice = () => screen.queryByTestId('household-notice');

function checked(testID: string): boolean {
  const element = screen.getByTestId(testID);
  return !!(element.props.accessibilityState?.checked ?? element.props['aria-checked']);
}

async function press(testID: string) {
  await act(async () => {
    fireEvent.press(screen.getByTestId(testID));
  });
}

/** Lets the app's throttled save run (it waits up to a second between saves). */
async function flushSaves() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      jest.advanceTimersByTime(1100);
    });
  }
}

describe('with the network down and a saved cache', () => {
  test('Pantry shows the saved data and the banner with its age, and sends no request', async () => {
    await saveCache(uid);
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: '/' });

    expect((await screen.findAllByText('Milk')).length).toBeGreaterThan(0);
    expect(banner()).toHaveTextContent(/You're offline. Showing your pantry as of 2h ago./);
    expect(screen.queryByTestId('pantry-loading')).toBeNull();
    expect(screen.queryByTestId('pantry-error')).toBeNull();
    expect(screen.queryByTestId('pantry-refresh-error')).toBeNull();
    // Expiry comes from the saved expiryStatus, not the device clock.
    expect(screen.getAllByText(/Expires in 2 days/).length).toBeGreaterThan(0);
    expect(requests).toEqual([]);
  });

  test('the banner age updates as time passes', async () => {
    await saveCache(uid, { fetchedAt: Date.now() - 5 * 60 * 1000 });
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: '/' });

    await waitFor(() => expect(banner()).toHaveTextContent(/as of 5m ago/));
    await act(async () => {
      jest.advanceTimersByTime(60 * 60 * 1000);
    });
    expect(banner()).toHaveTextContent(/as of 1h ago/);
  });

  test('Entry detail shows a saved entry, and Settings says Offline', async () => {
    await saveCache(uid);
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: `/entries/${MILK_ENTRY.id}` });

    expect(await screen.findByTestId('entry-detail')).toBeTruthy();
    expect(checked('entry-level-full')).toBe(true);
    expect(banner()).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByText('Settings'));
    });
    expect(await screen.findByTestId('server-status-text')).toHaveTextContent(SERVER_STATUS_TEXT.offline);
    expect(requests).toEqual([]);
  });

  test('switching to a household that was never loaded says to connect, without a spinner', async () => {
    await saveCache(uid, { households: [CABIN, HOME] });
    await AsyncStorage.setItem(`shelfkin.currentHousehold.${uid}`, HOME.id);
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await screen.findAllByText('Milk');

    await act(async () => {
      fireEvent.press(screen.getByTestId('household-switcher-header'));
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId(`household-row-${CABIN.id}`));
    });

    expect(await screen.findByTestId('pantry-offline')).toHaveTextContent(OFFLINE_PANTRY_MESSAGE);
    expect(screen.queryByTestId('pantry-loading')).toBeNull();
    expect(banner()).toHaveTextContent(OFFLINE_PANTRY_MESSAGE, { exact: false });
  });
});

describe('with the network down and nothing saved', () => {
  test('Pantry says to connect instead of the loading placeholder', async () => {
    await saveCache(uid, { pantries: {} });
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: '/' });

    expect(await screen.findByTestId('pantry-offline')).toHaveTextContent(OFFLINE_PANTRY_MESSAGE);
    expect(screen.queryByTestId('pantry-loading')).toBeNull();
    expect(banner()).toHaveTextContent(OFFLINE_PANTRY_MESSAGE, { exact: false });
  });

  test('Entry detail says to connect instead of a spinner', async () => {
    await saveCache(uid, { pantries: {} });
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: `/entries/${MILK_ENTRY.id}` });

    expect(await screen.findByTestId('entry-offline')).toHaveTextContent(OFFLINE_PANTRY_MESSAGE);
    expect(screen.queryByTestId('entry-loading')).toBeNull();
  });

  test('Entry detail says to connect for an entry missing from the saved pantry', async () => {
    await saveCache(uid);
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: '/entries/0190f3a1-0000-7000-8000-0000000000ff' });

    expect(await screen.findByTestId('entry-offline')).toHaveTextContent(OFFLINE_PANTRY_MESSAGE);
    expect(screen.queryByTestId('entry-missing')).toBeNull();
  });

  test('Item settings says to connect for an item that was never opened', async () => {
    await saveCache(uid);
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: `/items/${MILK.catalogItemId}` });

    expect(await screen.findByTestId('item-offline')).toHaveTextContent(OFFLINE_ITEM_MESSAGE);
    expect(screen.queryByTestId('item-loading')).toBeNull();
  });

  test('the household gate says to connect, with Sign out, not a spinner or onboarding', async () => {
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: '/' });

    expect(await screen.findByTestId('households-offline')).toHaveTextContent(OFFLINE_HOUSEHOLDS_MESSAGE, { exact: false });
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
    expect(screen.queryByTestId('households-loading')).toBeNull();
    expect(screen).toHavePathname('/');
    expect(requests).toEqual([]);
  });
});

test('going back online removes the banner and refetches the pantry once', async () => {
  await saveCache(uid);
  await setOnline(false);
  await renderRouter(APP_DIR, { initialUrl: '/' });
  await screen.findAllByText('Milk');
  expect(banner()).toBeTruthy();
  expect(api.state.pantryGets).toBe(0);

  await setOnline(true);

  await waitFor(() => expect(banner()).toBeNull());
  await waitFor(() => expect(api.state.pantryGets).toBe(1));
  await waitFor(() => expect(appQueryClient().isFetching()).toBe(0));
  expect(api.state.pantryGets).toBe(1);
  expect(requests.filter((request) => request === 'GET /households')).toHaveLength(1);
});

test('online, there is no banner', async () => {
  await renderRouter(APP_DIR, { initialUrl: '/' });
  await screen.findAllByText('Milk');
  expect(banner()).toBeNull();
});

describe('the saved cache', () => {
  test('is saved per user after loading, and sign-out deletes it and empties the confirmed entries', async () => {
    let releasePatch!: () => void;
    api.state.answerUpdate = () =>
      new Promise<undefined>((resolve) => {
        releasePatch = () => resolve(undefined);
      });
    await renderRouter(APP_DIR, { initialUrl: `/entries/${MILK_ENTRY.id}` });
    await screen.findByTestId('entry-detail');
    await flushSaves();
    await waitFor(() => {
      const saved = savedCache(uid);
      expect(saved?.clientState.queries.map((query) => query.queryKey)).toContainEqual(
        queryKeys.households.pantry(HOME.id),
      );
    });

    // A change still on its way at sign-out.
    await press('entry-level-low');
    await waitFor(() => expect(api.state.updates).toHaveLength(1));
    expect(confirmedEntryCountForTests(appQueryClient())).toBe(1);

    await act(async () => {
      await signOut();
    });
    await waitFor(() => expect(screen).toHavePathname('/sign-in'));
    await flushSaves();
    expect(storedCache(uid)).toBeUndefined();
    expect(confirmedEntryCountForTests(appQueryClient())).toBe(0);

    // The change settles after sign-out: nothing is written back.
    await act(async () => {
      releasePatch();
    });
    await flushSaves();
    expect(appQueryClient().getQueryData(queryKeys.households.pantry(HOME.id))).toBeUndefined();
    expect(storedCache(uid)).toBeUndefined();
  });

  test('a sign-out in another tab deletes it too', async () => {
    await saveCache(uid);
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await screen.findAllByText('Milk');

    await act(async () => {
      mockFirebase.signOutElsewhere();
    });
    await waitFor(() => expect(screen).toHavePathname('/sign-in'));
    await waitFor(() => expect(storedCache(uid)).toBeUndefined());
  });

  test("is not restored for a different user, who never sees the previous user's data", async () => {
    await saveCache(uid);
    const other = mockFirebase.signIn('alex@example.com', 'another-password');
    expect(other.uid).not.toBe(uid);
    await setOnline(false);

    const seen: string[] = [];
    await renderRouter(APP_DIR, { initialUrl: '/' });
    const unsubscribe = appQueryClient()
      .getQueryCache()
      .subscribe(() => {
        if (appQueryClient().getQueryData(queryKeys.households.list())) seen.push('households');
      });

    expect(await screen.findByTestId('households-offline')).toBeTruthy();
    unsubscribe();
    expect(seen).toEqual([]);
    expect(appQueryClient().getQueryData(queryKeys.households.pantry(HOME.id))).toBeUndefined();
    expect(screen.queryByText('Milk')).toBeNull();
  });

  test('saved by another app version, it is discarded', async () => {
    await saveCache(uid, { buster: 'an-older-version:1' });
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: '/' });

    expect(await screen.findByTestId('households-offline')).toBeTruthy();
    await waitFor(() => expect(storedCache(uid)).toBeUndefined());
  });

  test('older than 30 days, it is discarded', async () => {
    const longAgo = Date.now() - CACHE_MAX_AGE_MS - HOUR;
    await saveCache(uid, { fetchedAt: longAgo, savedAt: longAgo });
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: '/' });

    expect(await screen.findByTestId('households-offline')).toBeTruthy();
    await waitFor(() => expect(storedCache(uid)).toBeUndefined());
  });

  test('locations and categories fetched more than 30 days ago are kept while the rest is fresh', async () => {
    await saveCache(uid, { referenceFetchedAt: Date.now() - CACHE_MAX_AGE_MS - HOUR });
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: '/' });

    expect((await screen.findAllByText('Milk')).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('pantry-offline')).toBeNull();
    expect(appQueryClient().getQueryData(queryKeys.locations())).toEqual(TEST_LOCATIONS);
    expect(appQueryClient().getQueryData(queryKeys.categories())).toEqual(TEST_CATEGORIES);
    expect(storedCache(uid)).toBeDefined();
  });

  test('fetched more than 30 days ago, it is discarded even if it was saved again since (an offline launch)', async () => {
    await saveCache(uid, { fetchedAt: Date.now() - CACHE_MAX_AGE_MS - HOUR, savedAt: Date.now() - HOUR });
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: '/' });

    expect(await screen.findByTestId('households-offline')).toBeTruthy();
    await waitFor(() => expect(storedCache(uid)).toBeUndefined());
  });

  test('saving again during an offline launch keeps when the data was fetched', async () => {
    const fetchedAt = Date.now() - 29 * 24 * HOUR;
    await saveCache(uid, { fetchedAt });
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await screen.findAllByText('Milk');
    await flushSaves();

    const saved = JSON.parse(storedCache(uid) ?? 'null') as {
      timestamp: number;
      clientState: { queries: { queryKey: unknown[]; state: { dataUpdatedAt: number } }[] };
    };
    expect(saved.timestamp).toBeGreaterThan(fetchedAt);
    const pantry = saved.clientState.queries.find(
      (query) => JSON.stringify(query.queryKey) === JSON.stringify(queryKeys.households.pantry(HOME.id)),
    );
    expect(pantry?.state.dataUpdatedAt).toBe(fetchedAt);
  });

  test('a restore still reading storage when the user signs out restores nothing', async () => {
    await saveCache(uid);
    const getItem = AsyncStorage.getItem as jest.Mock;
    const realGet = getItem.getMockImplementation()!;
    cleanups.push(() => getItem.mockImplementation(realGet));
    let answer!: () => void;
    let asked = false;
    getItem.mockImplementation((key: string) => {
      if (key !== cacheStorageKey(uid)) return realGet(key);
      asked = true;
      // Read now, answered later: storage held A's cache when the read started.
      const value = realGet(key);
      return new Promise((resolve) => {
        answer = () => resolve(value);
      });
    });
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await waitFor(() => expect(asked).toBe(true));

    await act(async () => {
      mockFirebase.signOutElsewhere();
    });
    await waitFor(() => expect(screen).toHavePathname('/sign-in'));
    await act(async () => {
      answer();
    });
    await flushSaves();

    const client = appQueryClient();
    expect(client.getQueryData(queryKeys.households.list())).toBeUndefined();
    expect(client.getQueryData(queryKeys.households.pantry(HOME.id))).toBeUndefined();
    expect(client.getQueryData(queryKeys.me())).toBeUndefined();
  });

  test('corrupt saved JSON is discarded and the app starts normally', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await AsyncStorage.setItem(cacheStorageKey(uid), '{not json');
    await renderRouter(APP_DIR, { initialUrl: '/' });

    expect((await screen.findAllByText('Milk')).length).toBeGreaterThan(0);
    await waitFor(() => expect(storedCache(uid)).not.toBe('{not json'));
    expect(warn).toHaveBeenCalled();
  });

  test('a storage read or write that throws does not break start-up', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const isCacheKey = (key: string) => key.startsWith('shelfkin.queryCache.');
    const getItem = AsyncStorage.getItem as jest.Mock;
    const setItem = AsyncStorage.setItem as jest.Mock;
    const realGet = getItem.getMockImplementation()!;
    const realSet = setItem.getMockImplementation()!;
    cleanups.push(() => {
      getItem.mockImplementation(realGet);
      setItem.mockImplementation(realSet);
    });
    getItem.mockImplementation((key: string) =>
      isCacheKey(key) ? Promise.reject(new Error('storage is broken')) : realGet(key),
    );
    setItem.mockImplementation((key: string, value: string) =>
      isCacheKey(key) ? Promise.reject(new Error('quota exceeded')) : realSet(key, value),
    );

    await renderRouter(APP_DIR, { initialUrl: '/' });
    expect((await screen.findAllByText('Milk')).length).toBeGreaterThan(0);
    await flushSaves();
    expect(screen.queryByTestId('pantry-error')).toBeNull();
    expect(warn).toHaveBeenCalledWith('Could not read the saved pantry', expect.any(Error));
    expect(warn).toHaveBeenCalledWith('Could not save the pantry for offline use', expect.any(Error));
  });

  test('saves the allowed queries only: not invites, catalog search results or the health check', () => {
    const client = new QueryClient();
    const saved = [
      queryKeys.me(),
      queryKeys.households.list(),
      queryKeys.households.pantry(HOME.id),
      queryKeys.households.members(HOME.id),
      queryKeys.locations(),
      queryKeys.categories(),
      queryKeys.households.catalogItem(HOME.id, MILK.catalogItemId),
    ];
    const notSaved = [
      queryKeys.households.invites(HOME.id),
      queryKeys.households.catalogSearch(HOME.id, 'mil'),
      queryKeys.health(),
    ];
    for (const key of [...saved, ...notSaved]) client.setQueryData(key, { some: 'data' });

    const keys = savedClientState(client).queries.map((query) => query.queryKey);
    expect(keys).toHaveLength(saved.length);
    for (const key of saved) expect(keys).toContainEqual(key);
    for (const key of notSaved) {
      expect(keys).not.toContainEqual(key);
      expect(isSavedQueryKey(key)).toBe(false);
    }
    client.clear();
  });

  test('saves only successful data: a query that never loaded is left out, and a failed refresh keeps its data', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(queryKeys.households.pantry(HOME.id), PANTRY);
    await client
      .fetchQuery({
        queryKey: queryKeys.households.pantry(HOME.id),
        queryFn: () => Promise.reject(new Error('boom')),
        staleTime: 0,
      })
      .catch(() => {});
    await client
      .fetchQuery({ queryKey: queryKeys.locations(), queryFn: () => Promise.reject(new Error('boom')) })
      .catch(() => {});

    const queries = savedClientState(client).queries;
    expect(queries.map((query) => query.queryKey)).toEqual([queryKeys.households.pantry(HOME.id)]);
    expect(queries[0].state.status).toBe('success');
    expect(queries[0].state.error).toBeNull();
    expect(queries[0].state.data).toEqual(PANTRY);
    client.clear();
  });
});

describe('writes while offline', () => {
  test('an entry level change sends no request, leaves the entry as it was and shows the offline notice', async () => {
    await saveCache(uid);
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: `/entries/${MILK_ENTRY.id}` });
    await screen.findByTestId('entry-detail');

    await press('entry-level-low');

    await waitFor(() => expect(notice()).toHaveTextContent(OFFLINE_CHANGES_MESSAGE, { exact: false }));
    expect(checked('entry-level-full')).toBe(true);
    expect(api.state.updates).toEqual([]);
    expect(requests.filter((request) => request.startsWith('PATCH'))).toEqual([]);

    // Back online, nothing is replayed.
    await setOnline(true);
    await waitFor(() => expect(appQueryClient().isFetching()).toBe(0));
    await flushSaves();
    expect(api.state.updates).toEqual([]);
    expect(appQueryClient().getMutationCache().getAll()).toEqual([]);
  });

  test('a delete sends no request and the entry stays', async () => {
    await saveCache(uid);
    await setOnline(false);
    await renderRouter(APP_DIR, { initialUrl: `/entries/${MILK_ENTRY.id}` });
    await screen.findByTestId('entry-detail');

    await press('entry-delete');
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'Delete' }));
    });

    await waitFor(() => expect(notice()).toHaveTextContent(OFFLINE_CHANGES_MESSAGE, { exact: false }));
    expect(api.state.deletes).toEqual([]);
    const pantry = appQueryClient().getQueryData<Pantry>(queryKeys.households.pantry(HOME.id));
    expect(pantry?.groups[0].entries.map((entry) => entry.id)).toEqual([MILK_ENTRY.id]);
  });

  test('a change whose request fails after going offline is not retried and rolls back', async () => {
    let failRequest!: () => void;
    api.state.answerUpdate = () =>
      new Promise<Response>((resolve) => {
        failRequest = () => resolve(HttpResponse.error());
      });
    await renderRouter(APP_DIR, { initialUrl: `/entries/${MILK_ENTRY.id}` });
    await screen.findByTestId('entry-detail');

    await press('entry-level-low');
    await waitFor(() => expect(api.state.updates).toHaveLength(1));
    expect(checked('entry-level-low')).toBe(true);

    await setOnline(false);
    await act(async () => {
      failRequest();
    });

    await waitFor(() => expect(checked('entry-level-full')).toBe(true));
    await waitFor(() => expect(notice()).toHaveTextContent(OFFLINE_CHANGES_MESSAGE, { exact: false }));
    await waitFor(() => expect(appQueryClient().isMutating()).toBe(0));
    expect(api.state.updates).toHaveLength(1);

    // Back online: the pantry is refetched and shows what the server has, and the change is not sent again.
    await setOnline(true);
    await waitFor(() => expect(appQueryClient().isFetching()).toBe(0));
    expect(api.state.updates).toHaveLength(1);
    expect(checked('entry-level-full')).toBe(true);
  });
});

describe('offline banner text', () => {
  test('uses relativeTime for the pantry age, or says to connect when nothing is saved', () => {
    const now = new Date('2026-11-02T12:00:00Z');
    expect(offlineBannerText(now.getTime() - 5 * 60 * 1000, now)).toBe(
      "You're offline. Showing your pantry as of 5m ago.",
    );
    expect(offlineBannerText(now.getTime() - 30 * HOUR, now)).toBe(
      "You're offline. Showing your pantry as of yesterday.",
    );
    expect(offlineBannerText(null, now)).toBe(OFFLINE_PANTRY_MESSAGE);
  });
});

test('Household settings shows saved members and says invites need a connection', async () => {
  const member = { userId: ME.id, displayName: 'Sam', email: ME.email, role: 'owner', joinedAt: '2026-10-01T10:00:00Z' };
  await saveCache(uid, { members: { [HOME.id]: [member] } });
  await setOnline(false);
  await renderRouter(APP_DIR, { initialUrl: '/settings/household' });

  expect(await screen.findByTestId(`member-${ME.id}`)).toBeTruthy();
  expect(screen.getByTestId('invites-offline')).toHaveTextContent('Invites need a connection.');
  expect(screen.queryByLabelText('Loading invites')).toBeNull();
  expect(requests).toEqual([]);
});
