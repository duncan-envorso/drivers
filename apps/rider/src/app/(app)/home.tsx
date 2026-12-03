import {
  MAX_PASSENGERS,
  clockTime,
  formatDistance,
  formatRand,
  inShapes,
  isActiveTrip,
  nameList,
  parseShareCode,
  roadDistanceMetres,
  savingPercent,
  type FareQuote,
  type FillNearby,
  type LatLng,
  type PickupArea,
  type Place,
  type PlaceSuggestion,
  type SharedQuote,
  type SharedRideInvite,
} from '@drivers/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Keyboard, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { Icon, Wordmark } from '@/components/brand';
import { LangSwitch } from '@/components/lang-switch';
import { PlaceSearch } from '@/components/place-search';
import { TripMap } from '@/components/trip-map';
import {
  Badge,
  Big,
  Body,
  Button,
  Card,
  Choice,
  Display,
  ErrorText,
  Field,
  Heading,
  Label,
  Notice,
  RouteSummary,
  RowButton,
  Screen,
  Sheet,
  Stepper,
  TopBar,
  colors,
  fonts,
  maxScale,
  useLayout,
} from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useCopy, useErrorText } from '@/lib/copy';
import { loadRecentPlaces, loadSavedPlaces, rememberPlace, resolvePlace, savePlace, type SavedPlaces } from '@/lib/places';
import { supabase } from '@/lib/supabase';
import {
  TripError,
  activeAreaNames,
  bookFillSlot,
  currentTrip,
  fillRidesNear,
  loadPickupArea,
  loadName,
  quoteSharedRide,
  requestSharedTrip,
  requestTrip,
  saveName,
  sharedRideByCode,
} from '@/lib/trips';

type End = 'pickup' | 'dropoff';
/** Alone, with strangers going the same way, or starting a ride for friends. */
type ShareChoice = 'solo' | 'open' | 'group';
const MAP_KEY = 'show-map';

/**
 * Recent and saved places that can be a pickup: those inside our zones, and
 * those whose position isn't known until they're picked (old Google places).
 * Everything, when the zones couldn't be loaded.
 */
const canPickUpAt = (area: PickupArea | null) => (p: PlaceSuggestion) =>
  !area || typeof p.lat !== 'number' || typeof p.lng !== 'number' || inShapes({ lat: p.lat, lng: p.lng }, area.shapes);

/** Rough minutes for a road distance, for "about 9 min". */
const minutesFor = (metres: number) => Math.max(1, Math.round(metres / 500));

/** "2 min" or "90 s" for the wait before an open ride goes solo. */
const waitText = (seconds: number) => (seconds >= 60 ? `${Math.round(seconds / 60)} min` : `${seconds} s`);

