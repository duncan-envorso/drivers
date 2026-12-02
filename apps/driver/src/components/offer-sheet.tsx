import { OFFER_SECONDS, formatDistance, formatRand, isDriverShare } from '@drivers/shared';
import { useEffect, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCopy, useErrorText } from '@/lib/copy';
import { useDispatch } from '@/lib/dispatch';
import { Big, Body, Button, ErrorText, Label, RouteSummary, colors, fonts } from './ui';

/** A new ride request, full screen over whatever the driver is on. */
export function OfferSheet() {
  const c = useCopy();
  const errorText = useErrorText();
  const { current, respond } = useDispatch();
  const offer = current?.offer ?? null;
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState<'accept' | 'decline' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!offer) return;
    setError(null);
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [offer]);

  if (!offer) return null;
  const left = Math.max(0, Math.ceil((new Date(offer.expires_at).getTime() - now) / 1000));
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

  const share = left / OFFER_SECONDS;
  return (
    <Modal animationType="fade" visible onRequestClose={() => answer(false)} statusBarTranslucent>
      <SafeAreaView style={styles.screen}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }}>
          <View style={styles.card}>
            <View style={styles.head}>
              <View style={{ flex: 1 }}>
                <Text style={styles.newRide}>{c.newRide}</Text>
                <Body bold size={16}>
                  {pool && riders.length > 1
                    ? `${c.sharedRide} · ${c.sharedRiders(riders.length)}`
                    : `${rider}${trip.passengers > 1 ? ` · ${c.people(trip.passengers)}` : ''}`}
                </Body>
              </View>
              <View
                style={[styles.timer, left <= 5 && { borderColor: colors.bad }]}
                accessibilityLabel={c.secondsLeft(left)}
                accessibilityLiveRegion={left <= 5 ? 'assertive' : 'none'}
              >
                <Text style={[styles.timerText, left <= 5 && { color: colors.bad }]}>{left}</Text>
              </View>
            </View>
            <View style={styles.bar}>
              <View style={[styles.barFill, { width: `${share * 100}%` }, left <= 5 && { backgroundColor: colors.bad }]} />
            </View>

            <View style={styles.body}>
              <View style={styles.fareRow}>
                <View>
                  <Label>{pool && riders.length > 1 ? c.sharedTotal : c.fareRiderPays}</Label>
                  <Big size={72}>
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
            </View>

            <View style={styles.buttons}>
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
                disabled={!!busy || left === 0}
                style={{ flex: 2 }}
              />
            </View>
          </View>
          <Body center size={14} color={colors.dune} style={{ padding: 16 }}>
            {c.skipFine}
          </Body>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.ink, paddingTop: 12 },
  card: { flexGrow: 1, marginHorizontal: 16, backgroundColor: colors.chalk, borderRadius: 24, overflow: 'hidden' },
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
  barFill: { height: '100%', backgroundColor: colors.ink },
  body: { padding: 20, gap: 16 },
  fareRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 },
  method: { backgroundColor: colors.sand, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 },
  divider: { height: 1, backgroundColor: colors.dune },
  buttons: { marginTop: 'auto', flexDirection: 'row', gap: 10, padding: 20 },
});
