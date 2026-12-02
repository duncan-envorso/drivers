import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { normalisePhone } from '@drivers/shared';
import { Body, Button, Card, ErrorText, Field, Title, useTheme } from '@/components/ui';
import { ApiError, completeWhatsAppSignIn, startWhatsAppSignIn, type StartResult } from '@/lib/api';
import { supabase } from '@/lib/supabase';

const POLL_MS = 3000;

export default function SignIn() {
  const t = useTheme();
  const [phone, setPhone] = useState('');
  const [pending, setPending] = useState<StartResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const polling = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = () => {
    if (polling.current) clearInterval(polling.current);
    polling.current = null;
  };
  useEffect(() => stopPolling, []);

  async function start() {
    setError(null);
    if (!normalisePhone(phone)) {
      setError('Enter your cellphone number, for example 082 123 4567.');
      return;
    }
    setBusy(true);
    try {
      const result = await startWhatsAppSignIn(phone);
      setPending(result);
      await openWhatsApp(result);
      poll(result);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function openWhatsApp(result: StartResult) {
    try {
      await Linking.openURL(result.whatsappUrl);
    } catch {
      setError('Could not open WhatsApp. Is it installed on this phone?');
    }
  }

  function poll(result: StartResult) {
    stopPolling();
    polling.current = setInterval(async () => {
      try {
        const res = await completeWhatsAppSignIn(result.verificationId, result.secret);
        if (res.status === 'verified') {
          stopPolling();
          const { error: sessionError } = await supabase.auth.setSession(res.session);
          if (sessionError) throw sessionError;
          router.replace('/home');
        }
      } catch (e) {
        if (e instanceof ApiError && e.code === 'offline') return; // keep trying
        stopPolling();
        setPending(null);
        setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      }
    }, POLL_MS);
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <Title>Drive with us</Title>
          <Body muted style={{ marginBottom: 16 }}>
            We confirm your number with WhatsApp, so you don&apos;t pay for an SMS.
          </Body>

          {!pending ? (
            <Card>
              <Field
                label="Your WhatsApp number"
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                placeholder="082 123 4567"
                returnKeyType="go"
                onSubmitEditing={start}
              />
              <ErrorText>{error}</ErrorText>
              <Button title="Continue with WhatsApp" onPress={start} loading={busy} />
            </Card>
          ) : (
            <Card>
              <Body>WhatsApp should have opened with this message ready:</Body>
              <View style={[styles.code, { backgroundColor: t.bg, borderColor: t.border }]}>
                <Text style={[styles.codeText, { color: t.text }]} selectable>
                  DRIVE {pending.code}
                </Text>
              </View>
              <Body muted>
                Tap send in WhatsApp from {pending.phone}, then come back here. We&apos;ll sign you in
                automatically.
              </Body>
              <ErrorText>{error}</ErrorText>
              <Button title="Open WhatsApp again" onPress={() => openWhatsApp(pending)} />
              <Button
                title="Use a different number"
                variant="secondary"
                onPress={() => {
                  stopPolling();
                  setPending(null);
                }}
              />
            </Card>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingTop: 48 },
  code: { borderWidth: 1, borderRadius: 10, padding: 16, marginVertical: 12, alignItems: 'center' },
  codeText: { fontSize: 26, fontWeight: '700', letterSpacing: 2, fontVariant: ['tabular-nums'] },
});
