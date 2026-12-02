import {
  distanceMetres,
  etaMinutes,
  formatDistance,
  formatRand,
  isActiveTrip,
  riderStatusText,
} from '@drivers/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Linking, Modal, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/brand';
import { TripMap } from '@/components/trip-map';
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
  Plate,
  Screen,
  TileButton,
  colors,
  fonts,
} from '@/components/ui';
import { useCopy, useErrorText, type Copy } from '@/lib/copy';
import { useLang } from '@/lib/lang';
import { cancelTrip, useTrip } from '@/lib/trips';

const MAP_KEY = 'show-map';

export default function TripScreen() {
  const c = useCopy();
  const { lang } = useLang();
  const errorText = useErrorText();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { trip, setTrip, driverPosition, live, error } = useTrip(id ?? null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [sos, setSos] = useState(false);
  const [showMap, setShowMap] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(MAP_KEY)
      .then((v) => setShowMap(v === '1'))
      .catch(() => {});
  }, []);

  function toggleMap() {
    setShowMap((on) => {
      AsyncStorage.setItem(MAP_KEY, on ? '0' : '1').catch(() => {});
      return !on;
    });
  }

  const status = trip?.status;
  const markers = useMemo(() => {
    if (!trip) return {};
    const driver = status === 'accepted' || status === 'arrived' || status === 'in_progress' ? driverPosition : null;
    return { pickup: status === 'in_progress' ? null : trip.pickup, dropoff: trip.dropoff, driver };
  }, [trip, status, driverPosition]);

  if (!trip) {
    return (
      <Screen>
        <View style={styles.center}>
          {error ? (
            <>
              <ErrorText>{c.somethingWrong}</ErrorText>
              <Button title={c.backHome} onPress={() => router.replace('/home')} />
            </>
          ) : (
            <ActivityIndicator color={colors.ink} size="large" />
          )}
        </View>
      </Screen>
    );
  }

  const driverName = trip.driver?.first_name ?? '';
  const vehicle = trip.driver?.vehicle ?? null;
  const car = vehicle ? [vehicle.colour, vehicle.make, vehicle.model].filter(Boolean).join(' ') : '';
  const fare = formatRand(trip.fare_cents);
  const method = trip.needs_card ? c.cardLower : c.cashOrCardLower;

  function confirmCancel() {
    Alert.alert(c.cancelAsk, trip!.driver ? c.cancelDriverComing(driverName) : undefined, [
      { text: c.keepRide, style: 'cancel' },
      {
        text: c.cancelRide,
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          setActionError(null);
          try {
            setTrip(await cancelTrip(trip!.id));
          } catch (e) {
            setActionError(errorText(e, c.couldNotCancel));
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  function shareTrip() {
    const message = trip!.driver
      ? c.shareMessage({ name: driverName, car, plate: vehicle?.registration ?? '', from: trip!.from_zone, to: trip!.to_zone, fare })
      : c.shareMessageNoDriver({ from: trip!.from_zone, to: trip!.to_zone, fare });
    Share.share({ message }).catch(() => {});
  }

  const sosSheet = <SosSheet open={sos} onClose={() => setSos(false)} onShare={shareTrip} />;
  const weak = isActiveTrip(trip.status) && trip.status !== 'searching' && !live;

  // ---------------------------------------------------------------------------
  if (trip.status === 'searching') {
    return (
      <Screen bg={colors.yellow}>
        <ScrollView contentContainerStyle={styles.page}>
          <Body bold>
            {trip.from_zone} → {trip.to_zone} · {fare} {trip.needs_card ? c.cardLower : c.cashLower}
          </Body>
          <Searching />
          <Display size={34} center>
            {c.finding}
          </Display>
          <Body size={18} center>
            {c.findingBody}
          </Body>
          <View style={styles.glass}>
            <Icon name="clock" size={22} />
            <Body style={{ flex: 1 }}>{c.findingTime}</Body>
          </View>
          <ErrorText>{actionError}</ErrorText>
        </ScrollView>
        <View style={styles.footer}>
          <Button title={c.cancelNoCharge} variant="outline" onPress={confirmCancel} loading={busy} />
        </View>
      </Screen>
    );
  }

  // ---------------------------------------------------------------------------
  if (trip.status === 'accepted' || trip.status === 'arrived') {
    const here = trip.status === 'arrived';
    const eta = !here && driverPosition ? etaMinutes(driverPosition, trip.pickup) : null;
    return (
      <Screen bg={colors.sand} edges={['bottom']}>
        <Screen bg={colors.ink} edges={['top']} style={styles.darkHead}>
          <View style={styles.headRow}>
            <View style={styles.found}>
              <View style={[styles.dotLive, here && { backgroundColor: '#3DDC84' }]} />
              <Text style={[styles.foundText, here && { color: '#3DDC84' }]}>{here ? c.driverHere : c.driverFound}</Text>
            </View>
            <SosButton label={c.help2} onPress={() => setSos(true)} />
          </View>
          <Display size={34} color={colors.chalk}>
            {here ? c.isOutside(driverName) : c.onTheWay(driverName)}
          </Display>
          {here ? (
            <Body size={18} color={colors.chalk}>
              {c.checkPlateNow}
            </Body>
          ) : (
            <View style={styles.etaRow}>
              {eta ? (
                <>
                  <Big size={56} color={colors.yellow}>
                    {c.minutes(eta)}
                  </Big>
                  <Body color={colors.chalk}>{c.toPickup}</Body>
                </>
              ) : (
                <Body size={18} color={colors.chalk}>
                  {c.comingNow}
                </Body>
              )}
            </View>
          )}
        </Screen>
        <ScrollView contentContainerStyle={styles.cardsPage}>
          <Card style={{ gap: 14 }}>
            <View style={styles.inline}>
              <Avatar name={driverName} size={64} />
              <View style={{ flex: 1 }}>
                <Heading size={22}>{driverName}</Heading>
              </View>
            </View>
            {vehicle && (
              <View style={styles.vehicle}>
                <Body size={16}>{car}</Body>
                <Plate size={36}>{vehicle.registration}</Plate>
              </View>
            )}
          </Card>
          <View style={styles.tiles}>
            <TileButton label={c.shareTrip} icon="share" onPress={shareTrip} />
            <TileButton label={showMap ? c.hideMap : c.showMapShort} icon="map" onPress={toggleMap} />
          </View>
          <Notice tone="highlight" icon="alert" border>
            <Body>
              <Text style={{ fontFamily: fonts.bold }}>{c.checkPlate}</Text>
            </Body>
          </Notice>
          {weak && <Badge tone="warn">{c.weakConnection}</Badge>}
          {showMap && <TripMap markers={markers} fitKey={`${trip.status}:${markers.driver ? 'driver' : 'none'}`} style={styles.map} />}
          <ErrorText>{actionError}</ErrorText>
        </ScrollView>
        <View style={styles.footer}>
          <Button title={c.cancelRide} variant="quiet" onPress={confirmCancel} loading={busy} />
        </View>
        {sosSheet}
      </Screen>
    );
  }

  // ---------------------------------------------------------------------------
  if (trip.status === 'in_progress') {
    const total = trip.distance_m;
    const left = driverPosition ? distanceMetres(driverPosition, trip.dropoff) * 1.3 : null;
    const minsLeft = driverPosition ? etaMinutes(driverPosition, trip.dropoff) : null;
    const done = total && left !== null ? Math.min(0.95, Math.max(0.05, 1 - left / total)) : null;
    const arriveAt = minsLeft ? clock(Date.now() + minsLeft * 60_000) : null;
    return (
      <Screen bg={colors.chalk}>
        <ScrollView contentContainerStyle={styles.page}>
          <View style={styles.headRow}>
            <Body bold muted size={15} style={{ flex: 1 }}>
              {c.onYourWayWith(driverName, vehicle?.registration ?? '')}
            </Body>
            <SosButton label={c.help2} onPress={() => setSos(true)} />
          </View>
          <View>
            <Display size={32}>{trip.to_zone}</Display>
            {!!trip.dropoff_note && <Body muted>{trip.dropoff_note}</Body>}
            {arriveAt && <Body size={18}>{c.arrivingAbout(arriveAt)}</Body>}
          </View>
          {done !== null && left !== null && (
            <Card tint={colors.sand} style={{ gap: 10 }}>
              <View style={styles.between}>
                <Body bold size={14}>
                  {trip.from_zone}
                </Body>
                <Body bold size={14}>
                  {c.kmToGo(formatDistance(left))}
                </Body>
              </View>
              <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(done * 100) }}>
                <View style={[styles.trackFill, { width: `${done * 100}%` }]} />
              </View>
              {minsLeft && <Body muted size={14}>{c.minLeft(minsLeft)}</Body>}
            </Card>
          )}
          <Pressable accessibilityRole="button" onPress={shareTrip} style={styles.shareRow}>
            <Icon name="share" size={24} />
            <Body bold style={{ flex: 1 }}>
              {c.shareTrip}
            </Body>
            <Icon name="chevron" size={22} color={colors.stone} />
          </Pressable>
          <Card tint={colors.sand} style={styles.inline}>
            <Icon name={trip.needs_card ? 'card' : 'cash'} size={24} />
            <Body style={{ flex: 1 }}>{c.youllPay(driverName, fare, method)}</Body>
          </Card>
          {weak && <Badge tone="warn">{c.weakConnection}</Badge>}
          {showMap ? (
            <TripMap markers={markers} fitKey={`${trip.status}:${markers.driver ? 'driver' : 'none'}`} style={styles.map} />
          ) : null}
          <Button title={showMap ? c.hideMap : c.showMap} icon="map" variant="quiet" onPress={toggleMap} />
        </ScrollView>
        <View style={styles.footer}>
          <Button title={c.needHelp} icon="shield" variant="danger" onPress={() => setSos(true)} />
        </View>
        {sosSheet}
      </Screen>
    );
  }

  // ---------------------------------------------------------------------------
  if (trip.status === 'completed') {
    const paid = trip.paid_by === 'card' ? c.card : trip.paid_by === 'cash' ? c.cash : null;
    return (
      <Screen bg={colors.chalk} edges={['bottom']}>
        <Screen bg={colors.yellow} edges={['top']} style={styles.yellowHead}>
          <Display size={38}>{c.youreThere}</Display>
          <Heading size={20}>{c.goWell}</Heading>
        </Screen>
        <ScrollView contentContainerStyle={styles.page}>
          <Card border="strong" style={styles.between}>
            <View>
              <Label>{c.payDirectly(driverName)}</Label>
              <Big size={52}>{fare}</Big>
              <Body bold size={15}>
                {paid ? c.paidBy(paid.toLowerCase()) : trip.needs_card ? c.card : `${c.cash} / ${c.card}`}
              </Body>
            </View>
            <Icon name={trip.paid_by === 'card' || trip.needs_card ? 'card' : 'cash'} size={44} />
          </Card>
        </ScrollView>
        <View style={styles.footer}>
          <Button title={c.done} variant="dark" onPress={() => router.replace('/home')} />
        </View>
      </Screen>
    );
  }

  // cancelled or no_drivers
  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.notHere}>
          <Icon name={trip.status === 'no_drivers' ? 'car' : 'cross'} size={56} color={colors.stone} strokeWidth={2} />
        </View>
        <Display size={32}>{trip.status === 'no_drivers' ? riderStatusText(trip.status, lang) : c.cancelledTitle}</Display>
        <Body size={18}>
          {trip.status === 'no_drivers'
            ? c.noDrivers
            : trip.cancelled_by_rider
              ? c.youCancelled
              : c.driverCancelled}
        </Body>
      </ScrollView>
      <View style={styles.footer}>
        <Button title={c.bookAgain} onPress={() => router.replace('/home')} />
      </View>
    </Screen>
  );
}

