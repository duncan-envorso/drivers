import { Redirect, Stack } from 'expo-router';
import { colors } from '@/components/ui';
import { useAuth } from '@/lib/auth';

export default function AppLayout() {
  const { session, loading } = useAuth();
  if (!loading && !session) return <Redirect href="/sign-in" />;
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.sand }, animation: 'fade' }}>
      <Stack.Screen name="home" />
      <Stack.Screen name="trip/[id]" options={{ gestureEnabled: false }} />
    </Stack>
  );
}
