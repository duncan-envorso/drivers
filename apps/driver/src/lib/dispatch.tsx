import {
  TRIP_ERROR_MESSAGES,
  isActiveTrip,
  isDriverShare,
  locationPolicy,
  shouldBroadcast,
  type DriverCurrent,
  type LatLng,
  type PaymentMethod,
  type TripStatus,
} from '@drivers/shared';
import type { RealtimeChannel } from '@supabase/supabase-js';
import * as Location from 'expo-location';
import { useKeepAwake } from 'expo-keep-awake';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState, Vibration } from 'react-native';
import { useAuth } from './auth';
import { HintError } from './errors';
import { supabase } from './supabase';

/**
 * While the driver is online this:
 * - watches the phone's position and stores it every 60 s (every 30 s on a
 *   trip), which is how dispatch finds the nearest driver;
 * - listens on the driver's own Realtime channel for new offers;
 * - on a trip, broadcasts the position on the trip's channel so the rider
 *   sees the car move, as often as locationPolicy() allows. On a shared ride
 *   that's every rider's trip channel.
 *
 * Location only updates while the app is open. Tracking with the screen off
 * needs a development build with background location, which can come later.
 */

const TICK_MS = 5_000;
const FALLBACK_POLL_MS = 10_000;

interface DispatchState {
  current: DriverCurrent | null;
  /** Problems with location: no permission, no GPS signal, or it wouldn't start. */
  locationError: 'denied' | 'gps' | 'failed' | null;
  /** True while Realtime is connected; when false the app polls instead. */
  live: boolean;
  refresh: () => Promise<void>;
  respond: (offerId: string, accept: boolean) => Promise<void>;
  /** Moves the current trip on, or one rider's trip on a shared ride. */
  advance: (to: TripStatus, paidBy?: PaymentMethod, tripId?: string) => Promise<void>;
  cancel: (reason?: string, tripId?: string) => Promise<void>;
  /** Opens seats in the car where the driver is parked, at a hotspot. */
  startFill: (seats: number) => Promise<void>;
  /** Leave now with whoever booked. */
  leaveNow: () => Promise<void>;
  /** Stop filling an empty car. */
  stopFill: () => Promise<void>;
  /** The home screen tells the provider whether the driver is online. */
  setOnline: (online: boolean) => void;
}

const DispatchContext = createContext<DispatchState | null>(null);

export const useDispatch = () => {
  const ctx = useContext(DispatchContext);
  if (!ctx) throw new Error('useDispatch outside DispatchProvider');
  return ctx;
};

function fail(error: { message: string; hint?: string | null }): never {
  const hint = error.hint ?? null;
  throw new HintError((hint && TRIP_ERROR_MESSAGES[hint]) || error.message, hint);
}

