import { clockTime, complianceMessage, documentText, driverStatusText, formatRand } from '@drivers/shared';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon, Wordmark } from '@/components/brand';
import { LangSwitch } from '@/components/lang-switch';
import { SosButton } from '@/components/sos';
import {
  Badge,
  Big,
  Body,
  Button,
  Card,
  Display,
  ErrorText,
  Heading,
  Label,
  Notice,
  Plate,
  RowButton,
  Screen,
  Stepper,
  colors,
  fonts,
  maxScale,
  useLayout,
  type Tone,
} from '@/components/ui';
import { useCopy, useErrorText } from '@/lib/copy';
import { useDispatch } from '@/lib/dispatch';
import { setOnline, todayStats, useDriver } from '@/lib/driver';
import { stateLabel } from '@/lib/labels';
import { useLang } from '@/lib/lang';
import { supabase } from '@/lib/supabase';

/** Filling the car at a hotspot: the offer to start, or the car being filled. */
function FillCard() {
  const c = useCopy();
  const errorText = useErrorText();
  const { current, startFill, leaveNow, stopFill } = useDispatch();
  const fill = current?.fill ?? null;
  const hotspot = current?.hotspot ?? null;
  const [seats, setSeats] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (fill) {
    return (
      <Card tint={colors.highlight} style={{ gap: 10 }}>
        <Heading size={20}>{c.fillingAt(fill.hotspot)}</Heading>
        <Big size={32}>{c.seatsBooked(fill.seats_used, fill.seats)}</Big>
        <Body>{fill.leave_by ? c.leavesAt(clockTime(fill.leave_by)) : c.nobodyYet(clockTime(fill.fill_until))}</Body>
        {fill.riders.map((r, i) => (
          <Body key={i} size={15}>
            {r.first_name}
            {r.passengers > 1 ? ` +${r.passengers - 1}` : ''} → {r.to_zone} · {formatRand(r.fare_cents)}
          </Body>
        ))}
        {fill.riders.length > 0 && <Body bold>{c.fillTotal(formatRand(fill.total_cents))}</Body>}
        <Body muted size={14}>
          {c.noOffersWhileFilling}
        </Body>
        <ErrorText>{error}</ErrorText>
        {fill.seats_used > 0 ? (
          <Button title={c.leaveNow} variant="dark" onPress={() => run(leaveNow)} loading={busy} />
        ) : (
          <Button title={c.stopFilling} variant="outline" onPress={() => run(stopFill)} loading={busy} />
        )}
      </Card>
    );
  }
  if (!hotspot) return null;
  const n = seats ?? hotspot.default_seats;
  return (
    <Card tint={colors.highlight} style={{ gap: 10 }}>
      <Heading size={20}>{c.atHotspot(hotspot.name)}</Heading>
      <Body>{c.fillBody}</Body>
      <View style={styles.between}>
        <Body bold style={{ flex: 1 }}>
          {c.seatsToFill}
        </Body>
        <Stepper
          value={n}
          min={1}
          max={hotspot.max_seats}
          onChange={setSeats}
          lessLabel={c.fewerSeats}
          moreLabel={c.moreSeats}
        />
      </View>
      <ErrorText>{error}</ErrorText>
      <Button title={c.fillMyCar} variant="dark" onPress={() => run(() => startFill(n))} loading={busy} />
    </Card>
  );
}

const STATUS_TONE: Record<string, Tone> = {
  approved: 'ok',
  pending_review: 'info',
  incomplete: 'warn',
  expired: 'bad',
};

