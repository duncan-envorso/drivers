import 'server-only';
import { randomUUID } from 'node:crypto';
import {
  canAskGoogle,
  needsGoogle,
  phoneFromWhatsApp,
  roadDistanceMetres,
  type FareQuote,
  type FillNearby,
  type Lang,
  type Place,
  type PlaceSuggestion,
  type SharedQuote,
  type SharedRideInvite,
  type Trip,
  type TripStatus,
} from '@drivers/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/lib/env';
import { googleAutocomplete, googleKey, googlePlacePosition } from '@/lib/google-places';
import { getPickupArea } from '@/lib/pickup-area';
import { nameForPoint, searchPhoton } from '@/lib/place-search';
import { trackingUrl } from '@/lib/tracking';
import { sendMessage, type IncomingMessage } from '@/lib/whatsapp';
import { handleMessage, TripError, type ChatDeps, type Conversation, type RecentTrip } from './chat';
import { toCloudApi, type Outgoing } from './messages';
import { tripUpdateMessage } from './trip-messages';

/**
 * The WhatsApp ride chat wired to Supabase, the place search and the Cloud
 * API. The chat itself (chat.ts) knows nothing about any of them.
 */

interface RpcError {
  message: string;
  hint?: string | null;
}

function tripError(error: RpcError): TripError {
  return new TripError(error.message, error.hint ?? null);
}

async function rpc<T>(db: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw tripError(error);
  return data as T;
}

export function chatDeps(db: SupabaseClient, origin: string): ChatDeps {
  return {
    async searchPlaces(q, near, session, googleOnly, end) {
      const within = end === 'pickup' ? await getPickupArea() : null;
      const google = !!googleKey() && canAskGoogle(q);
      if (googleOnly) {
        if (!google) return { places: [], canSearchMore: false };
        try {
          return { places: await googleAutocomplete(q, near, session, within), canSearchMore: false };
        } catch (err) {
          console.error('google place search failed', err);
          return null;
        }
      }
      let photon: Place[] | null = null;
      try {
        photon = await searchPhoton(q, near, within);
      } catch (err) {
        console.error('place search failed', err);
      }
      // As in /api/places: Google only for a house number OpenStreetMap lacks,
      // and, since a WhatsApp search is one deliberate message rather than
      // typing, when OpenStreetMap finds nothing.
      let fromGoogle: PlaceSuggestion[] = [];
      if (google && (!photon || photon.length === 0 || needsGoogle(q, photon))) {
        try {
          fromGoogle = await googleAutocomplete(q, near, session, within);
        } catch (err) {
          console.error('google place search failed', err);
        }
      }
      if (!photon && fromGoogle.length === 0) return null;
      return { places: [...fromGoogle, ...(photon ?? [])], canSearchMore: google && fromGoogle.length === 0 };
    },
    async placePosition(placeId, session) {
      try {
        return await googlePlacePosition(placeId, session);
      } catch (err) {
        console.error('google place details failed', err);
        return null;
      }
    },
    placeName: nameForPoint,
    roadDistance: (from, to) => roadDistanceMetres(from, to, { timeoutMs: 4000 }),
    quote: (riderId, pickup, dropoff, roadM, passengers) =>
      rpc<FareQuote>(db, 'wa_quote', {
        p_rider: riderId,
        p_pickup_lat: pickup.lat,
        p_pickup_lng: pickup.lng,
        p_dropoff_lat: dropoff.lat,
        p_dropoff_lng: dropoff.lng,
        p_road_distance_m: roadM,
        p_passengers: passengers,
      }),
    requestTrip: (riderId, b) =>
      rpc<Trip>(db, 'wa_request_trip', {
        p_rider: riderId,
        p_pickup_lat: b.pickup.lat,
        p_pickup_lng: b.pickup.lng,
        p_dropoff_lat: b.dropoff.lat,
        p_dropoff_lng: b.dropoff.lng,
        p_pickup_note: b.pickup.name,
        p_dropoff_note: b.dropoff.name,
        p_needs_card: b.needsCard,
        p_road_distance_m: b.roadM,
        p_quoted_fare_cents: b.quotedFareCents,
        p_passengers: b.passengers,
      }),
    quoteShared: (riderId, pickup, dropoff, roadM, passengers, rideId) =>
      rpc<SharedQuote>(db, 'wa_quote_shared', {
        p_rider: riderId,
        p_pickup_lat: pickup.lat,
        p_pickup_lng: pickup.lng,
        p_dropoff_lat: dropoff.lat,
        p_dropoff_lng: dropoff.lng,
        p_road_distance_m: roadM,
        p_passengers: passengers,
        p_ride_id: rideId,
      }),
    rideByCode: (riderId, code) =>
      rpc<SharedRideInvite>(db, 'wa_shared_ride_by_code', { p_rider: riderId, p_code: code }),
    requestSharedTrip: (riderId, b) =>
      rpc<Trip>(db, 'wa_request_shared_trip', {
        p_rider: riderId,
        p_pickup_lat: b.pickup.lat,
        p_pickup_lng: b.pickup.lng,
        p_dropoff_lat: b.dropoff.lat,
        p_dropoff_lng: b.dropoff.lng,
        p_pickup_note: b.pickup.name,
        p_dropoff_note: b.dropoff.name,
        p_needs_card: b.needsCard,
        p_road_distance_m: b.roadM,
        p_quoted_fare_cents: b.quotedFareCents,
        p_passengers: b.passengers,
        p_mode: b.mode,
        p_ride_id: b.rideId,
      }),
    fillRidesNear: (riderId, at) =>
      rpc<FillNearby[]>(db, 'wa_fill_rides_near', { p_rider: riderId, p_lat: at.lat, p_lng: at.lng }),
    bookFillSlot: (riderId, b) =>
      rpc<Trip>(db, 'wa_book_fill_slot', {
        p_rider: riderId,
        p_ride_id: b.rideId,
        p_dropoff_lat: b.dropoff.lat,
        p_dropoff_lng: b.dropoff.lng,
        p_dropoff_note: b.dropoff.name,
        p_needs_card: b.needsCard,
        p_quoted_fare_cents: b.quotedFareCents,
        p_passengers: b.passengers,
      }),
    currentTrip: (riderId) => rpc<Trip | null>(db, 'wa_current_trip', { p_rider: riderId }),
    cancelTrip: (riderId, tripId) => rpc<Trip>(db, 'wa_cancel_trip', { p_rider: riderId, p_trip_id: tripId }),
    recentTrips: (riderId) => rpc<RecentTrip[]>(db, 'wa_recent_trips', { p_rider: riderId, p_limit: 5 }),
    trackingUrl: (tripId, lang) => trackingUrl(origin, tripId, env.trackingSecret(), lang),
    newSession: () => randomUUID(),
  };
}