export function DispatchProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [online, setOnline] = useState(false);
  const [current, setCurrent] = useState<DriverCurrent | null>(null);
  const [locationError, setLocationError] = useState<'denied' | 'gps' | 'failed' | null>(null);
  const [live, setLive] = useState(false);

  const position = useRef<(LatLng & { heading: number | null; accuracy: number | null }) | null>(null);
  const lastStored = useRef(0);
  const lastBroadcast = useRef<{ at: number; position: LatLng } | null>(null);
  const tripChannels = useRef<RealtimeChannel[]>([]);
  const lastOfferId = useRef<string | null>(null);

  const tripId = current?.trip?.id ?? null;
  const tripStatus = current?.trip?.status ?? null;
  // Every rider still in the car or waiting, for a shared ride; else just this trip.
  const shared = current?.trip?.shared;
  const channelKey = tripId
    ? (isDriverShare(shared)
        ? shared.riders.filter((r) => isActiveTrip(r.status)).map((r) => r.trip_id)
        : [tripId]
      )
        .sort()
        .join(',')
    : '';

  const apply = useCallback((next: DriverCurrent) => {
    if (next.offer && next.offer.id !== lastOfferId.current) {
      Vibration.vibrate([0, 400, 200, 400]);
    }
    lastOfferId.current = next.offer?.id ?? null;
    setCurrent(next);
  }, []);

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.rpc('driver_current');
    if (!error && data) apply(data as DriverCurrent);
  }, [apply]);

  // ---------------------------------------------------------------- location
  useEffect(() => {
    if (!online) return;
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        setLocationError('denied');
        return;
      }
      setLocationError(null);
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: TICK_MS, distanceInterval: 10 },
        (loc) => {
          position.current = {
            lat: loc.coords.latitude,
            lng: loc.coords.longitude,
            heading: loc.coords.heading ?? null,
            accuracy: loc.coords.accuracy ?? null,
          };
        },
        () => setLocationError('gps'),
      );
      if (cancelled) sub.remove();
    })().catch(() => setLocationError('failed'));
    return () => {
      cancelled = true;
      sub?.remove();
      position.current = null;
      lastStored.current = 0;
    };
  }, [online]);

  // Every few seconds: store the position when due, broadcast it when due.
  useEffect(() => {
    if (!online) return;
    const id = setInterval(async () => {
      const pos = position.current;
      if (!pos) return;
      const now = Date.now();
      const policy = locationPolicy(tripStatus);

      if (tripChannels.current.length > 0 && shouldBroadcast(policy, lastBroadcast.current, now, pos)) {
        lastBroadcast.current = { at: now, position: { lat: pos.lat, lng: pos.lng } };
        for (const channel of tripChannels.current) {
          channel.send({
            type: 'broadcast',
            event: 'location',
            payload: { lat: pos.lat, lng: pos.lng, heading: pos.heading, at: new Date(now).toISOString() },
          });
        }
      }

      if (now - lastStored.current >= policy.storeEverySeconds * 1000) {
        lastStored.current = now;
        const { data, error } = await supabase.rpc('update_driver_location', {
          p_lat: pos.lat,
          p_lng: pos.lng,
          p_heading: pos.heading,
          p_accuracy_m: pos.accuracy,
        });
        if (!error && data) apply(data as DriverCurrent);
        else lastStored.current = 0; // try again next tick
      }
    }, TICK_MS);
    return () => clearInterval(id);
  }, [online, tripStatus, apply]);

  // ---------------------------------------------------------------- offers channel
  useEffect(() => {
    if (!online || !userId) return;
    let channel: RealtimeChannel | null = null;
    let cancelled = false;
    (async () => {
      await supabase.realtime.setAuth();
      if (cancelled) return;
      channel = supabase
        .channel(`driver:${userId}`, { config: { private: true } })
        .on('broadcast', { event: 'offer' }, () => refresh())
        .on('broadcast', { event: 'offer_closed' }, () => refresh())
        // A rider booked a seat in the car being filled, or left, or it left.
        .on('broadcast', { event: 'fill' }, () => refresh())
        .subscribe((status) => setLive(status === 'SUBSCRIBED'));
    })();
    refresh();
    return () => {
      cancelled = true;
      setLive(false);
      if (channel) supabase.removeChannel(channel);
    };
  }, [online, userId, refresh]);

  // ---------------------------------------------------------------- trip channels
  useEffect(() => {
    if (!channelKey) return;
    const channels: RealtimeChannel[] = [];
    let cancelled = false;
    (async () => {
      await supabase.realtime.setAuth();
      if (cancelled) return;
      for (const id of channelKey.split(',')) {
        const channel = supabase
          .channel(`trip:${id}`, { config: { private: true, broadcast: { self: false } } })
          .on('broadcast', { event: 'status' }, () => refresh())
          .subscribe((status) => {
            const others = tripChannels.current.filter((c) => c !== channel);
            tripChannels.current = status === 'SUBSCRIBED' ? [...others, channel] : others;
          });
        channels.push(channel);
      }
    })();
    lastBroadcast.current = null;
    return () => {
      cancelled = true;
      tripChannels.current = [];
      for (const channel of channels) supabase.removeChannel(channel);
    };
  }, [channelKey, refresh]);

  // ---------------------------------------------------------------- fallbacks
  // Poll when Realtime is down, and whenever an offer is open so its expiry
  // shows promptly.
  useEffect(() => {
    if (!online && !tripId) return;
    if (live && !current?.offer) return;
    const id = setInterval(refresh, FALLBACK_POLL_MS);
    return () => clearInterval(id);
  }, [online, tripId, live, current?.offer, refresh]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  // Load an active trip after a restart even before going online.
  useEffect(() => {
    if (userId) refresh();
  }, [userId, refresh]);

  // ---------------------------------------------------------------- actions
  const respond = useCallback(
    async (offerId: string, accept: boolean) => {
      const { data, error } = await supabase.rpc('respond_to_offer', { p_offer_id: offerId, p_accept: accept });
      if (error) fail(error);
      const next = data as DriverCurrent;
      apply(next);
      if (accept && next.offer_gone) throw new HintError('Too late: this request has gone to another driver.', 'offer_gone');
    },
    [apply],
  );

  const advance = useCallback(
    async (to: TripStatus, paidBy?: PaymentMethod, id?: string) => {
      const target = id ?? tripId;
      if (!target) return;
      const { error } = await supabase.rpc('advance_trip', { p_trip_id: target, p_to: to, p_paid_by: paidBy ?? null });
      if (error) fail(error);
      await refresh();
    },
    [tripId, refresh],
  );

  const cancel = useCallback(
    async (reason?: string, id?: string) => {
      const target = id ?? tripId;
      if (!target) return;
      const { error } = await supabase.rpc('cancel_trip', { p_trip_id: target, p_reason: reason ?? null });
      if (error) fail(error);
      await refresh();
    },
    [tripId, refresh],
  );

  const fillAction = useCallback(
    async (fn: 'start_fill' | 'fill_leave_now' | 'stop_fill', args: Record<string, unknown> = {}) => {
      const { data, error } = await supabase.rpc(fn, args);
      if (error) fail(error);
      apply(data as DriverCurrent);
    },
    [apply],
  );
  const startFill = useCallback((seats: number) => fillAction('start_fill', { p_seats: seats }), [fillAction]);
  const leaveNow = useCallback(() => fillAction('fill_leave_now'), [fillAction]);
  const stopFill = useCallback(() => fillAction('stop_fill'), [fillAction]);

  const value = useMemo<DispatchState>(
    () => ({ current, locationError, live, refresh, respond, advance, cancel, startFill, leaveNow, stopFill, setOnline }),
    [current, locationError, live, refresh, respond, advance, cancel, startFill, leaveNow, stopFill],
  );

  return (
    <DispatchContext.Provider value={value}>
      {online || tripId ? <KeepAwake /> : null}
      {children}
    </DispatchContext.Provider>
  );
}

/** Keeps the screen on while online, so location keeps flowing. */
function KeepAwake() {
  useKeepAwake('dispatch');
  return null;
}

