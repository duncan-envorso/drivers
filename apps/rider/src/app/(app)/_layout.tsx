import { Redirect, Stack } from 'expo-router';
import { useTheme } from '@/components/ui';
import { useAuth } from '@/lib/auth';

export default function AppLayout() {
  const { session, loading } = useAuth();
  const t = useTheme();
  if (!loading && !session) return <Redirect href="/sign-in" />;
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: t.surface },
        headerTintColor: t.text,
        contentStyle: { backgroundColor: t.bg },
      }}
    >
      <Stack.Screen name="home" options={{ title: 'Book a ride' }} />
      <Stack.Screen name="trip/[id]" options={{ title: 'Your trip', headerBackVisible: false, gestureEnabled: false }} />
    </Stack>
  );
}