/** The address links in messages point at. */
export function siteOrigin(request: Request): string {
  return env.publicSiteUrl() ?? new URL(request.url).origin;
}

// ---------------------------------------------------------------------------
// Riders and conversations
// ---------------------------------------------------------------------------

/**
 * The rider for a WhatsApp number, made on first contact. Uses the same hidden
 * sign-in email as the app's WhatsApp sign-in, so the same person signing in
 * to the rider app later gets the same account and trips.
 */
export async function findOrCreateRider(db: SupabaseClient, phone: string, profileName: string | null): Promise<string> {
  const name = profileName?.trim().slice(0, 80) || null;
  const find = async () => {
    const { data, error } = await db.from('profiles').select('id, full_name').eq('phone', phone).maybeSingle();
    if (error) throw error;
    return data as { id: string; full_name: string | null } | null;
  };

  let profile = await find();
  if (!profile) {
    const { error } = await db.auth.admin.createUser({
      phone,
      phone_confirm: true,
      email: `${phone.replace(/\D/g, '')}@${env.phoneLoginEmailDomain()}`,
      email_confirm: true,
      user_metadata: name ? { full_name: name } : {},
    });
    // A message handled at the same moment may have made it first.
    if (error && !/already/i.test(error.message)) throw error;
    profile = await find();
    if (!profile) throw new Error('Rider profile missing after sign-up');
  } else if (!profile.full_name && name) {
    // Drivers see the rider's first name.
    await db.from('profiles').update({ full_name: name }).eq('id', profile.id);
  }
  return profile.id;
}

interface ConversationRow {
  phone: string;
  rider_id: string;
  lang: Lang;
  state: Conversation['state'];
  data: Conversation['data'];
  version: number;
  state_expires_at: string | null;
}

const fromRow = (r: ConversationRow): Conversation => ({
  phone: r.phone,
  riderId: r.rider_id,
  lang: r.lang,
  state: r.state,
  data: r.data ?? {},
  version: r.version,
  stateExpiresAt: r.state_expires_at,
});

