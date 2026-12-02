import { DRIVER_STATUS_TEXT, formatRand, type PaymentMethod } from '@drivers/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Badge, Body, Button, Card, ErrorText, Title, useTheme } from '@/components/ui';
import { useDispatch } from '@/lib/dispatch';
import { openDirections } from '@/lib/navigation';

export default function TripScreen() {
  const t = useTheme();
  const { current, advance, cancel, live } = useDispatch();
  const trip = current?.trip ?? null;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  }

  if (!trip) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <Title>No trip right now</Title>
        <Body muted>Stay online and new requests will pop up.</Body>
        <Button title="Back" onPress={() => router.replace('/home')} />
      </ScrollView>
    );
  }

  const target = trip.status === 'in_progress' ? trip.dropoff : trip.pickup;
  const complete = (paidBy: PaymentMethod) => run(paidBy, () => advance('completed', paidBy));

  function confirmCancel() {
    const noShow = trip!.status === 'arrived';
    Alert.alert(
      noShow ? 'Rider not here?' : 'Cancel this trip?',
      noShow
        ? 'The trip will be cancelled and the rider told you waited.'
        : 'We will look for another driver for the rider.',
      [
        { text: 'Keep the trip', style: 'cancel' },
        {
          text: noShow ? 'Cancel trip' : 'Hand it back',
          style: 'destructive',
          onPress: () => run('cancel', () => cancel(noShow ? 'Rider did not arrive' : undefined)),
        },
      ],
    );
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Title>{DRIVER_STATUS_TEXT[trip.status]}</Title>
      {!live && <Badge tone="warn">Weak connection: updates may be slow</Badge>}

      <Card style={{ marginTop: 12 }}>
        <View style={styles.row}>
          <Text style={[styles.fare, { color: t.text }]}>{formatRand(trip.fare_cents)}</Text>
          <Badge tone={trip.needs_card ? 'info' : 'neutral'}>{trip.needs_card ? 'Card' : 'Cash or card'}</Badge>
        </View>
        <Body muted>The rider pays you this directly at the end.</Body>
      </Card>

      <Card>
        <Body>
          <Text style={{ fontWeight: '700' }}>{trip.rider?.first_name ?? 'Rider'}</Text>
        </Body>
        <Body muted>
          {trip.status === 'in_progress' ? 'Drop-off' : 'Pickup'} in{' '}
          {trip.status === 'in_progress' ? trip.to_zone : trip.from_zone}
        </Body>
        {trip.status !== 'in_progress' && trip.pickup_note ? <Body>“{trip.pickup_note}”</Body> : null}
        {trip.status === 'in_progress' && trip.dropoff_note ? <Body>“{trip.dropoff_note}”</Body> : null}
        <View style={styles.buttons}>
          <View style={{ flex: 1 }}>
            <Button title="Google Maps" variant="secondary" onPress={() => openDirections(target, 'google')} />
          </View>
          <View style={{ flex: 1 }}>
            <Button title="Waze" variant="secondary" onPress={() => openDirections(target, 'waze')} />
          </View>
        </View>
      </Card>

      <ErrorText>{error}</ErrorText>

      {trip.status === 'accepted' && (
        <Button title="I've arrived" onPress={() => run('arrived', () => advance('arrived'))} loading={busy === 'arrived'} />
      )}
      {trip.status === 'arrived' && (
        <Button
          title="Rider is in, start trip"
          onPress={() => run('start', () => advance('in_progress'))}
          loading={busy === 'start'}
        />
      )}
      {trip.status === 'in_progress' && (
        <Card>
          <Body>At the drop-off, how did the rider pay?</Body>
          <Button title="Paid cash" onPress={() => complete('cash')} loading={busy === 'cash'} disabled={!!busy} />
          <Button title="Paid by card" onPress={() => complete('card')} loading={busy === 'card'} disabled={!!busy} />
        </Card>
      )}
      {(trip.status === 'accepted' || trip.status === 'arrived') && (
        <Button
          title={trip.status === 'arrived' ? 'Rider not here' : 'Cancel trip'}
          variant="secondary"
          onPress={confirmCancel}
          loading={busy === 'cancel'}
        />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 48 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  fare: { fontSize: 28, fontWeight: '800' },
  buttons: { flexDirection: 'row', gap: 8 },
});