export default function Home() {
  const c = useCopy();
  const L = useLayout();
  const pad = { paddingHorizontal: L.gutter };
  const errorText = useErrorText();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';

  const [me, setMe] = useState<LatLng | null>(null);
  const [pickup, setPickup] = useState<LatLng | null>(null);
  const [dropoff, setDropoff] = useState<LatLng | null>(null);
  // What the rider sees for each end: a place name, "Your location" or "Pin on the map".
  const [pickupLabel, setPickupLabel] = useState<string | null>(null);
  const [dropoffLabel, setDropoffLabel] = useState<string | null>(null);
  // Which end a map tap or search sets, and whether the search is open.
  const [setting, setSetting] = useState<End>('dropoff');
  const [searching, setSearching] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [recent, setRecent] = useState<PlaceSuggestion[]>([]);
  const [saved, setSaved] = useState<SavedPlaces>({});
  const [showMap, setShowMap] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // While searching, the search box is scrolled to the top so the keyboard
  // can't cover it or the suggestions under it.
  const homeScroll = useRef<ScrollViewInstance>(null);
  const searchY = useRef(0);
  const showSearch = useCallback(() => {
    homeScroll.current?.scrollTo({ y: Math.max(0, searchY.current - 8), animated: true });
  }, []);

  const [pickupNote, setPickupNote] = useState('');
  const [dropoffNote, setDropoffNote] = useState('');
  const [needsCard, setNeedsCard] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [passengers, setPassengers] = useState(1);

  // undefined while routing is being asked; null when it couldn't say.
  const [roadM, setRoadM] = useState<number | null | undefined>(undefined);
  const [requote, setRequote] = useState(0);
  const [quote, setQuote] = useState<FareQuote | null>(null);
  // Sharing: the options from the last quote, what the rider chose, and a
  // friend's ride they're joining with a code.
  const [sharing, setSharing] = useState<SharedQuote | null>(null);
  const [shareChoice, setShareChoice] = useState<ShareChoice>('solo');
  const [invite, setInvite] = useState<SharedRideInvite | null>(null);
  const [codeOpen, setCodeOpen] = useState(false);
  const [quoteError, setQuoteError] = useState<unknown>(null);
  const [areas, setAreas] = useState<string[]>([]);
  const [pickupArea, setPickupArea] = useState<PickupArea | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Cars filling at a hotspot near the pickup, and the "wait and pay less?" question.
  const [nearby, setNearby] = useState<FillNearby[]>([]);
  const [fillAsk, setFillAsk] = useState(false);

  // An open trip takes the rider straight to it, e.g. after a restart.
  useFocusEffect(
    useCallback(() => {
      currentTrip()
        .then((trip) => {
          if (trip && isActiveTrip(trip.status)) router.replace({ pathname: '/trip/[id]', params: { id: trip.id } });
        })
        .catch(() => {});
    }, []),
  );

  useEffect(() => {
    if (userId) loadName(userId).then(setName);
  }, [userId]);

  useEffect(() => {
    loadRecentPlaces().then(setRecent);
    loadSavedPlaces().then(setSaved);
    loadPickupArea()
      .then(setPickupArea)
      .catch(() => {});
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

  // The pickup starts at the rider's position.
  useEffect(() => {
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setLocationError('denied');
        setSetting('pickup');
        return;
      }
      const loc =
        (await Location.getLastKnownPositionAsync({ maxAge: 60_000 })) ??
        (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      const p = { lat: loc.coords.latitude, lng: loc.coords.longitude };
      setMe(p);
      setPickup((cur) => {
        if (cur) return cur;
        setPickupLabel(null); // shown as "Your location"
        return p;
      });
    })().catch(() => {
      setLocationError('failed');
      setSetting('pickup');
    });
  }, []);

  // The road distance, once per pickup and drop-off.
  useEffect(() => {
    setRoadM(undefined);
    if (!pickup || !dropoff) return;
    let stale = false;
    roadDistanceMetres(pickup, dropoff).then((m) => !stale && setRoadM(m));
    return () => {
      stale = true;
    };
  }, [pickup, dropoff]);

  // One call gives the solo price and the sharing options.
  useEffect(() => {
    setQuote(null);
    setSharing(null);
    setQuoteError(null);
    if (!pickup || !dropoff || roadM === undefined) return;
    let stale = false;
    quoteSharedRide(pickup, dropoff, roadM, passengers, invite?.ride_id ?? null)
      .then((q) => {
        if (stale) return;
        setQuote(q.solo);
        setSharing(q);
      })
      .catch((e) => !stale && setQuoteError(e ?? new Error('quote failed')));
    return () => {
      stale = true;
    };
  }, [pickup, dropoff, roadM, passengers, invite, requote]);

  // Cars filling near the pickup, checked again every half minute while home is open.
  useEffect(() => {
    setNearby([]);
    if (!pickup || invite || confirming) return;
    let stale = false;
    const load = () =>
      fillRidesNear(pickup)
        .then((rides) => !stale && setNearby(rides))
        .catch(() => {});
    load();
    const id = setInterval(load, 30_000);
    return () => {
      stale = true;
      clearInterval(id);
    };
  }, [pickup, invite, confirming]);

  /** Joins a friend's ride: their pickup, then where this rider is going. */
  function startJoining(ride: SharedRideInvite) {
    setCodeOpen(false);
    setInvite(ride);
    setPickup(ride.pickup);
    setPickupLabel(ride.pickup_note ?? ride.from_zone);
    setLocationError(null);
    setDropoff(null);
    setDropoffLabel(null);
    openSearch('dropoff');
  }

  function stopJoining() {
    setInvite(null);
    setConfirming(false);
    if (me) {
      setPickup(me);
      setPickupLabel(null);
    }
  }

  const outsideHint =
    quoteError instanceof TripError &&
    (quoteError.hint?.startsWith('outside_area') || quoteError.hint === 'trip_too_long')
      ? quoteError.hint
      : null;

  // The areas we serve, for the "not there yet" screen. A small read, only when needed.
  useEffect(() => {
    if (outsideHint && areas.length === 0) activeAreaNames().then(setAreas).catch(() => {});
  }, [outsideHint, areas.length]);

  // Android back steps out of search or the confirm screen before leaving the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (searching) {
        setSearching(false);
        return true;
      }
      if (confirming) {
        setConfirming(false);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [searching, confirming]);

  useEffect(() => {
    if (!searching) return;
    const t = setTimeout(showSearch, 50);
    // Again once the keyboard is up and the screen has made room for it.
    const sub = Keyboard.addListener('keyboardDidShow', showSearch);
    return () => {
      clearTimeout(t);
      sub.remove();
    };
  }, [searching, setting, showSearch]);

  // A pin works where streets have no names or addresses.
  const onTap = useCallback(
    (p: LatLng) => {
      setSearching(false);
      if (setting === 'pickup') {
        if (invite) return;
        setPickup(p);
        setPickupLabel(c.pinOnMap);
        setLocationError(null);
        setSetting('dropoff');
      } else {
        setDropoff(p);
        setDropoffLabel(c.pinOnMap);
        setConfirming(true);
      }
    },
    [setting, c.pinOnMap],
  );

  function openSearch(which: End) {
    // Friends are picked up together: the pickup is the ride's.
    if (which === 'pickup' && invite) return;
    setSetting(which);
    setSearching(true);
  }

  function pickPlace(place: Place) {
    const p = { lat: place.lat, lng: place.lng };
    rememberPlace(place).then(setRecent);
    if (setting === 'pickup') {
      setPickup(p);
      setPickupLabel(place.name);
      setLocationError(null);
      setSetting('dropoff');
      // After the pickup, go straight on to where they're going.
      if (!dropoff) return;
      setSearching(false);
      setConfirming(true);
    } else {
      setDropoff(p);
      setDropoffLabel(place.name);
      setSearching(false);
      if (pickup) setConfirming(true);
    }
  }

  function useMyLocation() {
    if (!me) return;
    setPickup(me);
    setPickupLabel(null);
    setSetting('dropoff');
    setLocationError(null);
    if (dropoff) {
      setSearching(false);
      setConfirming(true);
    }
  }

  function chooseOnMap() {
    setSearching(false);
    if (!showMap) toggleMap();
  }

  /** Back from "not there yet": clear the end that's outside and look again. */
  function chooseAnother() {
    setConfirming(false);
    if (outsideHint === 'outside_area_pickup') {
      setPickup(null);
      setPickupLabel(null);
      openSearch('pickup');
    } else {
      setDropoff(null);
      setDropoffLabel(null);
      openSearch('dropoff');
    }
  }

  const markers = useMemo(() => ({ pickup, dropoff, me }), [pickup, dropoff, me]);
  const pickupText = pickup ? (pickupLabel ?? c.yourLocation) : null;

  // What booking now would do, and at what price.
  // Too many people to share (only possible when not joining) hides the choice.
  const tooManyToShare = !invite && sharing?.reason === 'full';
  const shareOn = !!sharing && sharing.reason !== 'off' && !tooManyToShare;
  const plan = ((): { mode: 'solo' | 'open' | 'group' | 'join'; fareCents: number; rideId: string | null } => {
    const solo = quote?.fare_cents ?? 0;
    if (invite) return { mode: 'join', fareCents: sharing?.share?.fare_cents ?? solo, rideId: invite.ride_id };
    if (!shareOn || shareChoice === 'solo') return { mode: 'solo', fareCents: solo, rideId: null };
    if (shareChoice === 'group') return { mode: 'group', fareCents: solo, rideId: null };
    // Strangers: join the ride shown, or start one at the solo price.
    return sharing?.share
      ? { mode: 'open', fareCents: sharing.share.fare_cents, rideId: sharing.share.ride_id }
      : { mode: 'open', fareCents: solo, rideId: null };
  })();
  const joinBlocked = !!invite && !!sharing && !sharing.share;
  // A car filling at this pickup: asked about after Request, when riding alone.
  const fill = !invite ? (sharing?.fill ?? null) : null;

  async function book(choice?: 'wait' | 'alone') {
    if (!pickup || !dropoff || !quote || joinBlocked) return;
    if (!choice && fill && plan.mode === 'solo') {
      setFillAsk(true);
      return;
    }
    setFillAsk(false);
    setBusy(true);
    setError(null);
    try {
      if (!name) {
        if (nameInput.trim().length < 2) {
          setError(c.nameNeeded);
          return;
        }
        await saveName(userId, nameInput);
        setName(nameInput.trim());
      }
      const base = {
        pickup,
        dropoff,
        pickupNote,
        dropoffNote,
        needsCard,
        roadDistanceM: roadM ?? null,
        passengers,
      };
      const trip =
        choice === 'wait' && fill
          ? await bookFillSlot({
              rideId: fill.ride_id,
              dropoff,
              dropoffNote,
              needsCard,
              passengers,
              quotedFareCents: fill.fare_cents,
            })
          : plan.mode === 'solo'
            ? await requestTrip({ ...base, quotedFareCents: plan.fareCents })
            : await requestSharedTrip({ ...base, quotedFareCents: plan.fareCents, mode: plan.mode, rideId: plan.rideId });
      setInvite(null);
      router.replace({ pathname: '/trip/[id]', params: { id: trip.id } });
    } catch (e) {
      setError(errorText(e));
      // The price moved (e.g. the night rate started) or the shared ride
      // changed: show the new one.
      if (e instanceof TripError && (e.hint === 'fare_changed' || e.hint?.startsWith('share_'))) setRequote((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  // ---------------------------------------------------------------------------
  // Not there yet
  // ---------------------------------------------------------------------------
  if (confirming && outsideHint) {
    return (
      <Screen>
        <TopBar onBack={chooseAnother} backLabel={c.back} />
        <ScrollView contentContainerStyle={[styles.page, pad]}>
          <View style={[styles.notHere, round(L.shrink(180))]}>
            <Icon name="pin" size={64} color={colors.stone} strokeWidth={2} />
          </View>
          <Display size={32}>
            {outsideHint === 'outside_area_pickup'
              ? c.notThereYetPickup
              : outsideHint === 'trip_too_long'
                ? c.tooFar
                : c.notThereYetDropoff(dropoffLabel === c.pinOnMap ? null : dropoffLabel)}
          </Display>
          <Body size={18}>{outsideHint === 'trip_too_long' ? c.tooFarBody : c.growing}</Body>
          {outsideHint !== 'trip_too_long' && areas.length > 0 && (
            <View style={{ gap: 10 }}>
              <Body bold size={15}>
                {c.whereWeGo}
              </Body>
              <View style={styles.chips}>
                {areas.map((a) => (
                  <View key={a} style={styles.chip}>
                    <Text style={styles.chipText} maxFontSizeMultiplier={maxScale.button}>
                      {a}
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          )}
        </ScrollView>
        <View style={[styles.footer, pad]}>
          <Button title={c.chooseAnother} onPress={chooseAnother} />
        </View>
      </Screen>
    );
  }

  // ---------------------------------------------------------------------------
  // Check your ride
  // ---------------------------------------------------------------------------
  if (confirming && pickup && dropoff) {
    const fare = quote ? formatRand(plan.fareCents) : null;
    const cheaper = !!quote && plan.fareCents < quote.fare_cents;
    const others = (sharing?.share?.riders ?? invite?.riders ?? []).map((r) => r.first_name);
    const shareNote = !sharing
      ? null
      : shareChoice === 'group'
        ? c.shareFriendsNote
        : sharing.share
          ? c.shareMatched(nameList(others, c.and), savingPercent(sharing.share.fare_cents, quote?.fare_cents))
          : c.shareNobodyYet(waitText(sharing.wait_seconds), formatRand(quote?.fare_cents ?? 0));
    return (
      <Screen bg={colors.chalk}>
        <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
          <TopBar title={c.checkRide} onBack={() => setConfirming(false)} backLabel={c.back} />
          <ScrollView contentContainerStyle={[styles.page, pad]} keyboardShouldPersistTaps="handled">
            <Card tint={colors.sand}>
              <RouteSummary
                fromLabel={c.from}
                from={pickupText ?? ''}
                toLabel={c.to}
                to={dropoffLabel ?? ''}
                toSub={quote ? c.aboutMin(formatDistance(quote.distance_m), minutesFor(quote.distance_m)) : null}
              />
            </Card>

            {quote ? (
              <>
                <View style={styles.fareRow}>
                  <View style={{ flexShrink: 1, minWidth: '60%' }}>
                    <Label>{cheaper ? c.yourShare : c.yourFare}</Label>
                    <Big size={L.short ? 60 : 72}>{fare}</Big>
                  </View>
                  <Badge tone="ok">{c.fixedPrice}</Badge>
                </View>
                {cheaper && quote && <Body bold>{c.insteadOf(formatRand(quote.fare_cents))}</Body>}
                {!cheaper && quote.hotspot && (
                  <Body bold>{c.hotspotPrice(formatRand(quote.hotspot.off_cents), quote.hotspot.name)}</Body>
                )}
                <Body color={colors.ink2}>
                  {c.wontChange}
                  {quote.time_band === 'night' ? ` ${c.nightRate}` : quote.time_band === 'peak' ? ` ${c.busyRate}` : ''}
                  {quote.passengers > 1 ? ` ${c.forPeople(quote.passengers)}` : ''}
                  {quote.return_cents && !cheaper ? ` ${c.driveBack(formatRand(quote.return_cents))}` : ''}
                </Body>
                {fill && plan.mode === 'solo' && (
                  <Notice tone="highlight" icon="people" border>
                    <Body bold>{c.fillHere(fill.hotspot, formatRand(fill.fare_cents))}</Body>
                    {quote.alone_extra_cents ? (
                      <Body size={14}>{c.fillAloneExtra(formatRand(quote.alone_extra_cents))}</Body>
                    ) : null}
                  </Notice>
                )}
              </>
            ) : quoteError ? (
              <>
                <ErrorText>{errorText(quoteError, c.fareFailed)}</ErrorText>
                <Button title={c.tryAgain} variant="outline" size="medium" onPress={() => setRequote((n) => n + 1)} />
              </>
            ) : (
              <View style={styles.working}>
                <ActivityIndicator color={colors.ink} />
                <Body bold>{c.workingOutFare}</Body>
              </View>
            )}

            <View style={styles.inline}>
              <Body bold style={{ flex: 1 }}>
                {c.peopleRiding}
              </Body>
              <Stepper
                value={passengers}
                min={1}
                max={MAX_PASSENGERS}
                onChange={setPassengers}
                lessLabel={c.fewer}
                moreLabel={c.more}
              />
            </View>

            {invite ? (
              <Card tint={colors.sand} style={{ gap: 8 }}>
                <Heading size={18}>{c.joining(nameList(invite.riders.map((r) => r.first_name), c.and))}</Heading>
                {sharing && !sharing.share ? (
                  <ErrorText>{sharing.reason === 'full' ? c.shareFull : c.shareTooFar}</ErrorText>
                ) : (
                  <Body color={colors.ink2}>{c.priceOnlyDrops}</Body>
                )}
                <Button title={c.dontJoin} variant="quiet" size="medium" onPress={stopJoining} />
              </Card>
            ) : shareOn ? (
              <View style={{ gap: 10 }}>
                <Body bold>{c.shareTitle}</Body>
                <View style={{ gap: 8 }} accessibilityRole="radiogroup">
                  <Choice label={c.rideAlone} icon="car" selected={shareChoice === 'solo'} onPress={() => setShareChoice('solo')} />
                  <Choice label={c.shareStrangers} icon="people" selected={shareChoice === 'open'} onPress={() => setShareChoice('open')} />
                  <Choice label={c.shareFriends} icon="share" selected={shareChoice === 'group'} onPress={() => setShareChoice('group')} />
                </View>
                {shareChoice !== 'solo' && shareNote && (
                  <Body muted size={14}>
                    {shareNote}
                  </Body>
                )}
              </View>
            ) : tooManyToShare && sharing ? (
              <Body muted size={14}>
                {c.shareTooMany(sharing.max_seats - 1)}
              </Body>
            ) : null}

            <View style={{ gap: 10 }}>
              <Body bold>{c.payWith}</Body>
              <View style={styles.pair} accessibilityRole="radiogroup">
                <Choice label={c.cash} icon="cash" selected={!needsCard} onPress={() => setNeedsCard(false)} style={{ flex: 1 }} />
                <Choice label={c.card} icon="card" selected={needsCard} onPress={() => setNeedsCard(true)} style={{ flex: 1 }} />
              </View>
              <Body muted size={14}>
                {needsCard ? c.cardNote : c.cashNote(fare ?? '')}
              </Body>
            </View>

            <View>
              {!name && <Field label={c.yourName} value={nameInput} onChangeText={setNameInput} autoComplete="given-name" />}
              <Field
                label={c.pickupNote}
                placeholder={c.pickupNoteHint}
                value={pickupNote}
                onChangeText={setPickupNote}
                maxLength={200}
              />
              <Field
                label={c.dropoffNote}
                placeholder={c.dropoffNoteHint}
                value={dropoffNote}
                onChangeText={setDropoffNote}
                maxLength={200}
              />
            </View>
            <ErrorText>{error}</ErrorText>
          </ScrollView>
          <View style={[styles.footer, pad]}>
            <Button
              title={invite ? c.joinRide : c.requestRide}
              right={fare ? `${fare} · ${needsCard ? c.cardLower : c.cashLower}` : undefined}
              onPress={() => book()}
              loading={busy}
              disabled={!quote || joinBlocked}
            />
          </View>
        </KeyboardAvoidingView>
        {fill && (
          <Sheet open={fillAsk} onClose={() => setFillAsk(false)} closeLabel={c.close}>
            <Heading size={22}>{c.fillAsk(formatRand(fill.fare_cents))}</Heading>
            <Body color={colors.ink2}>
              {c.fillAskBody(
                fill.hotspot,
                c.seatsLeft(fill.seats_left, fill.seats),
                c.leavesBy(clockTime(fill.leave_by)),
              )}
            </Body>
            <Button title={c.fillWait(formatRand(fill.fare_cents))} variant="dark" onPress={() => book('wait')} loading={busy} />
            <Button title={c.fillAlone(fare ?? '')} variant="outline" onPress={() => book('alone')} disabled={busy} />
          </Sheet>
        )}
      </Screen>
    );
  }

  // ---------------------------------------------------------------------------
  // Where to?
  // ---------------------------------------------------------------------------
  const first = name?.split(' ')[0];
  return (
    <Screen>
      {/* Android draws edge to edge, so the screen doesn't shrink for the keyboard on its own. */}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView
          ref={homeScroll}
          contentContainerStyle={[styles.home, { padding: L.gutter }, searching && { minHeight: L.height * 1.5 }]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.header}>
            <Wordmark size={24} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={c.settings}
              onPress={() => setSettingsOpen(true)}
              style={styles.profile}
            >
              {first ? (
                <Text style={styles.profileText} maxFontSizeMultiplier={maxScale.fixed}>
                  {first[0]?.toUpperCase()}
                </Text>
              ) : (
                <Icon name="user" size={22} />
              )}
            </Pressable>
          </View>

          <View>
            {first && (
              <Body muted size={18}>
                {c.hi(first)}
              </Body>
            )}
            <Display size={34}>{c.whereToday}</Display>
          </View>

          <View style={styles.ends}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${c.pickUp}: ${pickupText ?? c.whereAreYou}. ${c.change}`}
              onPress={() => openSearch('pickup')}
              style={[styles.end, styles.endTop, searching && setting === 'pickup' && styles.endActive]}
            >
              <Icon name="dot" size={22} />
              <View style={{ flex: 1 }}>
                <Label>{c.pickUp}</Label>
                <Body bold size={17}>
                  {pickupText ?? c.whereAreYou}
                </Body>
              </View>
              <Text style={styles.link} maxFontSizeMultiplier={maxScale.button}>
                {c.change}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${c.whereTo} ${dropoffLabel ?? ''}`}
              onPress={() => openSearch('dropoff')}
              style={[styles.end, searching && setting === 'dropoff' && styles.endActive]}
            >
              <Icon name="square" size={22} strokeWidth={2.6} />
              <Text
                style={[styles.whereTo, !dropoffLabel && { color: colors.stone }]}
                numberOfLines={3}
                maxFontSizeMultiplier={maxScale.heading}
              >
                {dropoffLabel ?? c.whereTo}
              </Text>
            </Pressable>
          </View>

          {invite ? (
            <Notice tone="highlight" icon="people" border>
              <Body bold>{c.joining(nameList(invite.riders.map((r) => r.first_name), c.and))}</Body>
              <Pressable accessibilityRole="button" onPress={stopJoining} hitSlop={8} style={styles.linkButton}>
                <Text style={styles.link} maxFontSizeMultiplier={maxScale.button}>
                  {c.dontJoin}
                </Text>
              </Pressable>
            </Notice>
          ) : (
            <Pressable accessibilityRole="button" onPress={() => setCodeOpen(true)} style={styles.infoRow}>
              <Icon name="people" size={22} color={colors.atlantic} strokeWidth={2.2} />
              <Body bold size={15} style={{ flex: 1 }}>
                {c.haveCode}
              </Body>
              <Icon name="chevron" size={22} color={colors.stone} />
            </Pressable>
          )}

          {!searching && nearby.length > 0 && (
            <View style={{ gap: 8 }}>
              <Heading size={16}>{c.fillingNear}</Heading>
              {nearby.map((r) => (
                <Card key={r.ride_id} tint={colors.sand} style={{ gap: 6 }}>
                  <View style={styles.inline}>
                    <Icon name="people" size={22} />
                    <Heading size={18} style={{ flex: 1 }}>
                      {c.fillingAt(r.hotspot)}
                    </Heading>
                  </View>
                  <Body bold>{c.seatsLeft(r.seats_left, r.seats)}</Body>
                  <Body color={colors.ink2}>
                    {c.leavesBy(clockTime(r.leave_by))} · {c.away(formatDistance(r.away_m))}
                  </Body>
                  <Button
                    title={c.bookSlot}
                    variant="dark"
                    size="medium"
                    onPress={() => openSearch('dropoff')}
                  />
                </Card>
              ))}
            </View>
          )}

          {locationError && (
            <Notice tone="warn" icon="locate">
              {locationError === 'denied' ? c.locationDenied : c.locationFailed}
            </Notice>
          )}

          {searching ? (
            <Card
              border="ink"
              onLayout={(e) => {
                searchY.current = e.nativeEvent.layout.y;
                showSearch();
              }}
            >
              <PlaceSearch
                key={setting}
                end={setting}
                label={setting === 'pickup' ? c.searchPickup : c.searchDropoff}
                near={me ?? pickup}
                recent={setting === 'pickup' ? recent.filter(canPickUpAt(pickupArea)) : recent}
                saved={
                  setting === 'pickup'
                    ? Object.fromEntries(Object.entries(saved).filter(([, p]) => !!p && canPickUpAt(pickupArea)(p)))
                    : saved
                }
                onSave={(kind, place) => savePlace(kind, place).then(setSaved)}
                onPick={pickPlace}
                options={[
                  ...(setting === 'pickup' && me ? [{ key: 'me', title: c.useMyLocation, icon: 'locate' as const, onPress: useMyLocation }] : []),
                  { key: 'map', title: c.chooseOnMap, icon: 'map' as const, onPress: chooseOnMap },
                ]}
              />
            </Card>
          ) : (
            (recent.length > 0 || saved.home || saved.work) && (
              <View style={{ gap: 8 }}>
                <View style={styles.sectionHead}>
                  <Heading size={16}>{c.yourPlaces}</Heading>
                  <Body muted size={14}>
                    {c.fixedFares}
                  </Body>
                </View>
                {[
                  ...(saved.home ? [{ p: saved.home, icon: 'home' as const, title: c.savedHome }] : []),
                  ...(saved.work ? [{ p: saved.work, icon: 'pin' as const, title: c.savedWork }] : []),
                  ...recent
                    .filter((p) => p.id !== saved.home?.id && p.id !== saved.work?.id)
                    .slice(0, 4)
                    .map((p) => ({ p, icon: 'clock' as const, title: p.name })),
                ].map(({ p, icon, title }) => (
                  <RowButton
                    key={`${icon}:${p.id}`}
                    title={title}
                    subtitle={title === p.name ? p.detail : p.name}
                    onPress={async () => {
                      // A Google place kept past 30 days is looked up again first.
                      let place: Place;
                      try {
                        place = await resolvePlace(p, null);
                      } catch {
                        openSearch('dropoff');
                        return;
                      }
                      setSetting('dropoff');
                      setDropoff({ lat: place.lat, lng: place.lng });
                      setDropoffLabel(place.name);
                      rememberPlace(place).then(setRecent);
                      if (pickup) setConfirming(true);
                    }}
                    left={
                      <View style={styles.placeIcon}>
                        <Icon name={icon} size={22} />
                      </View>
                    }
                  />
                ))}
              </View>
            )
          )}

          {showMap && (
            <View style={{ gap: 8 }}>
              <Body muted size={14}>
                {setting === 'pickup' ? c.tapMapPickup : c.tapMapDropoff}
              </Body>
              <TripMap
                markers={markers}
                onTap={onTap}
                fitKey={pickup && !dropoff ? 'pickup' : 'both'}
                style={{ height: Math.max(220, Math.min(320, L.height * 0.42)) }}
              />
            </View>
          )}

          <Pressable accessibilityRole="button" onPress={toggleMap} style={styles.infoRow}>
            <Icon name="map" size={22} color={colors.atlantic} strokeWidth={2.2} />
            <Body size={15} style={{ flex: 1 }}>
              {showMap ? c.dataSaverOff : c.dataSaverOn}
            </Body>
            <Text style={styles.link} maxFontSizeMultiplier={maxScale.button}>
              {showMap ? c.hideMap : c.showMap}
            </Text>
          </Pressable>
          <View style={styles.infoRow}>
            <Icon name="cash" size={22} color={colors.atlantic} strokeWidth={2.2} />
            <Body size={15} style={{ flex: 1 }}>
              {c.payDriverDirect}
            </Body>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Settings open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <JoinWithCode open={codeOpen} onClose={() => setCodeOpen(false)} onFound={startJoining} />
    </Screen>
  );
}

/** Asks for a friend's 4-digit ride code and finds their ride. */
function JoinWithCode({
  open,
  onClose,
  onFound,
}: {
  open: boolean;
  onClose: () => void;
  onFound: (ride: SharedRideInvite) => void;
}) {
  const c = useCopy();
  const errorText = useErrorText();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = parseShareCode(code);

  async function find() {
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      onFound(await sharedRideByCode(valid));
      setCode('');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} closeLabel={c.close}>
      <Heading size={22}>{c.joinCodeTitle}</Heading>
      <Body color={colors.ink2}>{c.joinCodeBody}</Body>
      <Field
        label={c.joinCodeLabel}
        value={code}
        onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 4))}
        keyboardType="number-pad"
        maxLength={4}
        autoFocus
      />
      <ErrorText>{error}</ErrorText>
      <Button title={c.findRide} onPress={find} loading={busy} disabled={!valid} />
      <Button title={c.close} variant="quiet" onPress={onClose} />
    </Sheet>
  );
}

/** Language and sign out, from the profile button. */
function Settings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const c = useCopy();
  return (
    <Sheet open={open} onClose={onClose} closeLabel={c.close}>
      <Heading size={22}>{c.settings}</Heading>
      <View style={[styles.inline, { flexWrap: 'wrap' }]}>
        <Body bold style={{ flex: 1 }}>
          {c.language}
        </Body>
        <LangSwitch />
      </View>
      <Button title={c.signOut} icon="signOut" variant="outline" onPress={() => supabase.auth.signOut()} />
      <Button title={c.close} variant="quiet" onPress={onClose} />
    </Sheet>
  );
}