export async function loadConversation(db: SupabaseClient, phone: string, riderId: string): Promise<Conversation> {
  const { error: insertError } = await db
    .from('whatsapp_conversations')
    .upsert({ phone, rider_id: riderId }, { onConflict: 'phone', ignoreDuplicates: true });
  if (insertError) throw insertError;
  const { data, error } = await db.from('whatsapp_conversations').select('*').eq('phone', phone).single();
  if (error) throw error;
  return fromRow(data as ConversationRow);
}

/** Saves only if nobody else changed it since it was loaded. */
export async function saveConversation(db: SupabaseClient, conv: Conversation, loadedVersion: number, now: Date) {
  const { data, error } = await db
    .from('whatsapp_conversations')
    .update({
      lang: conv.lang,
      state: conv.state,
      data: conv.data,
      version: conv.version,
      state_expires_at: conv.stateExpiresAt,
      last_inbound_at: now.toISOString(),
    })
    .eq('phone', conv.phone)
    .eq('version', loadedVersion)
    .select('phone');
  if (error) throw error;
  return data.length === 1;
}

/** True the first time a message id is seen. Meta sometimes delivers twice. */
export async function firstDelivery(db: SupabaseClient, messageId: string): Promise<boolean> {
  const { error } = await db.from('whatsapp_inbound').insert({ message_id: messageId.slice(0, 200) });
  if (!error) return true;
  if (error.code === '23505') return false;
  throw error;
}

// ---------------------------------------------------------------------------
// Running it
// ---------------------------------------------------------------------------

export interface Sender {
  accessToken: string;
  phoneNumberId: string;
}

export async function sendAll(to: string, replies: Outgoing[], sender: Sender): Promise<boolean> {
  let ok = true;
  // One at a time, so they arrive in order.
  for (const r of replies) ok = (await sendMessage(to, toCloudApi(r), sender)) && ok;
  return ok;
}

/** Handles one message to the ride chat and sends the answer. */
export async function runChat(
  db: SupabaseClient,
  message: IncomingMessage,
  sender: Sender,
  origin: string,
  now = new Date(),
): Promise<void> {
  const phone = phoneFromWhatsApp(message.from);
  if (!phone) return;
  const riderId = await findOrCreateRider(db, phone, message.profileName);
  const deps = chatDeps(db, origin);

  // Two messages from one rider handled at once: the second to save loses,
  // reloads and runs again on top of the first.
  for (let attempt = 0; attempt < 2; attempt++) {
    const conv = await loadConversation(db, phone, riderId);
    const result = await handleMessage(conv, message.content, { profileName: message.profileName }, deps, now);
    if (await saveConversation(db, result.conversation, conv.version, now)) {
      await sendAll(message.from, result.replies, sender);
      return;
    }
  }
  console.error('WhatsApp chat: conversation kept changing, gave up on message', message.id);
}

/** Within WhatsApp's free 24-hour reply window, with a few minutes to spare. */
export function inServiceWindow(lastInboundAt: string | null, now = new Date()): boolean {
  if (!lastInboundAt) return false;
  return now.getTime() - new Date(lastInboundAt).getTime() < 24 * 3_600_000 - 5 * 60_000;
}

interface TripEvent {
  event_id: number;
  status: TripStatus;
  phone: string | null;
  lang: Lang | null;
  last_inbound_at: string | null;
  trip: Trip;
}

/**
 * Sends the trip updates waiting in the database. An update is skipped when
 * the trip has already moved on (the next one says what matters), when the
 * rider never chatted with us, or when their last message is more than 24
 * hours old, since a message then would no longer be a free service reply.
 */
export async function sendTripEvents(db: SupabaseClient, sender: Sender, origin: string): Promise<number> {
  let sent = 0;
  for (let round = 0; round < 5; round++) {
    const { data, error } = await db.rpc('wa_claim_trip_events', { p_limit: 20 });
    if (error) throw error;
    const events = (data ?? []) as TripEvent[];
    if (events.length === 0) break;
    for (const e of events) {
      let done = true;
      try {
        const current = e.trip.status === e.status;
        if (current && e.phone && inServiceWindow(e.last_inbound_at)) {
          const message = tripUpdateMessage(
            e.status,
            e.trip,
            e.lang ?? 'en',
            trackingUrl(origin, e.trip.id, env.trackingSecret(), e.lang ?? 'en'),
          );
          if (message) {
            const to = e.phone.replace(/^\+/, '');
            done = await sendMessage(to, toCloudApi(message), sender);
            if (done) sent++;
          }
        }
      } catch (err) {
        console.error('WhatsApp trip update failed', e.event_id, err);
        done = false;
      }
      await db.rpc('wa_finish_trip_event', { p_event_id: e.event_id, p_sent: done });
    }
  }
  return sent;
}
