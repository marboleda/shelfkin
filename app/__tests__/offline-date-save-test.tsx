// Entry detail's typed dates on web (#123) while offline (#35): a typed date
// saved on blur or Enter while offline sends nothing, shows the offline
// notice, and puts the saved date back in the field. Back online, typing it
// again saves as usual. As in entry-date-save-test.tsx, Jest runs as iOS, so
// this file makes `EntryDateField` use the web save mode and stands in for
// the web `DateField` with a TextInput.

import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { renderRouter, screen } from 'expo-router/testing-library';

import { OFFLINE_CHANGES_MESSAGE } from '@/api/online';
import { setupApiServer } from '../test-utils/api';
import { signedInApiHandlers, signInTestUser, testHousehold, testMe } from '../test-utils/auth';
import { fakePantryApi, testEntry, testGroup, testPantry } from '../test-utils/pantry';

jest.setTimeout(180000);

jest.mock('expo-font', () => ({
  ...jest.requireActual('expo-font'),
  useFonts: () => [true, null],
  loadAsync: () => Promise.resolve(),
  isLoaded: () => true,
}));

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

// Save dates the way the web does.
jest.mock('@/components/use-date-draft', () => ({
  ...jest.requireActual('@/components/use-date-draft'),
  DATE_SAVE_MODE: 'commit',
}));

// The web DateField as a TextInput: typing reports the input's value, blur and Enter are passed on.
jest.mock('@/components/date-field', () => {
  const { Text, TextInput, View } = jest.requireActual('react-native');
  return {
    DateField: (props: {
      label: string;
      value: string;
      onChange: (value: string) => void;
      onBlur?: () => void;
      onSubmitEditing?: () => void;
      hint?: string | null;
      testID?: string;
      reserveHintSpace?: boolean;
    }) => (
      <View>
        <TextInput
          testID={props.testID}
          accessibilityLabel={props.label}
          value={props.value}
          onChangeText={props.onChange}
          onBlur={props.onBlur}
          onSubmitEditing={props.onSubmitEditing}
        />
        {props.hint ? (
          <Text testID={`${props.testID}-hint`}>{props.hint}</Text>
        ) : props.reserveHintSpace ? (
          <Text testID={`${props.testID}-hint-space`}>{' '}</Text>
        ) : null}
      </View>
    ),
  };
});

const APP_DIR = './src/app';
const ME = testMe();
const HOME = testHousehold({ id: '0190f3a1-0000-7000-8000-00000000000a', name: 'Home', role: 'owner' });
const server = setupApiServer(...signedInApiHandlers(ME, [HOME]));

const MILK_ENTRY = testEntry({ level: 'full', locationId: 1, purchasedOn: '2026-10-20', expiresOn: '2026-11-03' });
const MILK = testGroup('Milk', [MILK_ENTRY]);
const UNSAVED_HINT = 'Press Enter or leave the field to save';

let api: ReturnType<typeof fakePantryApi>;

beforeEach(() => {
  signInTestUser();
  api = fakePantryApi(testPantry([MILK]), { actor: { id: ME.id, name: ME.displayName } });
  server.use(...api.handlers);
});

function appQueryClient(): QueryClient {
  const client = mockCreatedClients[mockCreatedClients.length - 1];
  if (!client) throw new Error('The app has not created a QueryClient');
  return client;
}

async function waitForSaved() {
  await waitFor(() => expect(appQueryClient().isMutating()).toBe(0));
  await waitFor(() => expect(appQueryClient().isFetching()).toBe(0));
}

async function openEntry() {
  await renderRouter(APP_DIR, { initialUrl: `/entries/${MILK_ENTRY.id}` });
  await screen.findByTestId('entry-detail');
}

async function type(field: string, value: string) {
  await act(async () => {
    fireEvent.changeText(screen.getByTestId(field), value);
  });
}

async function blur(field: string) {
  await act(async () => {
    fireEvent(screen.getByTestId(field), 'blur');
  });
}

async function pressEnter(field: string) {
  await act(async () => {
    fireEvent(screen.getByTestId(field), 'submitEditing');
  });
}

function hint(field: string): string | null {
  const element = screen.queryByTestId(`${field}-hint`);
  return element ? String(element.props.children) : null;
}

let requests: string[] = [];

beforeEach(() => {
  requests = [];
  server.events.on('request:start', ({ request }) => {
    requests.push(`${request.method} ${new URL(request.url).pathname}`);
  });
});

afterEach(async () => {
  server.events.removeAllListeners();
  await setOnline(true);
});

async function setOnline(online: boolean) {
  await act(async () => {
    onlineManager.setOnline(online);
  });
}

const notice = () => screen.queryByTestId('household-notice');
const fieldValue = (field: string) => screen.getByTestId(field).props.value;

describe('typed dates (web) while offline', () => {
  test('blur sends nothing, shows the offline notice and puts the saved date back', async () => {
    await openEntry();
    await setOnline(false);
    requests = [];

    await type('entry-expires', '2026-11-20');
    expect(hint('entry-expires')).toBe(UNSAVED_HINT);
    await blur('entry-expires');

    await waitFor(() => expect(notice()).toHaveTextContent(OFFLINE_CHANGES_MESSAGE, { exact: false }));
    expect(fieldValue('entry-expires')).toBe('2026-11-03');
    expect(hint('entry-expires')).toBeNull();
    expect(api.state.updates).toHaveLength(0);
    expect(requests).toEqual([]);
  });

  test('Enter sends nothing, shows the offline notice and puts the saved date back', async () => {
    await openEntry();
    await setOnline(false);
    requests = [];

    await type('entry-bought-date', '2026-10-25');
    await pressEnter('entry-bought-date');

    await waitFor(() => expect(notice()).toHaveTextContent(OFFLINE_CHANGES_MESSAGE, { exact: false }));
    expect(fieldValue('entry-bought-date')).toBe('2026-10-20');
    expect(hint('entry-bought-date')).toBeNull();
    // Leaving the field afterwards sends nothing either.
    await blur('entry-bought-date');
    expect(api.state.updates).toHaveLength(0);
    expect(requests).toEqual([]);
  });

  test('back online, typing the date again and leaving the field saves it once', async () => {
    await openEntry();
    await setOnline(false);
    await type('entry-expires', '2026-11-20');
    await blur('entry-expires');
    await waitFor(() => expect(fieldValue('entry-expires')).toBe('2026-11-03'));

    await setOnline(true);
    await waitForSaved();
    await type('entry-expires', '2026-11-20');
    await blur('entry-expires');
    await waitForSaved();

    expect(api.state.updates).toHaveLength(1);
    expect(api.state.updates[0].body).toEqual({ eventId: expect.any(String), expiresOn: '2026-11-20' });
    expect(fieldValue('entry-expires')).toBe('2026-11-20');

    await type('entry-bought-date', '2026-10-25');
    await pressEnter('entry-bought-date');
    await waitForSaved();
    expect(api.state.updates).toHaveLength(2);
    expect(api.state.updates[1].body).toEqual({ eventId: expect.any(String), purchasedOn: '2026-10-25' });
  });
});
