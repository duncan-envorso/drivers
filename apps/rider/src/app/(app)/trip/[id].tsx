import {
  clockTime,
  distanceMetres,
  etaMinutes,
  formatDistance,
  formatRand,
  isActiveTrip,
  isRiderShare,
  nameList,
  riderStatusText,
  type RiderShare,
  type Trip,
} from '@drivers/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Animated, Linking, Pressable, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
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
  Hero,
  Screen,
  Sheet,
  TileButton,
  colors,
  fonts,
  maxScale,
  useLayout,
} from '@/components/ui';
import { useCopy, useErrorText, type Copy } from '@/lib/copy';
import { useLang } from '@/lib/lang';
import { cancelTrip, startSharedSearch, useTrip } from '@/lib/trips';

const MAP_KEY = 'show-map';

export default function TripScreen() {
  const c = useCopy();
  const L = useLayout();
  const pad = { paddingHorizontal: L.gutter };
  const mapStyle = { height: Math.max(200, Math.min(280, L.height * 0.38)) };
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
  const share = isRiderShare(trip.shared) ? trip.shared : null;
  const sharedCard = share ? <SharedCard trip={trip} share={share} /> : null;

  async function findDriverNow() {
    setBusy(true);
    setActionError(null);
    try {
      setTrip(await startSharedSearch(trip!.id));
    } catch (e) {
      setActionError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  // ---------------------------------------------------------------------------
  // A slot in a car filling at a hotspot
  const fill = share?.fill;
  if (trip.status === 'searching' && share && fill) {
    const used = share.max_seats - share.seats_left;
    const fillDriver = fill.driver ?? null;
    const fillCar = fillDriver?.vehicle
      ? [fillDriver.vehicle.colour, fillDriver.vehicle.make, fillDriver.vehicle.model].filter(Boolean).join(' ')
      : '';
    return (
      <Screen bg={colors.yellow}>
        <ScrollView contentContainerStyle={[styles.page, pad]}>
          <Body bold>
            {trip.from_zone} → {trip.to_zone}
          </Body>
          <Display size={32}>{c.fillWaiting}</Display>
          <Big size={44}>{c.fillBooked(used, fill.seats)}</Big>
          {fill.leave_by && (
            <Countdown until={fill.leave_by}>
              {(left) => <Body size={18}>{c.fillLeavesIn(clockTime(fill.leave_by!), left)}</Body>}
            </Countdown>
          )}
          <Card style={{ gap: 10 }}>
            {fillDriver && (
              <View style={styles.inline}>
                <Avatar name={fillDriver.first_name} size={52} />
                <View style={{ flex: 1 }}>
                  <Heading size={20}>{fillDriver.first_name}</Heading>
                  {!!fillCar && <Body size={15}>{fillCar}</Body>}
                </View>
              </View>
            )}
            {fillDriver?.vehicle && <Plate size={32}>{fillDriver.vehicle.registration}</Plate>}
            <Body>{c.fillGoToCar(fill.hotspot)}</Body>
          </Card>
          <Card tint={colors.sand} style={{ gap: 6 }}>
            <Label>{c.yourShare}</Label>
            <Big size={44}>{fare}</Big>
            <Body color={colors.ink2}>{c.fillAtMost(fare)}</Body>
          </Card>
          {sharedCard}
          <ErrorText>{actionError}</ErrorText>
        </ScrollView>
        <View style={[styles.footer, pad]}>
          <Button title={c.leaveRide} variant="quiet" onPress={confirmCancel} disabled={busy} />
        </View>
      </Screen>
    );
  }

  // ---------------------------------------------------------------------------
  // A shared ride waiting for others to join
  if (trip.status === 'searching' && share?.status === 'gathering') {
    return (
      <Screen bg={colors.yellow}>
        <ScrollView contentContainerStyle={[styles.page, pad]}>
          <Body bold>
            {trip.from_zone} → {trip.to_zone} · {fare} {trip.needs_card ? c.cardLower : c.cashLower}
          </Body>
          <Display size={32}>{share.kind === 'group' ? c.waitingForFriends : c.waitingForOthers}</Display>
          <Countdown until={share.dispatch_at}>
            {(left) => (
              <Body size={18}>
                {share.kind === 'open'
                  ? c.lookingForOthers(left)
                  : share.is_lead
                    ? c.friendsWait(left)
                    : c.friendsWaitJoined}
              </Body>
            )}
          </Countdown>
          {share.kind === 'open' && share.riders.length === 1 && (
            <Body color={colors.ink2}>{c.goingSoloAfter(formatRand(share.solo_fare_cents ?? trip.fare_cents))}</Body>
          )}
          {sharedCard}
          <Card style={[styles.between, { flexWrap: 'wrap' }]}>
            <View>
              <Label>{c.yourCode}</Label>
              <Big size={44}>{share.code}</Big>
            </View>
            <Button
              title={c.sendCode}
              icon="share"
              variant="outline"
              size="medium"
              onPress={() => Share.share({ message: c.codeMessage(share.code) }).catch(() => {})}
            />
          </Card>
          <ErrorText>{actionError}</ErrorText>
        </ScrollView>
        <View style={[styles.footer, pad]}>
          {share.is_lead && <Button title={c.findDriverNow} variant="dark" onPress={findDriverNow} loading={busy} />}
          <Button title={c.leaveRide} variant="quiet" onPress={confirmCancel} disabled={busy} />
        </View>
      </Screen>
    );
  }

  // ---------------------------------------------------------------------------
  if (trip.status === 'searching') {
    return (
      <Screen bg={colors.yellow}>
        <ScrollView contentContainerStyle={[styles.page, pad]}>
          <Body bold>
            {trip.from_zone} → {trip.to_zone} · {fare} {trip.needs_card ? c.cardLower : c.cashLower}
          </Body>
          <Searching size={L.short ? L.shrink(200) : L.shrink(260)} />
          <Display size={L.short ? 30 : 34} center>
            {c.finding}
          </Display>
          <Body size={18} center>
            {c.findingBody}
          </Body>
          <View style={styles.glass}>
            <Icon name="clock" size={22} />
            <Body style={{ flex: 1 }}>{c.findingTime}</Body>
          </View>
          {sharedCard}
          <ErrorText>{actionError}</ErrorText>
        </ScrollView>
        <View style={[styles.footer, pad]}>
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
        <Hero bg={colors.ink} style={[styles.darkHead, pad]}>
          <View style={styles.headRow}>
            <View style={styles.found}>
              <View style={[styles.dotLive, here && { backgroundColor: '#3DDC84' }]} />
              <Text style={[styles.foundText, here && { color: '#3DDC84' }]} maxFontSizeMultiplier={maxScale.label}>
                {here ? c.driverHere : c.driverFound}
              </Text>
            </View>
            <SosButton label={c.help2} onPress={() => setSos(true)} />
          </View>
          <Display size={L.short ? 30 : 34} color={colors.chalk}>
            {here ? c.isOutside(driverName) : c.onTheWay(driverName)}
          </Display>
          {here ? (
            <Body size={18} color={colors.chalk}>
              {share?.fill ? `${c.fillLeaving} ${c.checkPlateNow}` : c.checkPlateNow}
            </Body>
          ) : (
            <View style={styles.etaRow}>
              {eta ? (
                <>
                  <Big size={L.short ? 44 : 56} color={colors.yellow} style={{ flexShrink: 1 }}>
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
        </Hero>
        <ScrollView contentContainerStyle={[styles.cardsPage, L.narrow && { padding: 12 }]}>
          <Card style={{ gap: 14 }}>
            <View style={styles.inline}>
              <Avatar name={driverName} size={L.narrow ? 52 : 64} />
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
          {sharedCard}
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
          {showMap && <TripMap markers={markers} fitKey={`${trip.status}:${markers.driver ? 'driver' : 'none'}`} style={mapStyle} />}
          <ErrorText>{actionError}</ErrorText>
        </ScrollView>
        <View style={[styles.footer, pad]}>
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
        <ScrollView contentContainerStyle={[styles.page, pad]}>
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
          {sharedCard}
          {weak && <Badge tone="warn">{c.weakConnection}</Badge>}
          {showMap ? (
            <TripMap markers={markers} fitKey={`${trip.status}:${markers.driver ? 'driver' : 'none'}`} style={mapStyle} />
          ) : null}
          <Button title={showMap ? c.hideMap : c.showMap} icon="map" variant="quiet" onPress={toggleMap} />
        </ScrollView>
        <View style={[styles.footer, pad]}>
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
        <Hero bg={colors.yellow} style={[styles.yellowHead, pad]}>
          <Display size={38}>{c.youreThere}</Display>
          <Heading size={20}>{c.goWell}</Heading>
        </Hero>
        <ScrollView contentContainerStyle={[styles.page, pad]}>
          <Card border="strong" style={styles.between}>
            <View style={{ flexShrink: 1 }}>
              <Label>{c.payDirectly(driverName)}</Label>
              <Big size={52}>{fare}</Big>
              <Body bold size={15}>
                {paid ? c.paidBy(paid.toLowerCase()) : trip.needs_card ? c.card : `${c.cash} / ${c.card}`}
              </Body>
            </View>
            <Icon name={trip.paid_by === 'card' || trip.needs_card ? 'card' : 'cash'} size={44} />
          </Card>
          {share?.solo_fare_cents && share.solo_fare_cents > trip.fare_cents ? (
            <Notice tone="ok" icon="people">
              {c.youSave(formatRand(share.solo_fare_cents - trip.fare_cents))}
            </Notice>
          ) : null}
        </ScrollView>
        <View style={[styles.footer, pad]}>
          <Button title={c.done} variant="dark" onPress={() => router.replace('/home')} />
        </View>
      </Screen>
    );
  }

  // cancelled or no_drivers
  return (
    <Screen>
      <ScrollView contentContainerStyle={[styles.page, pad]}>
        <View style={[styles.notHere, { width: L.shrink(160), height: L.shrink(160), borderRadius: L.shrink(160) / 2 }]}>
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
      <View style={[styles.footer, pad]}>
        <Button title={c.bookAgain} onPress={() => router.replace('/home')} />
      </View>
    </Screen>
  );
}

/** Who else is in a shared ride, the price against riding alone, and the stop. */
function SharedCard({ trip, share }: { trip: Trip; share: RiderShare }) {
  const c = useCopy();
  const others = share.riders.filter((r) => !r.me).map((r) => r.first_name);
  const solo = share.solo_fare_cents;
  const riding = trip.status === 'accepted' || trip.status === 'arrived' || trip.status === 'in_progress';
  return (
    <Card tint={colors.sand} style={{ gap: 6 }}>
      <View style={styles.inline}>
        <Icon name="people" size={24} />
        <Heading size={18}>{c.sharedRide}</Heading>
      </View>
      <Body>{others.length ? c.ridingWith(nameList(others, c.and)) : c.justYouSoFar}</Body>
      {solo && solo > trip.fare_cents ? (
        <Body bold>
          {formatRand(trip.fare_cents)} {c.insteadOf(formatRand(solo))}
        </Body>
      ) : null}
      {riding && share.stop && share.stops > 1 ? (
        <Body muted size={14}>
          {c.stopOf(share.stop, share.stops)}
        </Body>
      ) : null}
    </Card>
  );
}

/** Re-renders every second with the time left until `until`, as "1:45". */
function Countdown({ until, children }: { until: string; children: (left: string) => ReactNode }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const s = Math.max(0, Math.round((new Date(until).getTime() - now) / 1000));
  return <>{children(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`)}</>;
}

function clock(ms: number) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Rings round a car, fading in and out: the only motion in the app. */
function Searching({ size }: { size: number }) {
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
    <View style={[styles.rings, { height: size }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Animated.View style={[styles.ringOuter, circle(size), { opacity: pulse }]} />
      <View style={[styles.ringMid, circle(size * 0.73)]} />
      <View style={[styles.ringCore, circle(size * 0.46)]}>
        <Icon name="car" size={Math.round(size * 0.2)} color={colors.yellow} />
      </View>
    </View>
  );
}

const circle = (size: number) => ({ width: size, height: size, borderRadius: size / 2 });

function SosButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`SOS, ${label}`} onPress={onPress} style={styles.sos}>
      <Text style={styles.sosText} maxFontSizeMultiplier={maxScale.button}>
        SOS
      </Text>
    </Pressable>
  );
}

function SosSheet({ open, onClose, onShare }: { open: boolean; onClose: () => void; onShare: () => void }) {
  const c: Copy = useCopy();
  return (
    <Sheet open={open} onClose={onClose} closeLabel={c.imOk} dismissable={false}>
      <Display size={26}>{c.getHelp}</Display>
      <Body color={colors.ink2}>{c.getHelpBody}</Body>
      <Button title={c.callPolice} icon="phone" variant="danger" onPress={() => Linking.openURL('tel:10111').catch(() => {})} />
      <Button title={c.callEmergency} icon="phone" variant="dark" onPress={() => Linking.openURL('tel:112').catch(() => {})} />
      <Button title={c.sendLocation} icon="share" variant="outline" size="medium" onPress={onShare} />
      <Button title={c.imOk} variant="quiet" onPress={onClose} />
    </Sheet>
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
  rings: { alignItems: 'center', justifyContent: 'center', marginVertical: 16 },
  ringOuter: {
    position: 'absolute',
    borderWidth: 3,
    borderColor: 'rgba(18,18,18,0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringMid: {
    position: 'absolute',
    borderWidth: 3,
    borderColor: 'rgba(18,18,18,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringCore: {
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  darkHead: { paddingHorizontal: 22, paddingBottom: 22, gap: 6 },
  yellowHead: { paddingHorizontal: 22, paddingBottom: 24, gap: 6 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  found: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dotLive: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.yellow },
  foundText: { fontFamily: fonts.bold, fontSize: 15, color: colors.yellow },
  etaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10, marginTop: 4 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  vehicle: { borderTopWidth: 1, borderColor: colors.dune, paddingTop: 14, gap: 2 },
  tiles: { flexDirection: 'row', gap: 8 },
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
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sosText: { fontFamily: fonts.heading, fontSize: 15, color: colors.chalk },
  notHere: {
    alignSelf: 'center',
    borderWidth: 4,
    borderStyle: 'dashed',
    borderColor: colors.stone,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
  },
});
