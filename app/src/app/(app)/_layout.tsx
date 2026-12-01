import { Tabs } from 'expo-router/js-tabs';
import { View } from 'react-native';

import { SignedInOnly } from '@/auth/guards';
import { AppNav } from '@/components/app-nav';
import { HouseholdGate } from '@/components/household-gate';
import { HouseholdNotice } from '@/components/household-notice';
import { OfflineScreenLayout } from '@/components/offline-banner';
import { useIsWideLayout } from '@/hooks/use-is-wide-layout';
import { useLeaveItemScreensOnHouseholdChange } from '@/household/navigation';
import { useOpenTappedReminders } from '@/push/taps';
import { useTheme } from '@/theme';

/**
 * The app shell: Pantry and Settings in a bottom tab bar on narrow windows, or a left
 * side nav on wide ones. Add item, Entry detail and Item settings live in the same navigator, so the
 * Android back button returns to Pantry (the first route). They have no nav item because
 * `AppNav` only renders `NAV_ITEMS`; `href: null` is not used because it stops the routes
 * from being opened directly by URL. Signed-out users are sent to /sign-in, and users
 * with no household to /onboarding. While offline, every screen has the offline banner
 * on top (beside the side nav on wide layouts).
 */
export default function AppLayout() {
  return (
    <SignedInOnly>
      <HouseholdGate needs="household">
        <Shell />
      </HouseholdGate>
    </SignedInOnly>
  );
}

function Shell() {
  const wide = useIsWideLayout();
  const theme = useTheme();
  useLeaveItemScreensOnHouseholdChange();
  useOpenTappedReminders();

  return (
    <View style={{ flex: 1 }}>
      <Tabs
        backBehavior="firstRoute"
        tabBar={(props) => <AppNav {...props} />}
        screenLayout={({ children }) => <OfflineScreenLayout>{children}</OfflineScreenLayout>}
        screenOptions={{
          headerShown: false,
          tabBarPosition: wide ? 'left' : 'bottom',
          sceneStyle: { backgroundColor: theme.colors.background },
        }}
      >
        <Tabs.Screen name="index" options={{ title: 'Pantry' }} />
        <Tabs.Screen name="settings" options={{ title: 'Settings' }} />
        <Tabs.Screen name="settings/household" options={{ title: 'Household' }} />
        <Tabs.Screen name="add" options={{ title: 'Add item' }} />
        <Tabs.Screen name="entries/[id]" options={{ title: 'Entry detail' }} />
        <Tabs.Screen name="items/[id]" options={{ title: 'Item settings' }} />
      </Tabs>
      <HouseholdNotice />
    </View>
  );
}
