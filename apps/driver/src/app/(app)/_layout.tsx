import { Redirect, Stack, router, usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { OfferSheet } from '@/components/offer-sheet';
import { colors } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { DispatchProvider, useDispatch } from '@/lib/dispatch';

export default function AppLayout() {
  const { session, loading } = useAuth();
  if (!loading && !session) return <Redirect href="/sign-in" />;
  return (
    <DispatchProvider>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.chalk }, animation: 'fade' }}>
        <Stack.Screen name="home" />
        <Stack.Screen name="profile" />
        <Stack.Screen name="document/[type]" />
        <Stack.Screen name="trip" />
      </Stack>
      <OfferSheet />
      <OpenTripWhenAccepted />
    </DispatchProvider>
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