export default function Home() {
  const c = useCopy();
  const { lang } = useLang();
  const errorText = useErrorText();
  const { data, error, loading, reload, setData } = useDriver();
  const [toggling, setToggling] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [stats, setStats] = useState<{ rides: number; earnedCents: number } | null>(null);
  const dispatch = useDispatch();
  const L = useLayout();
  // The big round button: smaller on small screens, a little bigger for big text.
  const bigSize = Math.min(L.width - 2 * L.gutter, Math.max(L.shrink(236), L.bigText ? 216 : 0));
  const isOnline = data?.driver.is_online ?? false;
  const { setOnline: setDispatchOnline } = dispatch;
  const driverId = data?.driver.user_id ?? null;

  // Location sharing and offers run while the driver is online.
  useEffect(() => setDispatchOnline(isOnline), [isOnline, setDispatchOnline]);

  useFocusEffect(
    useCallback(() => {
      if (driverId) todayStats(driverId).then(setStats).catch(() => {});
    }, [driverId]),
  );

  if (!data) {
    return (
      <Screen bg={colors.chalk}>
        <View style={styles.center}>
          {error ? (
            <>
              <ErrorText>{c.couldNotLoad}</ErrorText>
              <Button title={c.tryAgain} onPress={reload} />
            </>
          ) : (
            <ActivityIndicator color={colors.ink} size="large" />
          )}
        </View>
      </Screen>
    );
  }

  const { driver, documents, vehicle, fullName } = data;
  const canGoOnline = driver.compliance_status === 'approved';
  const done = documents.filter((d) => ['approved', 'expiring'].includes(d.state.kind)).length;
  const first = fullName?.split(' ')[0] ?? null;
  const morning = new Date().getHours() < 12;
  const statusText: Record<string, string> = {
    approved: c.statusApproved,
    pending_review: c.statusPending,
    incomplete: c.statusIncomplete,
    expired: c.statusExpired,
  };
  const locationText =
    dispatch.locationError === 'denied'
      ? c.locationDenied
      : dispatch.locationError === 'gps'
        ? c.locationGps
        : dispatch.locationError
          ? c.locationFailed
          : null;

  async function toggle() {
    setToggling(true);
    setToggleError(null);
    try {
      const updated = await setOnline(!driver.is_online);
      setData((d) => (d ? { ...d, driver: updated } : d));
    } catch (e) {
      setToggleError(errorText(e));
      reload();
    } finally {
      setToggling(false);
    }
  }

  const trip = dispatch.current?.trip ?? null;
  const blocked = !canGoOnline && !driver.is_online;

  return (
    <Screen bg={colors.chalk}>
      <View style={[styles.header, { paddingHorizontal: L.gutter }]}>
        <Wordmark size={24} tag={c.driverTag} />
        <SosButton />
      </View>
      <ScrollView
        contentContainerStyle={[styles.page, { padding: L.gutter }]}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} colors={[colors.ink]} />}
      >
        <View style={styles.statusRow}>
          <View style={[styles.statusDot, { backgroundColor: isOnline ? colors.ok : colors.stone }]} />
          <Body bold size={17}>
            {isOnline ? c.online : c.offline}
          </Body>
        </View>
        <Display size={L.short ? 26 : 30}>{morning ? c.greeting(first) : c.greetingAfternoon(first)}</Display>

        <View style={styles.bigWrap}>
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: isOnline, disabled: blocked || toggling, busy: toggling }}
            accessibilityLabel={isOnline ? c.goOfflineSub : c.goOnlineSub}
            disabled={blocked || toggling}
            onPress={toggle}
            style={({ pressed }) => [
              styles.big,
              { width: bigSize, height: bigSize, borderRadius: bigSize / 2 },
              isOnline ? styles.bigOnline : styles.bigOffline,
              blocked && styles.bigBlocked,
              pressed && { transform: [{ translateY: 4 }], borderBottomWidth: 6 },
            ]}
          >
            {toggling ? (
              <ActivityIndicator size="large" color={isOnline ? colors.yellow : colors.ink} />
            ) : (
              <>
                <Icon name="power" size={Math.round(bigSize * 0.18)} strokeWidth={2.8} color={isOnline ? colors.yellow : colors.ink} />
                <Text
                  style={[styles.bigText, { color: isOnline ? colors.yellow : colors.ink }]}
                  maxFontSizeMultiplier={maxScale.number}
                  numberOfLines={2}
                  adjustsFontSizeToFit
                >
                  {isOnline ? c.goOffline : c.goOnline}
                </Text>
                <Text
                  style={[styles.bigSub, { color: isOnline ? colors.chalk : colors.ink }]}
                  maxFontSizeMultiplier={maxScale.button}
                  numberOfLines={2}
                >
                  {isOnline ? c.goOfflineSub : c.goOnlineSub}
                </Text>
              </>
            )}
          </Pressable>
        </View>

        {blocked ? (
          <Notice tone={STATUS_TONE[driver.compliance_status] ?? 'warn'}>{complianceMessage(driver.compliance_status, lang)}</Notice>
        ) : (
          <Body center color={colors.ink2}>
            {isOnline ? c.onlineWaiting : c.ridersPayYou}
          </Body>
        )}
        <ErrorText>{toggleError}</ErrorText>
        <ErrorText>{isOnline ? locationText : null}</ErrorText>

        {isOnline && !trip && <FillCard />}

        {trip && (
          <RowButton
            title={driverStatusText(trip.status, lang)}
            subtitle={`${trip.from_zone} → ${trip.to_zone} · ${formatRand(trip.fare_cents)}`}
            onPress={() => router.push('/trip')}
            left={<Icon name="car" size={26} />}
            style={{ borderColor: colors.ink }}
          />
        )}

        <View style={[styles.stats, L.bigText && L.narrow && { flexDirection: 'column' }]}>
          <Card tint={colors.sand} style={{ flex: 1 }}>
            <Label>{c.ridesToday}</Label>
            <Big size={30}>{stats ? String(stats.rides) : '–'}</Big>
          </Card>
          <Card tint={colors.sand} style={{ flex: 1 }}>
            <Label>{c.earnedToday}</Label>
            <Big size={30}>{stats ? formatRand(stats.earnedCents) : '–'}</Big>
          </Card>
        </View>

        {vehicle && fullName ? (
          <Card border="soft" style={{ gap: 8 }}>
            <View style={styles.between}>
              <Body bold size={17} style={{ flexShrink: 1 }}>
                {[vehicle.colour, vehicle.make, vehicle.model].filter(Boolean).join(' ')}
              </Body>
              <Plate size={18}>{vehicle.registration}</Plate>
            </View>
            <Badge tone={STATUS_TONE[driver.compliance_status] ?? 'neutral'}>{statusText[driver.compliance_status]}</Badge>
          </Card>
        ) : (
          <Card tint={colors.highlight} style={{ gap: 12 }}>
            <Body>{c.addDetails}</Body>
            <Button title={c.addDetailsButton} variant="dark" size="medium" onPress={() => router.push('/profile')} />
          </Card>
        )}

        <View style={styles.between}>
          <Heading size={18}>{c.documents}</Heading>
          <Body muted size={14}>
            {c.approvedCount(done, documents.length)}
          </Body>
        </View>
        {documents.map(({ type, state }) => {
          const label = stateLabel(state, c);
          return (
            <Pressable
              key={type}
              accessibilityRole="button"
              accessibilityLabel={`${documentText(type, lang).label}, ${label.text}`}
              onPress={() => router.push({ pathname: '/document/[type]', params: { type } })}
              style={({ pressed }) => [styles.doc, pressed && { opacity: 0.8 }]}
            >
              <View style={{ flex: 1, gap: 6 }}>
                <Body bold>{documentText(type, lang).label}</Body>
                <Badge tone={label.tone}>{label.text}</Badge>
                {state.kind === 'rejected' && <Body muted size={14}>{state.reason}</Body>}
              </View>
              <Icon name="chevron" size={22} color={colors.stone} />
            </Pressable>
          );
        })}

        <View style={styles.between}>
          <Body bold>{c.language}</Body>
          <LangSwitch />
        </View>
        {vehicle && fullName && (
          <Button title={c.editDetails} icon="user" variant="outline" size="medium" onPress={() => router.push('/profile')} />
        )}
        <Button title={c.signOut} icon="signOut" variant="quiet" onPress={() => supabase.auth.signOut()} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, gap: 12 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 2,
    borderColor: colors.ink,
  },
  page: { padding: 20, paddingBottom: 40, gap: 14 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusDot: { width: 12, height: 12, borderRadius: 6 },
  bigWrap: { alignItems: 'center', paddingVertical: 14 },
  big: {
    paddingHorizontal: 16,
    borderWidth: 6,
    borderBottomWidth: 14,
    borderColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  bigOffline: { backgroundColor: colors.yellow },
  bigOnline: { backgroundColor: colors.ink },
  bigBlocked: { backgroundColor: colors.dune, opacity: 0.7 },
  bigText: { fontFamily: fonts.display, fontSize: 30, lineHeight: 32, textAlign: 'center' },
  bigSub: { fontFamily: fonts.bold, fontSize: 15 },
  stats: { flexDirection: 'row', gap: 10 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' },
  doc: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.chalk,
    borderWidth: 2,
    borderColor: colors.dune,
    borderRadius: 16,
    padding: 14,
  },
});
