import { driverStatusText, formatRand, isDriverShare, nameList, type DriverShareStop, type PaymentMethod } from '@drivers/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { SosButton } from '@/components/sos';
import {
  Avatar,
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
  Hero,
  Screen,
  Pair,
  colors,
  useLayout,
} from '@/components/ui';
import { useCopy, useErrorText } from '@/lib/copy';
import { useDispatch } from '@/lib/dispatch';
import { useLang } from '@/lib/lang';
import { openDirections } from '@/lib/navigation';

export default function TripScreen() {
  const c = useCopy();
  const L = useLayout();
  const pad = { paddingHorizontal: L.gutter };
  const { lang } = useLang();
  const errorText = useErrorText();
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
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  if (!trip) {
    return (
      <Screen bg={colors.chalk}>
        <View style={styles.center}>
          <Display size={30} center>
            {c.noTrip}
          </Display>
          <Body center muted>
            {c.noTripBody}
          </Body>
          <Button title={c.back} variant="dark" onPress={() => router.replace('/home')} style={{ alignSelf: 'stretch' }} />
        </View>
      </Screen>
    );
  }

  const share = isDriverShare(trip.shared) ? trip.shared : null;
  // On a shared ride: everyone still to drop off, in order.
  const aboard = share ? share.riders.filter((r) => ['accepted', 'arrived', 'in_progress'].includes(r.status)) : [];
  const stops = share ? share.riders.filter((r) => r.status !== 'cancelled') : [];
  const rider = trip.rider?.first_name ?? c.rider;
  const fare = formatRand(trip.fare_cents);
  const method = trip.needs_card ? c.methodCard : c.methodCashOrCard;
  const riding = trip.status === 'in_progress';
  const target = riding ? trip.dropoff : trip.pickup;
  const complete = (paidBy: PaymentMethod) => run(paidBy, () => advance('completed', paidBy));

  /** One rider of a shared ride didn't come; the others still ride. */
  function confirmNoShow(r: DriverShareStop) {
    Alert.alert(c.noShowAskName(r.first_name), c.noShowBodyShared(r.first_name), [
      { text: c.keepTrip, style: 'cancel' },
      {
        text: c.cancelNoShow,
        style: 'destructive',
        onPress: () => run(`noshow:${r.trip_id}`, () => cancel(c.noShowReason, r.trip_id)),
      },
    ]);
  }

  function confirmCancel() {
    const noShow = trip!.status === 'arrived';
    Alert.alert(noShow ? c.noShowAsk : c.cancelAsk, noShow ? c.noShowBody : c.cancelBody, [
      { text: c.keepTrip, style: 'cancel' },
      {
        text: noShow ? c.cancelNoShow : c.handBack,
        style: 'destructive',
        onPress: () => run('cancel', () => cancel(noShow ? c.noShowReason : undefined)),
      },
    ]);
  }

  // ---------------------------------------------------------------- collect
  if (riding) {
    return (
      <Screen bg={colors.chalk} edges={['bottom']}>
        <Hero bg={colors.yellow} style={[styles.yellowHead, pad]}>
          <View style={styles.between}>
            <Body bold size={15} style={{ flex: 1 }}>
              {stops.length > 1
                ? c.dropoffOf(stops.findIndex((r) => r.trip_id === trip.id) + 1, stops.length)
                : driverStatusText(trip.status, lang)}{' '}
              · {trip.to_zone}
            </Body>
            <SosButton />
          </View>
          <Display size={L.short ? 26 : 30}>{c.collectFrom(rider)}</Display>
          <Big size={L.short ? 68 : 88}>{fare}</Big>
          <Body bold size={17}>
            {c.agreedUpfront(trip.needs_card ? c.card : c.cashOrCard)}
          </Body>
        </Hero>
        <ScrollView contentContainerStyle={[styles.page, { padding: L.gutter }]}>
          {!!trip.dropoff_note && <Notice tone="neutral" icon="pin">{c.noteFrom(rider, trip.dropoff_note)}</Notice>}
          {aboard.length > 1 && (
            <Card tint={colors.sand} style={{ gap: 6 }}>
              <Label>{c.stillToDrop}</Label>
              {aboard
                .filter((r) => r.trip_id !== trip.id)
                .map((r) => (
                  <Body key={r.trip_id}>
                    {r.first_name} · {r.dropoff_note || r.to_zone} · {formatRand(r.fare_cents)}
                  </Body>
                ))}
            </Card>
          )}
          <Pair>
            <Button title={c.googleMaps} icon="directions" variant="outline" size="medium" onPress={() => openDirections(target, 'google')} style={L.stack ? null : { flex: 1 }} />
            <Button title={c.waze} icon="directions" variant="outline" size="medium" onPress={() => openDirections(target, 'waze')} style={L.stack ? null : { flex: 1 }} />
          </Pair>
          {!live && <Badge tone="warn">{c.weakConnection}</Badge>}
          <ErrorText>{error}</ErrorText>
          <Body bold>{c.howPaid(rider)}</Body>
          {trip.needs_card ? (
            <>
              <Button title={c.paidCard} icon="card" variant="dark" onPress={() => complete('card')} loading={busy === 'card'} disabled={!!busy} />
              <Button title={c.paidCashInstead} icon="cash" variant="outline" size="medium" onPress={() => complete('cash')} loading={busy === 'cash'} disabled={!!busy} />
            </>
          ) : (
            <>
              <Button title={c.gotCash(fare)} icon="cash" variant="dark" onPress={() => complete('cash')} loading={busy === 'cash'} disabled={!!busy} />
              <Button title={c.paidCardInstead} icon="card" variant="outline" size="medium" onPress={() => complete('card')} loading={busy === 'card'} disabled={!!busy} />
            </>
          )}
        </ScrollView>
      </Screen>
    );
  }

  // ---------------------------------------------------------------- pickup
  const atPickup = trip.status === 'arrived';
  const atPickupShared = atPickup && !!share;
  return (
    <Screen bg={colors.chalk}>
      <View style={[styles.header, pad]}>
        <Heading size={18} style={{ flex: 1 }}>
          {atPickup ? c.atPickup : driverStatusText(trip.status, lang)}
        </Heading>
        <SosButton />
      </View>
      <ScrollView contentContainerStyle={[styles.page, { padding: L.gutter }]}>
        {share ? (
          <>
            <View>
              <Badge tone="ok" icon="people">
                {c.sharedRide}
              </Badge>
              <Display size={26}>{c.pickUpNames(nameList(aboard.map((r) => r.first_name), c.and))}</Display>
              <Body muted size={15}>
                {c.totalFromAll(formatRand(aboard.reduce((sum, r) => sum + r.fare_cents, 0)))}
              </Body>
            </View>
            <Card style={{ gap: 10 }}>
              <Label>{c.dropOrder}</Label>
              {aboard.map((r, i) => (
                <View key={r.trip_id} style={styles.stopRow}>
                  <Body bold style={{ width: 24 }}>
                    {c.stopN(i + 1)}
                  </Body>
                  <View style={{ flex: 1 }}>
                    <Body bold>
                      {r.first_name}
                      {r.passengers > 1 ? ` · ${c.people(r.passengers)}` : ''} · {formatRand(r.fare_cents)}
                      {r.needs_card ? ` ${c.methodCard}` : ''}
                    </Body>
                    <Body muted size={14}>
                      {r.dropoff_note || r.to_zone}
                    </Body>
                  </View>
                  {atPickupShared && aboard.length > 1 && (
                    <Button
                      title={c.riderNotHere(r.first_name)}
                      variant="quiet"
                      size="medium"
                      onPress={() => confirmNoShow(r)}
                      loading={busy === `noshow:${r.trip_id}`}
                      disabled={!!busy}
                    />
                  )}
                </View>
              ))}
            </Card>
          </>
        ) : (
          <View style={styles.inline}>
            <Avatar name={rider} size={60} bg={colors.yellow} />
            <View style={{ flex: 1 }}>
              <Display size={28}>{rider}</Display>
              <Body muted size={15}>
                {c.riderPays(fare, method, trip.to_zone)}
              </Body>
            </View>
          </View>
        )}

        <Card tint={colors.sand} style={{ gap: 6 }}>
          <Label>{c.pickupPoint}</Label>
          <Body bold size={19}>
            {trip.from_zone}
          </Body>
          {!!trip.pickup_note && <Body color={colors.ink2}>{c.noteFrom(rider, trip.pickup_note)}</Body>}
          {!atPickup && (
            <Pair style={{ marginTop: 8 }}>
              <Button title={c.googleMaps} icon="directions" variant="dark" size="medium" onPress={() => openDirections(target, 'google')} style={L.stack ? null : { flex: 1 }} />
              <Button title={c.waze} icon="directions" variant="dark" size="medium" onPress={() => openDirections(target, 'waze')} style={L.stack ? null : { flex: 1 }} />
            </Pair>
          )}
        </Card>

        {atPickup && (
          <Card border="strong">
            <Body size={16}>{share ? c.waitingForAll : c.waitingFor(rider)}</Body>
          </Card>
        )}
        {!live && <Badge tone="warn">{c.weakConnection}</Badge>}
        <ErrorText>{error}</ErrorText>
      </ScrollView>
      <View style={[styles.footer, pad]}>
        {atPickup ? (
          <Button
            title={share ? c.startShared : c.startTrip(rider)}
            variant="dark"
            onPress={() => run('start', () => advance('in_progress'))}
            loading={busy === 'start'}
          />
        ) : (
          <Button title={c.arrived} onPress={() => run('arrived', () => advance('arrived'))} loading={busy === 'arrived'} />
        )}
        <Button title={atPickup ? c.notHere : c.cancelTrip} variant="quiet" onPress={confirmCancel} loading={busy === 'cancel'} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 2,
    borderColor: colors.ink,
  },
  yellowHead: { paddingHorizontal: 22, paddingBottom: 22, gap: 6 },
  page: { padding: 20, gap: 14 },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  stopRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
