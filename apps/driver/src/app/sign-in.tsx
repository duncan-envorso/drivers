import { LANGS, LANG_NAMES, normalisePhone } from '@drivers/shared';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, ScrollView, StyleSheet, View } from 'react-native';
import { Icon, Mark } from '@/components/brand';
import { LangSwitch } from '@/components/lang-switch';
import { Big, Body, Button, Choice, Display, ErrorText, Field, Heading, Hero, Notice, Screen, TopBar, colors } from '@/components/ui';
import { ApiError, completeWhatsAppSignIn, reviewSignIn, startWhatsAppSignIn, type StartResult } from '@/lib/api';
import { useCopy } from '@/lib/copy';
import { useLang } from '@/lib/lang';
import { supabase } from '@/lib/supabase';

const POLL_MS = 3000;
// The word drivers send before the code; riders send RIDE.
const PREFIX = 'DRIVE';

type Step = 'welcome' | 'phone' | 'waiting';

export default function SignIn() {
  const c = useCopy();
  const { lang, setLang, chosen } = useLang();
  const [step, setStep] = useState<Step>(chosen ? 'phone' : 'welcome');
  const [phone, setPhone] = useState('');
  const [pending, setPending] = useState<StartResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reviewCode, setReviewCode] = useState('');
  const polling = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = () => {
    if (polling.current) clearInterval(polling.current);
    polling.current = null;
  };
  useEffect(() => stopPolling, []);

  async function start() {
    setError(null);
    if (!normalisePhone(phone)) {
      setError(c.phoneInvalid);
      return;
    }
    setBusy(true);
    try {
      const result = await startWhatsAppSignIn(phone);
      setPending(result);
      setStep('waiting');
      // App Review numbers type a code instead of sending the WhatsApp message.
      if (result.review) return;
      await openWhatsApp(result);
      poll(result);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : c.somethingWrong);
    } finally {
      setBusy(false);
    }
  }

  async function openWhatsApp(result: StartResult) {
    try {
      await Linking.openURL(result.whatsappUrl);
    } catch {
      setError(c.noWhatsApp);
    }
  }

  async function signInWithReviewCode(result: StartResult) {
    setError(null);
    setBusy(true);
    try {
      const res = await reviewSignIn(result.verificationId, result.secret, reviewCode);
      if (res.status !== 'verified') throw new Error('not verified');
      const { error: sessionError } = await supabase.auth.setSession(res.session);
      if (sessionError) throw sessionError;
      router.replace('/home');
    } catch (e) {
      // Each code allows one try, so start again from the number.
      setPending(null);
      setReviewCode('');
      setStep('phone');
      setError(e instanceof ApiError ? e.message : c.somethingWrong);
    } finally {
      setBusy(false);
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
        setStep('phone');
        setError(e instanceof ApiError ? e.message : c.somethingWrong);
      }
    }, POLL_MS);
  }

  if (step === 'welcome') {
    return (
      <Screen bg={colors.chalk} edges={['bottom']}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }}>
          <Hero bg={colors.ink} style={styles.hero}>
            <Mark size={72} />
            <Display size={64} color={colors.chalk} style={styles.wordmark}>
              hamba
            </Display>
            <Heading size={20} color={colors.yellow}>
              {c.tagline}
            </Heading>
          </Hero>
          <View style={styles.pad}>
            <Body bold size={17}>
              {c.chooseLanguage}
            </Body>
            <View accessibilityRole="radiogroup" style={{ gap: 10 }}>
              {LANGS.map((l) => (
                <Choice
                  key={l}
                  label={LANG_NAMES[l]}
                  selected={lang === l}
                  onPress={() => setLang(l)}
                  style={styles.langChoice}
                />
              ))}
            </View>
          </View>
          <View style={styles.bottom}>
            <Button
              title={c.continue}
              variant="dark"
              onPress={() => {
                setLang(lang);
                setStep('phone');
              }}
            />
          </View>
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen bg={colors.chalk}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <TopBar
          onBack={
            step === 'waiting'
              ? () => {
                  stopPolling();
                  setPending(null);
                  setStep('phone');
                }
              : () => setStep('welcome')
          }
          backLabel={c.back}
          right={<LangSwitch />}
        />
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {step === 'phone' || !pending ? (
            <>
              <View style={styles.iconBox}>
                <Icon name="whatsapp" size={34} color={colors.ok} />
              </View>
              <Display size={34}>{c.phoneTitle}</Display>
              <Body size={18}>{c.phoneBody}</Body>
              <Field
                label={c.phoneLabel}
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                autoComplete="tel"
                textContentType="telephoneNumber"
                placeholder="082 123 4567"
                returnKeyType="go"
                onSubmitEditing={start}
                style={{ marginTop: 8 }}
              />
              <ErrorText>{error}</ErrorText>
              <View style={{ flex: 1 }} />
              <Button title={c.continueWhatsApp} icon="whatsapp" onPress={start} loading={busy} />
              <Body muted size={14} center>
                {c.legal}
              </Body>
            </>
          ) : pending.review ? (
            <>
              <Display size={34}>{c.reviewCodeLabel}</Display>
              <Field
                label={c.reviewCodeLabel}
                value={reviewCode}
                onChangeText={setReviewCode}
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                returnKeyType="go"
                onSubmitEditing={() => signInWithReviewCode(pending)}
              />
              <ErrorText>{error}</ErrorText>
              <View style={{ flex: 1 }} />
              <Button
                title={c.reviewSignIn}
                onPress={() => signInWithReviewCode(pending)}
                loading={busy}
                disabled={!reviewCode.trim()}
              />
            </>
          ) : (
            <>
              <View style={styles.iconBox}>
                <Icon name="whatsapp" size={34} color={colors.ok} />
              </View>
              <Display size={34}>{c.sendTitle}</Display>
              <Body size={18}>{c.sendBody(pending.phone)}</Body>
              <View style={styles.code} accessible accessibilityLabel={`${PREFIX} ${pending.code.split('').join(' ')}`}>
                <Big size={40} style={{ letterSpacing: 2 }}>
                  {PREFIX} {pending.code}
                </Big>
              </View>
              <View style={styles.waiting}>
                <ActivityIndicator color={colors.ok} />
                <View style={{ flex: 1 }}>
                  <Body bold color={colors.ok}>
                    {c.waiting}
                  </Body>
                  <Body muted size={14}>
                    {c.waitingHint}
                  </Body>
                </View>
              </View>
              <Notice tone="neutral" icon="shield">
                {c.neverPhone}
              </Notice>
              <ErrorText>{error}</ErrorText>
              <View style={{ flex: 1 }} />
              <Button title={c.openWhatsAppAgain} icon="whatsapp" onPress={() => openWhatsApp(pending)} />
              <Button
                title={c.differentNumber}
                variant="quiet"
                onPress={() => {
                  stopPolling();
                  setPending(null);
                  setStep('phone');
                }}
              />
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { paddingHorizontal: 28, paddingBottom: 32, gap: 16 },
  wordmark: { letterSpacing: -2.5, lineHeight: 60 },
  pad: { padding: 24, gap: 12 },
  langChoice: { justifyContent: 'space-between', paddingHorizontal: 18 },
  bottom: { marginTop: 'auto', padding: 24 },
  body: { flexGrow: 1, paddingHorizontal: 24, paddingBottom: 24, gap: 14 },
  iconBox: {
    width: 64,
    height: 64,
    borderRadius: 18,
    backgroundColor: colors.highlight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  code: {
    borderWidth: 3,
    borderColor: colors.ink,
    backgroundColor: colors.highlight,
    borderRadius: 16,
    paddingVertical: 16,
    alignItems: 'center',
  },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: 12 },
});
