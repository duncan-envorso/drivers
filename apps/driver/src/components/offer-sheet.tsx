import { OFFER_SECONDS, formatDistance, formatRand, isDriverShare } from '@drivers/shared';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCopy, useErrorText } from '@/lib/copy';
import { useDispatch } from '@/lib/dispatch';
import { Big, Body, Button, ErrorText, Label, RouteSummary, colors, fonts, maxScale, useLayout } from './ui';

/** A new ride request, full screen over whatever the driver is on. */
export function OfferSheet() {
  const c = useCopy();
  const errorText = useErrorText();
  const { current, respond } = useDispatch();
  const offer = current?.offer ?? null;
  const [busy, setBusy] = useState<'accept' | 'decline' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const L = useLayout();

  // Only the countdown redraws every second; the rest of the sheet waits for
  // the offer to run out. Cheap phones stay smooth while the driver reads it.
  useEffect(() => {
    if (!offer) return;
    setError(null);
    setExpired(false);
    const id = setTimeout(() => setExpired(true), Math.max(0, new Date(offer.expires_at).getTime() - Date.now()));
    return () => clearTimeout(id);
  }, [offer]);

  if (!offer) return null;
  const trip = offer.trip;
  const rider = trip.rider?.first_name ?? c.rider;
  const pool = isDriverShare(trip.shared) ? trip.shared : null;
  const riders = pool?.riders.filter((r) => r.status === 'searching') ?? [];

  async function answer(accept: boolean) {
    setBusy(accept ? 'accept' : 'decline');
    setError(null);
    try {
      await respond(offer!.id, accept);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal animationType="fade" visible onRequestClose={() => answer(false)} statusBarTranslucent>
      <SafeAreaView style={styles.screen}>
        <View style={styles.card}>
          <View style={styles.head}>
            <View style={{ flex: 1 }}>
              <Text style={styles.newRide} maxFontSizeMultiplier={maxScale.display}>
                {c.newRide}
              </Text>
              <Body bold size={16}>
                {pool && riders.length > 1
                  ? `${c.sharedRide} · ${c.sharedRiders(riders.length)}`
                  : `${rider}${trip.passengers > 1 ? ` · ${c.people(trip.passengers)}` : ''}`}
              </Body>
            </View>
            <Timer expiresAt={offer.expires_at} />
          </View>
          <TimeBar key={offer.id} expiresAt={offer.expires_at} />

          {/* Only the details scroll: Skip and Accept stay on screen, even on a short phone. */}
          <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.body, L.narrow && { padding: 16 }]}>
            <View style={styles.fareRow}>
              <View style={{ flexShrink: 1, minWidth: '60%' }}>
                <Label>{pool && riders.length > 1 ? c.sharedTotal : c.fareRiderPays}</Label>
                <Big size={L.short ? 60 : 72}>
                  {formatRand(pool && riders.length > 1 ? riders.reduce((sum, r) => sum + r.fare_cents, 0) : trip.fare_cents)}
                </Big>
              </View>
              <View style={styles.method}>
                <Body bold size={17}>
                  {(pool ? riders.some((r) => r.needs_card) : trip.needs_card) ? c.card : c.cashOrCard}
                </Body>
              </View>
            </View>
            {pool && riders.length > 1 && (
              <View style={{ gap: 4 }}>
                <Body size={15}>{c.sharedOfferNote}</Body>
                {riders.map((r, i) => (
                  <Body key={r.trip_id} bold size={15}>
                    {c.stopN(i + 1)} {r.first_name} · {r.dropoff_note || r.to_zone} · {formatRand(r.fare_cents)}
                  </Body>
                ))}
              </View>
            )}
            <View style={styles.divider} />
            <RouteSummary
              fromLabel={c.pickUpFrom(formatDistance(offer.distance_m))}
              from={trip.from_zone}
              fromSub={trip.pickup_note}
              toLabel={c.dropOff(trip.distance_m ? formatDistance(trip.distance_m) : null)}
              to={trip.to_zone}
            />
            <ErrorText>{error}</ErrorText>
            {!L.short && (
              <Body center size={14} color={colors.stone}>
                {c.skipFine}
              </Body>
            )}
          </ScrollView>

          <View style={[styles.buttons, L.narrow && { padding: 16, paddingTop: 12 }]}>
            <Button
              title={c.skip}
              variant="outline"
              onPress={() => answer(false)}
              loading={busy === 'decline'}
              disabled={!!busy}
              style={{ flex: 1 }}
            />
            <Button
              title={c.accept}
              onPress={() => answer(true)}
              loading={busy === 'accept'}
              disabled={!!busy || expired}
              style={{ flex: 2 }}
            />
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

/** Seconds left, in a ring that turns red for the last five. */
function Timer({ expiresAt }: { expiresAt: string }) {
  const c = useCopy();
  const end = new Date(expiresAt).getTime();
  const secondsLeft = () => Math.max(0, Math.ceil((end - Date.now()) / 1000));
  const [left, setLeft] = useState(secondsLeft);
  useEffect(() => {
    setLeft(secondsLeft());
    // Tick on the second boundary, once a second.
    let id: ReturnType<typeof setTimeout>;
    const tick = () => {
      const n = secondsLeft();
      setLeft(n);
      if (n > 0) id = setTimeout(tick, ((end - Date.now()) % 1000) + 5);
    };
    id = setTimeout(tick, ((end - Date.now()) % 1000) + 5);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [end]);
  return (
    <View
      style={[styles.timer, left <= 5 && { borderColor: colors.bad }]}
      accessibilityLabel={c.secondsLeft(left)}
      accessibilityLiveRegion={left <= 5 ? 'assertive' : 'none'}
    >
      <Text style={[styles.timerText, left <= 5 && { color: colors.bad }]} maxFontSizeMultiplier={maxScale.fixed}>
        {left}
      </Text>
    </View>
  );
}

/** The bar under the header, running down on the UI thread: no redraws at all. */
function TimeBar({ expiresAt }: { expiresAt: string }) {
  const end = new Date(expiresAt).getTime();
  const startShare = Math.min(1, Math.max(0, (end - Date.now()) / (OFFER_SECONDS * 1000)));
  const scale = useRef(new Animated.Value(startShare)).current;
  const [urgent, setUrgent] = useState(end - Date.now() <= 5000);
  useEffect(() => {
    const ms = Math.max(0, end - Date.now());
    const run = Animated.timing(scale, { toValue: 0, duration: ms, easing: Easing.linear, useNativeDriver: true });
    run.start();
    const id = setTimeout(() => setUrgent(true), Math.max(0, ms - 5000));
    return () => {
      run.stop();
      clearTimeout(id);
    };
  }, [end, scale]);
  return (
    <View style={styles.bar}>
      <Animated.View
        style={[
          styles.barFill,
          { transform: [{ scaleX: scale }] },
          urgent && { backgroundColor: colors.bad },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink, paddingTop: 12 },
  card: { flex: 1, marginHorizontal: 12, marginBottom: 12, backgroundColor: colors.chalk, borderRadius: 24, overflow: 'hidden' },
  head: {
    backgroundColor: colors.yellow,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 18,
    gap: 12,
  },
  newRide: { fontFamily: fonts.display, fontSize: 26, color: colors.ink },
  timer: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 6,
    borderColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timerText: { fontFamily: fonts.display, fontSize: 22, color: colors.ink },
  bar: { height: 8, backgroundColor: colors.dune },
  barFill: { height: '100%', width: '100%', backgroundColor: colors.ink, transformOrigin: 'left' },
  body: { padding: 20, gap: 16 },
  fareRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 },
  method: { backgroundColor: colors.sand, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  divider: { height: 1, backgroundColor: colors.dune },
  buttons: { flexDirection: 'row', gap: 10, padding: 20, borderTopWidth: 1, borderColor: colors.dune },
});
