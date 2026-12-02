import { OFFER_SECONDS, formatDistance, formatRand } from '@drivers/shared';
import { useEffect, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { Badge, Body, Button, ErrorText, useTheme } from '@/components/ui';
import { useDispatch } from '@/lib/dispatch';

/** Shows a new trip request over whatever screen the driver is on. */
export function OfferSheet() {
  const t = useTheme();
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

  async function answer(accept: boolean) {
    setBusy(accept ? 'accept' : 'decline');
    setError(null);
    try {
      await respond(offer!.id, accept);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal transparent animationType="slide" visible onRequestClose={() => answer(false)}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: t.surface, borderColor: t.border }]}>
          <View style={styles.row}>
            <Text style={[styles.title, { color: t.text }]}>New trip request</Text>
            <Text style={[styles.timer, { color: left <= 5 ? t.bad : t.muted }]} accessibilityLabel={`${left} seconds left`}>
              {left}s
            </Text>
          </View>
          <View style={[styles.bar, { backgroundColor: t.border }]}>
            <View style={{ width: `${(left / OFFER_SECONDS) * 100}%`, height: '100%', backgroundColor: t.accent }} />
          </View>

          <Text style={[styles.fare, { color: t.text }]}>{formatRand(trip.fare_cents)}</Text>
          <Body>
            {trip.from_zone} → {trip.to_zone}
            {trip.distance_m ? ` · ${formatDistance(trip.distance_m)} trip` : ''}
            {trip.passengers > 1 ? ` · ${trip.passengers} people` : ''}
          </Body>
          <Body muted>
            Pickup {formatDistance(offer.distance_m)} away
            {trip.pickup_note ? `: ${trip.pickup_note}` : ''}
          </Body>
          <View style={{ marginTop: 8 }}>
            <Badge tone={trip.needs_card ? 'info' : 'neutral'}>
              {trip.needs_card ? 'Rider pays by card' : 'Rider pays cash or card'}
            </Badge>
          </View>

          <ErrorText>{error}</ErrorText>
          <Button title="Accept" onPress={() => answer(true)} loading={busy === 'accept'} disabled={!!busy || left === 0} />
          <Button title="Decline" variant="secondary" onPress={() => answer(false)} loading={busy === 'decline'} disabled={!!busy} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { borderTopLeftRadius: 16, borderTopRightRadius: 16, borderWidth: 1, padding: 20, paddingBottom: 36 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 20, fontWeight: '700' },
  timer: { fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  bar: { height: 6, borderRadius: 3, overflow: 'hidden', marginVertical: 12 },
  fare: { fontSize: 32, fontWeight: '800', marginBottom: 4 },
});
