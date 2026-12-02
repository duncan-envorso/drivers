import { Redirect, Stack, router, usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { OfferSheet } from '@/components/offer-sheet';
import { useTheme } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { DispatchProvider, useDispatch } from '@/lib/dispatch';

export default function AppLayout() {
  const { session, loading } = useAuth();
  if (!loading && !session) return <Redirect href="/sign-in" />;
  return (
    <DispatchProvider>
      <Screens />
      <OfferSheet />
      <OpenTripWhenAccepted />
    </DispatchProvider>
  );
}

function Screens() {
  const t = useTheme();
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: t.surface },
        headerTintColor: t.text,
        contentStyle: { backgroundColor: t.bg },
      }}
    >
      <Stack.Screen name="home" options={{ title: 'Driver' }} />
      <Stack.Screen name="profile" options={{ title: 'Your details' }} />
      <Stack.Screen name="document/[type]" options={{ title: 'Document' }} />
      <Stack.Screen name="trip" options={{ title: 'Trip' }} />
    </Stack>
  );
}

/** Jumps to the trip screen when the driver accepts a request. */
function OpenTripWhenAccepted() {
  const { current } = useDispatch();
  const pathname = usePathname();
  const shownFor = useRef<string | null>(null);
  const tripId = current?.trip?.id ?? null;
  useEffect(() => {
    if (tripId && shownFor.current !== tripId && pathname !== '/trip') {
      shownFor.current = tripId;
      router.push('/trip');
    }
  }, [tripId, pathname]);
  return null;
}
