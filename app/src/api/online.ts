// Whether the device is online, for the whole app.
//
// expo-network reports connectivity on iOS, Android and web, and TanStack
// Query's `onlineManager` follows it: while offline, queries do not fetch
// (they wait, and fetch once the connection is back) and mutations fail at
// once (see query-client.ts). Screens read it with `useIsOnline()`.
//
// Shelfkin is read-only offline in v1 (docs/plan.md): no change is sent while
// offline or queued to be sent later.

import { onlineManager } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { useSyncExternalStore } from 'react';

/** Shown wherever a change cannot be made because the device is offline. */
export const OFFLINE_CHANGES_MESSAGE = "You're offline. Changes need a connection.";

/** Shown offline in place of a pantry (or an entry) that is not saved on this device. */
export const OFFLINE_PANTRY_MESSAGE = "You're offline. Connect to load your pantry.";

type NetworkStateLike = { isConnected?: boolean | null; isInternetReachable?: boolean | null };

/**
 * Online unless the device says it is not. An unknown value (the first
 * moments of the app, or a platform that does not report it) counts as online,
 * so a request is tried rather than never sent.
 */
export function isOnlineState(state: NetworkStateLike | null | undefined): boolean {
  if (!state) return true;
  return state.isConnected !== false && state.isInternetReachable !== false;
}

let started = false;

/**
 * Makes `onlineManager` follow expo-network. Called once when the app's query
 * client is created; later calls do nothing. If the native module is missing
 * (an old development build), the app stays "online" and works as before.
 */
export function startConnectivity(): void {
  if (started) return;
  started = true;
  onlineManager.setEventListener((setOnline) => {
    let subscription: { remove?: () => void } | undefined;
    try {
      subscription = Network.addNetworkStateListener((state) => setOnline(isOnlineState(state)));
    } catch (error) {
      console.warn('Could not watch the network state', error);
    }
    Promise.resolve()
      .then(() => Network.getNetworkStateAsync())
      .then((state) => setOnline(isOnlineState(state)))
      .catch((error: unknown) => console.warn('Could not read the network state', error));
    return () => {
      if (typeof subscription?.remove === 'function') subscription.remove();
    };
  });
}

/** Test only: lets `startConnectivity` install its listener again. */
export function resetConnectivityForTests(): void {
  started = false;
}

function subscribe(callback: () => void): () => void {
  return onlineManager.subscribe(callback);
}

function getSnapshot(): boolean {
  return onlineManager.isOnline();
}

/** Whether the device is online now; re-renders when that changes. */
export function useIsOnline(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Whether the device is online now, outside React. */
export function isOnline(): boolean {
  return onlineManager.isOnline();
}
