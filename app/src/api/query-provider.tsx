import { QueryClientProvider } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import { getAuthState, onSignedOut, useAuth } from '@/auth/session';
import { forgetConfirmedEntries } from '@/pantry/entry-mutations';

import { startConnectivity } from './online';
import { createQueryClient } from './query-client';
import { createCacheSession, deleteSavedCaches, type CacheSession } from './query-persistence';

/**
 * Gives the app one shared `QueryClient`, created once when the root layout
 * mounts, and keeps it saved on the device for offline use (#35).
 *
 * The saved cache belongs to one Firebase user. It is restored only once
 * Firebase reports that user signed in, so nothing from another user's cache
 * is ever shown. Queries do not wait for it: online they fetch as usual (a
 * restored result never replaces a newer one), and offline they show the
 * restored data once it is read. Until then `useIsRestoringCache()` is true,
 * so the household gate keeps its loading screen. Every sign-out empties
 * the client and deletes the saved cache, so nothing from one user is shown
 * to the next person who signs in on the device.
 */
const RestoringContext = createContext(false);

/** True while the signed-in user's saved cache is being read. */
export function useIsRestoringCache(): boolean {
  return useContext(RestoringContext);
}

export function QueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => {
    startConnectivity();
    return createQueryClient();
  });
  const auth = useAuth();
  const uid = auth.status === 'signedIn' ? auth.user.uid : null;
  const [restoredUid, setRestoredUid] = useState<string | null>(null);
  const session = useRef<CacheSession | null>(null);

  useEffect(() => {
    if (!uid) return;
    const current = createCacheSession(queryClient, uid);
    session.current = current;
    let cancelled = false;
    let stopSaving = () => {};
    // Nothing is restored once this user has signed out or been replaced, even if storage answers late.
    const stillWanted = () => {
      const now = getAuthState();
      return !cancelled && session.current === current && now.status === 'signedIn' && now.user.uid === uid;
    };
    void current.restore(stillWanted).then(() => {
      if (cancelled) return;
      stopSaving = current.startSaving();
      setRestoredUid(uid);
    });
    return () => {
      cancelled = true;
      stopSaving();
      current.stop();
      if (session.current === current) session.current = null;
      // The same user signing in again restores again.
      setRestoredUid((previous) => (previous === uid ? null : previous));
    };
  }, [queryClient, uid]);

  useEffect(
    () =>
      onSignedOut(async () => {
        // Another user may already be signed in (one account replaced by another): keep theirs.
        const now = getAuthState();
        const keepUid = now.status === 'signedIn' ? now.user.uid : null;
        // Stop saving first: emptying the client must not be saved, and a save still waiting must not land.
        if (session.current && session.current.uid !== keepUid) {
          session.current.stop();
          session.current = null;
        }
        queryClient.clear();
        forgetConfirmedEntries(queryClient);
        await deleteSavedCaches(keepUid);
      }),
    [queryClient],
  );

  const restoring = uid !== null && restoredUid !== uid;
  return (
    <QueryClientProvider client={queryClient}>
      <RestoringContext.Provider value={restoring}>{children}</RestoringContext.Provider>
    </QueryClientProvider>
  );
}