/** Width, height and radius for a circle of this size. */
const round = (size: number) => ({ width: size, height: size, borderRadius: size / 2 });

const styles = StyleSheet.create({
  home: { padding: 20, paddingBottom: 40, gap: 16 },
  page: { padding: 20, paddingTop: 4, paddingBottom: 24, gap: 18 },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  profile: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 2,
    borderColor: colors.ink,
    backgroundColor: colors.chalk,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileText: { fontFamily: fonts.heading, fontSize: 18, color: colors.ink },
  ends: { backgroundColor: colors.chalk, borderRadius: 20, borderWidth: 3, borderColor: colors.ink, overflow: 'hidden' },
  end: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14, minHeight: 60 },
  endTop: { borderBottomWidth: 1, borderColor: colors.dune },
  endActive: { backgroundColor: colors.highlight },
  whereTo: { fontFamily: fonts.bold, fontSize: 20, color: colors.ink, flex: 1 },
  link: { fontFamily: fonts.bold, fontSize: 15, color: colors.atlantic, textDecorationLine: 'underline' },
  linkButton: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 4 },
  placeIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.sand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.chalk,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 52,
  },
  fareRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 },
  working: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 20 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pair: { flexDirection: 'row', gap: 10 },
  notHere: {
    alignSelf: 'center',
    borderWidth: 4,
    borderStyle: 'dashed',
    borderColor: colors.stone,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 8,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    backgroundColor: colors.chalk,
    borderWidth: 2,
    borderColor: colors.dune,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipText: { fontFamily: fonts.bold, fontSize: 15, color: colors.ink },
});
