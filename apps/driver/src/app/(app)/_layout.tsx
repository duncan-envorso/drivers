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
      <Stack.Screen name="home" options={{ title: 'Driver' }} />
      <Stack.Screen name="profile" options={{ title: 'Your details' }} />
      <Stack.Screen name="document/[type]" options={{ title: 'Document' }} />
    </Stack>
  );
}
