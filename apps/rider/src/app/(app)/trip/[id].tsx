import {
  RIDER_STATUS_TEXT,
  SEARCH_MINUTES,
  etaMinutes,
  formatDistance,
  formatRand,
  isActiveTrip,
  type Trip,
} from '@drivers/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { TripMap } from '@/components/trip-map';
import { Badge, Body, Button, Card, ErrorText, Title, useTheme } from '@/components/ui';
import { cancelTrip, useTrip } from '@/lib/trips';

export default function TripScreen() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { trip, setTrip, driverPosition, live, error } = useTrip(id ?? null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const status = trip?.status;
  const markers = useMemo(() => {
    if (!trip) return {};
    const driver = status === 'accepted' || status === 'arrived' || status === 'in_progress' ? driverPosition : null;
    return {
      pickup: status === 'in_progress' ? null : trip.pickup,
      dropoff: trip.dropoff,
      driver,
    };
  }, [trip, status, driverPosition]);

  if (!trip) {
    return (
      <View style={styles.center}>
        {error ? <ErrorText>{error}</ErrorText> : <ActivityIndicator />}
        {error && <Button title="Back" onPress={() => router.replace('/home')} />}
      </View>
    );
  }

  const canCancel = trip.status === 'searching' || trip.status === 'accepted' || trip.status === 'arrived';
  const eta =
    trip.status === 'accepted' && driverPosition ? etaMinutes(driverPosition, trip.pickup) : null;

  function confirmCancel() {
    Alert.alert('Cancel your ride?', trip!.driver ? 'Your driver is already on the way.' : undefined, [
      { text: 'Keep my ride', style: 'cancel' },
      {
        text: 'Cancel ride',
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          setActionError(null);
          try {
            setTrip(await cancelTrip(trip!.id));
          } catch (e) {
            setActionError(e instanceof Error ? e.message : 'Could not cancel.');
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Title>{RIDER_STATUS_TEXT[trip.status]}</Title>
      <Subtitle trip={trip} eta={eta} />
      {isActiveTrip(trip.status) && trip.status !== 'searching' && !live && (
        <Badge tone="warn">Weak connection: the car's position may lag</Badge>
      )}

      {isActiveTrip(trip.status) && (
        <TripMap
          markers={markers}
          fitKey={`${trip.status}:${markers.driver ? 'driver' : 'none'}`}
          style={styles.map}
        />
      )}

      {trip.driver && isActiveTrip(trip.status) && (
        <Card style={{ marginTop: 12 }}>
          <Text style={[styles.driverName, { color: t.text }]}>{trip.driver.first_name}</Text>
          {trip.driver.vehicle && (
            <>
              <Body>
                {[trip.driver.vehicle.colour, trip.driver.vehicle.make, trip.driver.vehicle.model]
                  .filter(Boolean)
                  .join(' ')}
              </Body>
              <View style={[styles.plate, { borderColor: t.text }]}>
                <Text style={[styles.plateText, { color: t.text }]}>{trip.driver.vehicle.registration}</Text>
              </View>
            </>
          )}
          <Body muted>Check the number plate before you get in.</Body>
        </Card>
      )}

      <Card style={isActiveTrip(trip.status) ? undefined : { marginTop: 12 }}>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Body>
              {trip.from_zone} → {trip.to_zone}
              {trip.distance_m ? ` · ${formatDistance(trip.distance_m)}` : ''}
              {trip.passengers > 1 ? ` · ${trip.passengers} people` : ''}
            </Body>
            <Body muted>
              {trip.status === 'completed'
                ? `Paid by ${trip.paid_by}`
                : trip.needs_card
                  ? 'Pay the driver by card'
                  : 'Pay the driver in cash or by card'}
            </Body>
          </View>
          <Text style={[styles.fare, { color: t.text }]}>{formatRand(trip.fare_cents)}</Text>
        </View>
      </Card>

      <ErrorText>{actionError}</ErrorText>

      {canCancel && (
        <Button title="Cancel ride" variant="secondary" onPress={confirmCancel} loading={busy} />
      )}
      {!isActiveTrip(trip.status) && (
        <Button
          title={trip.status === 'completed' ? 'Done' : 'Book again'}
          onPress={() => router.replace('/home')}
        />
      )}
    </ScrollView>
  );
}

function Subtitle({ trip, eta }: { trip: Trip; eta: number | null }) {
  switch (trip.status) {
    case 'searching':
      return (
        <View style={styles.searching}>
          <ActivityIndicator />
          <Body muted>Asking the nearest drivers one at a time. This can take a few minutes.</Body>
        </View>
      );
    case 'accepted':
      return <Body muted>{eta ? `About ${eta} min away` : 'On the way to you'}</Body>;
    case 'arrived':
      return <Body muted>Your driver is waiting at the pickup.</Body>;
    case 'in_progress':
      return <Body muted>Enjoy the ride.</Body>;
    case 'completed':
      return <Body muted>Pay your driver {formatRand(trip.fare_cents)} if you haven&apos;t yet. Thanks for riding.</Body>;
    case 'cancelled':
      return (
        <Body muted>
          {trip.cancelled_by_rider ? 'You cancelled this ride.' : trip.cancel_reason || 'The driver cancelled.'}
        </Body>
      );
    case 'no_drivers':
      return (
        <Body muted>
          Nobody nearby could take your ride within {SEARCH_MINUTES} minutes. Try again shortly.
        </Body>
      );
  }
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 48 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 },
  map: { height: 320, marginTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  fare: { fontSize: 26, fontWeight: '800' },
  driverName: { fontSize: 20, fontWeight: '700', marginBottom: 2 },
  plate: { alignSelf: 'flex-start', borderWidth: 2, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 2, marginVertical: 8 },
  plateText: { fontSize: 18, fontWeight: '800', letterSpacing: 1 },
  searching: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
});
