// The offline banner of the signed-in shell: "You're offline. Showing your
// pantry as of 2h ago." above every screen while the device is offline. The
// age is when the current household's pantry was last fetched (it may come
// from the saved cache), so the user knows how old the expiry chips and counts
// are. Nothing is rendered while online.

import Feather from '@expo/vector-icons/Feather';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { OFFLINE_PANTRY_MESSAGE, useIsOnline } from '@/api/online';
import { queryKeys } from '@/api/query-keys';
import { useIsWideLayout } from '@/hooks/use-is-wide-layout';
import { useNow } from '@/hooks/use-now';
import { useCurrentHousehold } from '@/household/current-household';
import { relativeTime } from '@/pantry/format';
import { useTheme, useThemedStyles, type Theme } from '@/theme';

/** The banner's text for a pantry fetched at `fetchedAt` (ms), or never (null). */
export function offlineBannerText(fetchedAt: number | null, now: Date): string {
  if (fetchedAt === null) return OFFLINE_PANTRY_MESSAGE;
  return `You're offline. Showing your pantry as of ${relativeTime(new Date(fetchedAt), now)}.`;
}

/** When the household's pantry was last fetched (ms since the epoch), or null when it is not cached. */
function usePantryFetchedAt(householdId: string): number | null {
  const queryClient = useQueryClient();
  const subscribe = useCallback((callback: () => void) => queryClient.getQueryCache().subscribe(callback), [queryClient]);
  const getSnapshot = useCallback(() => {
    const state = queryClient.getQueryState(queryKeys.households.pantry(householdId));
    return state && state.data !== undefined && state.dataUpdatedAt > 0 ? state.dataUpdatedAt : null;
  }, [queryClient, householdId]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Wraps one screen of the shell: the banner on top while offline, then the
 * screen. The banner takes the top safe-area inset, so the screen below it is
 * told there is none. The tree is the same online and offline, so a screen
 * never remounts (and loses what was typed) when the connection changes.
 */
export function OfflineScreenLayout({ children }: { children: ReactNode }) {
  const online = useIsOnline();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1 }}>
      {online ? null : <OfflineBanner />}
      <SafeAreaInsetsContext.Provider value={online ? insets : { ...insets, top: 0 }}>
        {children}
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

/** The banner itself. Only rendered while offline (see `OfflineScreenLayout`). */
export function OfflineBanner() {
  const styles = useThemedStyles(createStyles);
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const wide = useIsWideLayout();
  const household = useCurrentHousehold();
  const fetchedAt = usePantryFetchedAt(household.id);
  const now = useNow();

  return (
    <View
      testID="offline-banner"
      style={[
        styles.banner,
        {
          paddingTop: insets.top + styles.banner.paddingVertical,
          // The side nav covers the left edge on wide layouts.
          paddingLeft: (wide ? 0 : insets.left) + styles.banner.paddingHorizontal,
          paddingRight: insets.right + styles.banner.paddingHorizontal,
        },
      ]}
    >
      <Feather name="wifi-off" size={16} color={colors.expiringSoon} aria-hidden accessible={false} />
      <Text role="status" aria-live="polite" style={styles.text}>
        {offlineBannerText(fetchedAt, now)}
      </Text>
    </View>
  );
}

function createStyles(theme: Theme) {
  return {
    banner: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: theme.spacing.sm,
      paddingVertical: theme.spacing.sm,
      paddingHorizontal: theme.spacing.lg,
      backgroundColor: theme.colors.expiringSubtle,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.border,
    },
    text: {
      ...theme.typography.caption,
      flex: 1,
      color: theme.colors.text,
    },
  };
}