function clock(ms: number) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Rings round a car, fading in and out: the only motion in the app. */
function Searching() {
  const pulse = useRef(new Animated.Value(0.35)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.35, duration: 900, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);
  return (
    <View style={styles.rings} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={[styles.ringOuter, { opacity: pulse }]}>
        <View style={styles.ringMid}>
          <View style={styles.ringCore}>
            <Icon name="car" size={52} color={colors.yellow} />
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

function SosButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`SOS, ${label}`} onPress={onPress} style={styles.sos}>
      <Text style={styles.sosText}>SOS</Text>
    </Pressable>
  );
}

function SosSheet({ open, onClose, onShare }: { open: boolean; onClose: () => void; onShare: () => void }) {
  const c: Copy = useCopy();
  return (
    <Modal transparent visible={open} animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <Display size={26}>{c.getHelp}</Display>
          <Body color={colors.ink2}>{c.getHelpBody}</Body>
          <Button title={c.callPolice} icon="phone" variant="danger" onPress={() => Linking.openURL('tel:10111').catch(() => {})} />
          <Button title={c.callEmergency} icon="phone" variant="dark" onPress={() => Linking.openURL('tel:112').catch(() => {})} />
          <Button title={c.sendLocation} icon="share" variant="outline" size="medium" onPress={onShare} />
          <Button title={c.imOk} variant="quiet" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, gap: 12 },
  page: { flexGrow: 1, padding: 22, gap: 18 },
  cardsPage: { padding: 16, gap: 12 },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  glass: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.7)',
    borderRadius: 14,
    padding: 14,
  },
  rings: { alignItems: 'center', marginVertical: 24 },
  ringOuter: {
    width: 260,
    height: 260,
    borderRadius: 130,
    borderWidth: 3,
    borderColor: 'rgba(18,18,18,0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringMid: {
    width: 190,
    height: 190,
    borderRadius: 95,
    borderWidth: 3,
    borderColor: 'rgba(18,18,18,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringCore: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkHead: { flex: 0, paddingHorizontal: 22, paddingTop: 18, paddingBottom: 22, gap: 6 },
  yellowHead: { flex: 0, paddingHorizontal: 22, paddingTop: 28, paddingBottom: 24, gap: 6 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  found: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dotLive: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.yellow },
  foundText: { fontFamily: fonts.bold, fontSize: 15, color: colors.yellow },
  etaRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, marginTop: 4 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  vehicle: { borderTopWidth: 1, borderColor: colors.dune, paddingTop: 14, gap: 2 },
  tiles: { flexDirection: 'row', gap: 8 },
  map: { height: 280 },
  track: { height: 14, backgroundColor: colors.dune, borderRadius: 999, overflow: 'hidden' },
  trackFill: { height: '100%', backgroundColor: colors.ink, borderRadius: 999 },
  shareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 2,
    borderColor: colors.dune,
    borderRadius: 16,
    paddingHorizontal: 14,
    minHeight: 60,
  },
  sos: {
    backgroundColor: colors.bad,
    borderRadius: 12,
    height: 44,
    minWidth: 64,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sosText: { fontFamily: fonts.heading, fontSize: 15, color: colors.chalk },
  notHere: {
    alignSelf: 'center',
    width: 160,
    height: 160,
    borderRadius: 80,
    borderWidth: 4,
    borderStyle: 'dashed',
    borderColor: colors.stone,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
  },
  backdrop: { flex: 1, backgroundColor: 'rgba(18,18,18,0.6)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.chalk,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 22,
    paddingBottom: 32,
    gap: 10,
  },
});
