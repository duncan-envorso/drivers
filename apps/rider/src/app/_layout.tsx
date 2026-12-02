import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { colors, fontFiles } from '@/components/ui';
import { AuthProvider } from '@/lib/auth';
import { LanguageProvider, useLang } from '@/lib/lang';

SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ fade: true, duration: 200 });

export default function RootLayout() {
  // The fonts ship inside the app, so this reads local files and downloads nothing.
  const [fontsLoaded, fontError] = useFonts(fontFiles);
  const fontsDone = fontsLoaded || !!fontError;
  return (
    <SafeAreaProvider>
      <LanguageProvider>
        <AuthProvider>{fontsDone && <Screens />}</AuthProvider>
      </LanguageProvider>
    </SafeAreaProvider>
  );
}

function Screens() {
  const { ready } = useLang();
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);
  if (!ready) return null;
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.sand }, animation: 'fade' }}>
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="(app)" />
      </Stack>
    </>
  );
}
