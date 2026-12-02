import {
  MAX_PASSENGERS,
  TRIP_ERROR_MESSAGES,
  formatDistance,
  formatRand,
  isActiveTrip,
  roadDistanceMetres,
  type FareQuote,
  type LatLng,
  type Place,
} from '@drivers/shared';
import * as Location from 'expo-location';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { PlaceSearch } from '@/components/place-search';
import { TripMap } from '@/components/trip-map';
import { Body, Button, Card, ErrorText, Field, useTheme } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { loadRecentPlaces, rememberPlace } from '@/lib/places';
import { supabase } from '@/lib/supabase';
import { currentTrip, loadName, quoteFare, requestTrip, saveName } from '@/lib/trips';

type Setting = 'pickup' | 'dropoff';

export default function Home() {
  const t = useTheme();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';

  const [me, setMe] = useState<LatLng | null>(null);
  const [pickup, setPickup] = useState<LatLng | null>(null);
  const [dropoff, setDropoff] = useState<LatLng | null>(null);
  // What the rider sees for each end: a place name, "Your location" or "Pin on the map".
  const [pickupLabel, setPickupLabel] = useState<string | null>(null);
  const [dropoffLabel, setDropoffLabel] = useState<string | null>(null);
  // Which end a map tap sets, and whether its search is open.
  const [setting, setSetting] = useState<Setting>('dropoff');
  const [searching, setSearching] = useState(false);
  const [recent, setRecent] = useState<Place[]>([]);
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
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
  }, []);

  // The pickup starts at the rider's position.
  useEffect(() => {
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setLocationError('Allow location, or search for your pickup or tap the map.');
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
        setPickupLabel('Your location');
        return p;
      });
    })().catch(() => {
      setLocationError('Could not find you. Search for your pickup or tap the map.');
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

  useEffect(() => {
    setQuote(null);
    setQuoteError(null);
    if (!pickup || !dropoff || roadM === undefined) return;
    let stale = false;
    quoteFare(pickup, dropoff, roadM, passengers)
      .then((q) => !stale && setQuote(q))
      .catch((e) => !stale && setQuoteError(e instanceof Error ? e.message : 'Could not get a fare.'));
    return () => {
      stale = true;
    };
  }, [pickup, dropoff, roadM, passengers, requote]);

  // A pin works where streets have no names or addresses.
  const onTap = useCallback(
    (p: LatLng) => {
      setSearching(false);
      if (setting === 'pickup') {
        setPickup(p);
        setPickupLabel('Pin on the map');
        setSetting('dropoff');
      } else {
        setDropoff(p);
        setDropoffLabel('Pin on the map');
      }
    },
    [setting],
  );

  function openSearch(which: Setting) {
    setSetting(which);
    setSearching(true);
  }

  function pickPlace(place: Place) {
    const p = { lat: place.lat, lng: place.lng };
    if (setting === 'pickup') {
      setPickup(p);
      setPickupLabel(place.name);
      setLocationError(null);
    } else {
      setDropoff(p);
      setDropoffLabel(place.name);
    }
    rememberPlace(place).then(setRecent);
    // After the pickup, go straight on to where they're going.
    if (setting === 'pickup' && !dropoff) {
      setSetting('dropoff');
    } else {
      setSearching(false);
      if (setting === 'pickup') setSetting('dropoff');
    }
  }

  function useMyLocation() {
    if (!me) return;
    setPickup(me);
    setPickupLabel('Your location');
    setSearching(false);
    setSetting('dropoff');
  }

  const markers = useMemo(() => ({ pickup, dropoff, me }), [pickup, dropoff, me]);

  async function book() {
    if (!pickup || !dropoff || !quote) return;
    setBusy(true);
    setError(null);
    try {
      if (!name) {
        if (nameInput.trim().length < 2) throw new Error('Tell your driver your name.');
        await saveName(userId, nameInput);
        setName(nameInput.trim());
      }
      const trip = await requestTrip({
        pickup,
        dropoff,
        pickupNote,
        dropoffNote,
        needsCard,
        roadDistanceM: roadM ?? null,
        passengers,
        quotedFareCents: quote.fare_cents,
      });
      router.replace({ pathname: '/trip/[id]', params: { id: trip.id } });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Could not book. Try again.';
      setError(message);
      // The price moved (e.g. the night rate started): show the new one.
      if (message === TRIP_ERROR_MESSAGES.fare_changed) setRequote((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <View style={[styles.ends, { borderColor: t.border, backgroundColor: t.surface }]}>
        {(['pickup', 'dropoff'] as const).map((s) => {
          const label = s === 'pickup' ? pickupLabel : dropoffLabel;
          const active = setting === s;
          return (
            <Pressable
              key={s}
              accessibilityRole="button"
              accessibilityLabel={`${s === 'pickup' ? 'Pickup' : 'Drop-off'}: ${label ?? 'not set'}. Tap to search.`}
              accessibilityState={{ selected: active }}
              onPress={() => openSearch(s)}
              style={[
                styles.end,
                s === 'pickup' && { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: t.border },
              ]}
            >
              <View style={[styles.dot, { backgroundColor: s === 'pickup' ? '#0f6e5c' : '#a3261f' }]} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: t.muted, fontSize: 13 }}>{s === 'pickup' ? 'Pickup' : 'Drop-off'}</Text>
                <Text
                  style={{ color: label ? t.text : t.muted, fontSize: 16, fontWeight: active ? '700' : '500' }}
                  numberOfLines={1}
                >
                  {label ?? (s === 'pickup' ? 'Where are you?' : 'Where to?')}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>

      {searching ? (
        <Card>
          <PlaceSearch
            key={setting}
            label={setting === 'pickup' ? 'Search for your pickup' : 'Where are you going?'}
            near={me ?? pickup}
            recent={recent}
            onPick={pickPlace}
            options={[
              ...(setting === 'pickup' && me
                ? [{ key: 'me', title: 'Use my current location', onPress: useMyLocation }]
                : []),
              {
                key: 'map',
                title: 'Choose on the map instead',
                onPress: () => setSearching(false),
              },
            ]}
          />
        </Card>
      ) : (
        <Body muted style={{ marginBottom: 8 }}>
          {setting === 'pickup'
            ? 'Search above, or tap the map where you want to be picked up.'
            : 'Search above, or tap the map where you are going.'}
        </Body>
      )}

      <TripMap markers={markers} onTap={onTap} fitKey={pickup && !dropoff ? 'pickup' : 'both'} style={styles.map} />
      <ErrorText>{locationError}</ErrorText>

      <Card style={{ marginTop: 12 }}>
        {!pickup || !dropoff ? (
          <Body muted>
            {!pickup ? 'Set your pickup to see the price.' : 'Choose where you are going to see the price.'}
          </Body>
        ) : quote ? (
          <View style={styles.quote}>
            <View style={{ flex: 1 }}>
              <Body>
                {formatDistance(quote.distance_m)}
                {quote.distance_source === 'estimate' ? ' (about)' : ''} · {quote.from_zone}
                {quote.to_zone !== quote.from_zone ? ` → ${quote.to_zone}` : ''}
              </Body>
              <Body muted>
                {quote.passengers > 1 ? `For ${quote.passengers} people. ` : ''}
                {quote.time_band === 'night' ? 'Night rate. ' : quote.time_band === 'peak' ? 'Busy-time rate. ' : ''}
                The price is fixed when you book. Pay the driver directly.
              </Body>
            </View>
            <Text style={[styles.fare, { color: t.text }]}>{formatRand(quote.fare_cents)}</Text>
          </View>
        ) : quoteError ? (
          <ErrorText>{quoteError}</ErrorText>
        ) : (
          <Body muted>Working out the fare…</Body>
        )}
        {pickup && dropoff && (
          <View style={styles.passengers}>
            <Body style={{ flex: 1 }}>People riding</Body>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="One fewer person"
              disabled={passengers <= 1}
              onPress={() => setPassengers((n) => Math.max(1, n - 1))}
              style={[styles.step, { borderColor: t.border, opacity: passengers <= 1 ? 0.4 : 1 }]}
            >
              <Text style={[styles.stepText, { color: t.text }]}>−</Text>
            </Pressable>
            <Text style={[styles.count, { color: t.text }]} accessibilityLiveRegion="polite">
              {passengers}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="One more person"
              disabled={passengers >= MAX_PASSENGERS}
              onPress={() => setPassengers((n) => Math.min(MAX_PASSENGERS, n + 1))}
              style={[styles.step, { borderColor: t.border, opacity: passengers >= MAX_PASSENGERS ? 0.4 : 1 }]}
            >
              <Text style={[styles.stepText, { color: t.text }]}>+</Text>
            </Pressable>
          </View>
        )}
      </Card>

      {quote && (
        <Card>
          {!name && <Field label="Your first name (for the driver)" value={nameInput} onChangeText={setNameInput} />}
          <Field
            label="Where exactly? (optional)"
            placeholder="e.g. outside the Spar, blue gate"
            value={pickupNote}
            onChangeText={setPickupNote}
            maxLength={200}
          />
          <Field
            label="Drop-off note (optional)"
            placeholder="e.g. Site C taxi rank"
            value={dropoffNote}
            onChangeText={setDropoffNote}
            maxLength={200}
          />
          <View style={styles.switchRow}>
            <View style={{ flex: 1 }}>
              <Body>I'll pay by card</Body>
              <Body muted>Only drivers with a card machine will be asked.</Body>
            </View>
            <Switch value={needsCard} onValueChange={setNeedsCard} trackColor={{ true: t.accent }} />
          </View>
          <ErrorText>{error}</ErrorText>
          <Button title={`Request ride · ${formatRand(quote.fare_cents)}`} onPress={book} loading={busy} />
        </Card>
      )}

      <Button title="Sign out" variant="secondary" onPress={() => supabase.auth.signOut()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, paddingBottom: 48 },
  ends: { borderWidth: 1, borderRadius: 12, marginBottom: 12 },
  end: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 10 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  map: { height: 340 },
  quote: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  fare: { fontSize: 28, fontWeight: '800' },
  passengers: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 12 },
  step: { width: 40, height: 40, borderWidth: 1, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 22, fontWeight: '700' },
  count: { fontSize: 18, fontWeight: '700', minWidth: 20, textAlign: 'center' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 8 },
});
