/**
 * The WhatsApp ride chat. One function, handleMessage, takes where the rider
 * is in the chat and what they just sent, and returns where they are now and
 * what to send back. Booking goes through the same database functions the
 * rider app uses (behind ChatDeps), so prices, zones and dispatch are the
 * same however someone books.
 *
 *   idle ── Book a ride ──▶ pickup ──▶ (pickup_pick) ──▶ dropoff ──▶ (dropoff_pick)
 *        ──▶ passengers ──▶ confirm ── Book ──▶ idle, trip searching
 *                                    └─ Share ──▶ share_confirm ── Share ──▶ idle
 *
 * "JOIN 1234" (or "SAAM 1234") joins a friend's shared ride from any step:
 * the pickup is theirs, so it goes straight to the drop-off.
 *
 * "Hi" starts over and "cancel" stops a booking (or cancels a booked ride)
 * from any step. A booking left half way times out after 30 minutes, a
 * price after 10.
 */
import {
  clockTime,
  cleanQuery,
  formatDistance,
  formatRand,
  isActiveTrip,
  isResolvedPlace,
  MAX_PASSENGERS,
  nameList,
  savingPercent,
  isRiderShare,
  type FareQuote,
  type FillNearby,
  type FillOffer,
  type QuoteHotspot,
  type SharedQuote,
  type SharedRideInvite,
  type ShareMode,
  type Lang,
  type LatLng,
  type PaymentMethod,
  type PlaceSuggestion,
  type TimeBand,
  type Trip,
  type TripStatus,
} from '@drivers/shared';
import { CANCEL_WORDS, CHAT_COPY, GREETINGS, RIDES_WORDS, joinCode } from './copy';
import type { ListRow, Outgoing, ReplyButton } from './messages';
import { activeTripMessage, replyId } from './trip-messages';
import type { IncomingContent } from '../whatsapp';

export type ChatState =
  | 'idle'
  | 'pickup'
  | 'pickup_pick'
  | 'dropoff'
  | 'dropoff_pick'
  | 'passengers'
  | 'confirm'
  | 'share_confirm'
  | 'fill_confirm'
  | 'rides_pick';

export interface Spot extends LatLng {
  name: string;
}

export interface ChatData {
  pickup?: Spot;
  dropoff?: Spot;
  passengers?: number;
  quote?: {
    fare_cents: number;
    distance_m: number;
    distance_source: 'road' | 'estimate';
    time_band: TimeBand | null;
    road_m: number | null;
    /** The charge for the driver's empty drive back, included in fare_cents. */
    return_cents?: number;
    /** The hotspot that made it cheaper, already taken off fare_cents. */
    hotspot?: QuoteHotspot;
    /** The extra for riding alone now while a car fills here, included in fare_cents. */
    alone_extra_cents?: number;
    /** A car filling at the pickup: asked about after Book. */
    fill?: FillOffer;
  };
  /** How the rider chose to pay, while they're asked whether to wait in a filling car. */
  method?: PaymentMethod;
  /** Looking at cars filling near a pin (RIDES): the pin answers that, not a booking. */
  ridesOnly?: boolean;
  /** The cars listed for RIDES. */
  rides?: FillNearby[];
  /** The last search's results, for the list the rider picks from. */
  results?: PlaceSuggestion[];
  query?: string;
  googleAsked?: boolean;
  /** Google's billing session for the search in progress. */
  session?: string;
  /** The last booking, for "Try again" after no driver was found. */
  lastRoute?: { pickup: Spot; dropoff: Spot; passengers: number };
  /** A friend's shared ride the rider is joining with its code. */
  join?: { ride_id: string; names: string[] };
  /** The sharing offer shown: a ride to join, or null for a new open one. */
  share?: { ride_id: string | null; fare_cents: number };
}

export interface Conversation {
  phone: string;
  riderId: string;
  lang: Lang;
  state: ChatState;
  data: ChatData;
  version: number;
  stateExpiresAt: string | null;
}

export interface RecentTrip {
  id: string;
  status: TripStatus;
  fare_cents: number;
  paid_by: PaymentMethod | null;
  pickup_note: string | null;
  dropoff_note: string | null;
  from_zone: string;
  to_zone: string;
  requested_at: string;
}

/** An error the booking functions raised, with its hint (see TRIP_ERROR_MESSAGES). */
export class TripError extends Error {
  constructor(
    message: string,
    public readonly hint: string | null,
  ) {
    super(message);
  }
}

export interface ChatDeps {
  /** Null when search is down. */
  searchPlaces(
    q: string,
    near: LatLng | null,
    session: string,
    googleOnly: boolean,
    /** Pickup search only suggests places inside our zones. */
    end: 'pickup' | 'dropoff',
  ): Promise<{ places: PlaceSuggestion[]; canSearchMore: boolean } | null>;
  placePosition(googlePlaceId: string, session: string): Promise<LatLng | null>;
  /** A name for a shared pin, such as its street. */
  placeName(p: LatLng): Promise<string | null>;
  roadDistance(from: LatLng, to: LatLng): Promise<number | null>;
  quote(riderId: string, pickup: LatLng, dropoff: LatLng, roadM: number | null, passengers: number): Promise<FareQuote>;
  requestTrip(
    riderId: string,
    b: {
      pickup: Spot;
      dropoff: Spot;
      needsCard: boolean;
      roadM: number | null;
      quotedFareCents: number;
      passengers: number;
    },
  ): Promise<Trip>;
  /** The solo price and a shared ride to join, if any (rideId: a friend's ride). */
  quoteShared(
    riderId: string,
    pickup: LatLng,
    dropoff: LatLng,
    roadM: number | null,
    passengers: number,
    rideId: string | null,
  ): Promise<SharedQuote>;
  /** A friend's shared ride by its 4-digit code. */
  rideByCode(riderId: string, code: string): Promise<SharedRideInvite>;
  requestSharedTrip(
    riderId: string,
    b: {
      pickup: Spot;
      dropoff: Spot;
      needsCard: boolean;
      roadM: number | null;
      quotedFareCents: number;
      passengers: number;
      mode: ShareMode;
      rideId: string | null;
    },
  ): Promise<Trip>;
  /** Cars filling at a hotspot near a point. */
  fillRidesNear(riderId: string, at: LatLng): Promise<FillNearby[]>;
  /** Books a slot in a filling car at the most the rider agreed to. */
  bookFillSlot(
    riderId: string,
    b: { rideId: string; dropoff: Spot; needsCard: boolean; quotedFareCents: number; passengers: number },
  ): Promise<Trip>;
  /** The rider's active trip, or one that ended in the last hour. */
  currentTrip(riderId: string): Promise<Trip | null>;
  cancelTrip(riderId: string, tripId: string): Promise<Trip>;
  recentTrips(riderId: string): Promise<RecentTrip[]>;
  trackingUrl(tripId: string, lang: Lang): string;
  newSession(): string;
}

export interface ChatResult {
  conversation: Conversation;
  replies: Outgoing[];
}

export const BOOKING_MINUTES = 30;
export const QUOTE_MINUTES = 10;
const MAX_RESULTS = 8;

/** Lower case, no punctuation or emoji, single spaces: "Hi!! 👋" is "hi". */
export function normaliseWord(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Actions a button can carry from any message, however old. */
const ANY_TIME = new Set(['book', 'trips', 'lang', 'retry', 'cancel_trip']);

export function parseReplyId(id: string): { action: string; version: number | null; arg: string | null } {
  const [action = '', ver, ...rest] = id.split(':');
  const n = Number(ver);
  return { action, version: Number.isInteger(n) ? n : null, arg: rest.length ? rest.join(':') : null };
}

export async function handleMessage(
  conv: Conversation,
  content: IncomingContent,
  ctx: { profileName: string | null },
  deps: ChatDeps,
  now = new Date(),
): Promise<ChatResult> {
  const version = conv.version + 1;
  let lang: Lang = conv.lang;
  let state: ChatState = conv.state;
  let data: ChatData = { ...conv.data };
  const replies: Outgoing[] = [];
  const t = () => CHAT_COPY[lang];
  const say = (body: string) => replies.push({ kind: 'text', body });
  const id = (action: string, arg?: string) => replyId(action, version, arg);
  const firstName = ctx.profileName?.split(/\s+/)[0]?.slice(0, 30) ?? null;

  // ------------------------------------------------------------------ helpers

  const resetBooking = () => {
    state = 'idle';
    data = { lastRoute: data.lastRoute };
  };

  const activeTrip = async () => {
    const trip = await deps.currentTrip(conv.riderId);
    return trip && isActiveTrip(trip.status) ? trip : null;
  };

  const showTrip = (trip: Trip) => {
    const m = activeTripMessage(trip, lang, deps.trackingUrl(trip.id, lang), version);
    if (m) replies.push(m);
  };

  const menu = async (prefix?: string) => {
    resetBooking();
    const trip = await activeTrip();
    if (trip) {
      if (prefix) say(prefix);
      showTrip(trip);
      return;
    }
    replies.push({
      kind: 'buttons',
      body: [prefix, `${t().hello(firstName)} ${t().menuBody}`].filter(Boolean).join('\n\n'),
      footer: t().menuFooter,
      buttons: [
        { id: replyId('book', null), title: t().bookRide },
        { id: replyId('trips', null), title: t().myTrips },
        { id: replyId('lang', null, lang === 'en' ? 'af' : 'en'), title: t().otherLang },
      ],
    });
  };

  const askPickup = (prefix?: string) => {
    state = 'pickup';
    replies.push({ kind: 'location_request', body: [prefix, t().askPickup].filter(Boolean).join('\n\n') });
  };

  const askDropoff = (prefix?: string) => {
    state = 'dropoff';
    say([prefix, t().askDropoff].filter(Boolean).join('\n\n'));
  };

  const askPassengers = (prefix?: string) => {
    state = 'passengers';
    replies.push({
      kind: 'buttons',
      body: [prefix, t().askPassengers].filter(Boolean).join('\n\n'),
      buttons: [
        { id: id('pax', '1'), title: t().justMe },
        { id: id('pax', '2'), title: t().twoPeople },
        { id: id('pax', 'more'), title: t().threePlus },
      ],
    });
  };

  const resultsList = (which: 'pickup' | 'dropoff', canSearchMore: boolean) => {
    state = which === 'pickup' ? 'pickup_pick' : 'dropoff_pick';
    const rows: ListRow[] = (data.results ?? []).map((p, i) => ({
      id: id('pick', String(i)),
      title: p.name,
      description: p.detail || undefined,
    }));
    if (canSearchMore) rows.push({ id: id('more'), title: t().searchMore, description: t().searchMoreDetail });
    replies.push({ kind: 'list', body: t().whichOne(data.query ?? ''), button: t().choose, rows });
  };

  const quoteMessage = (prefix?: string) => {
    const q = data.quote!;
    const band = q.time_band === 'night' ? t().nightRate : q.time_band === 'peak' ? t().busyRate : null;
    const body = t().quote({
      fare: formatRand(q.fare_cents),
      from: data.pickup!.name,
      to: data.dropoff!.name,
      distance: formatDistance(q.distance_m),
      passengers: data.passengers ?? 1,
      band,
    });
    // "cancel" still stops it, as the footer says.
    const buttons: ReplyButton[] = [
      { id: id('confirm', 'cash'), title: t().bookCash },
      { id: id('confirm', 'card'), title: t().bookCard },
      { id: id('share'), title: t().shareRide },
    ];
    replies.push({
      kind: 'buttons',
      body: [
        prefix,
        body,
        q.hotspot ? t().hotspotPrice(formatRand(q.hotspot.off_cents), q.hotspot.name) : null,
        q.fill ? t().fillLine(q.fill.hotspot, formatRand(q.fill.fare_cents)) : null,
        q.fill && q.alone_extra_cents ? t().aloneExtra(formatRand(q.alone_extra_cents)) : null,
        q.return_cents ? t().driveBack(formatRand(q.return_cents)) : null,
        q.distance_source === 'estimate' ? t().estimate : null,
      ]
        .filter(Boolean)
        .join('\n\n'),
      footer: t().quoteExpires,
      buttons,
    });
  };

  const setQuote = (q: FareQuote, roadM: number | null) => {
    data.quote = {
      fare_cents: q.fare_cents,
      distance_m: q.distance_m,
      distance_source: q.distance_source,
      time_band: q.time_band,
      road_m: roadM,
      return_cents: q.return_cents || undefined,
      hotspot: q.hotspot || undefined,
      alone_extra_cents: q.alone_extra_cents || undefined,
      fill: q.fill || undefined,
    };
  };

  /** After Book, when a car is filling here: wait and pay at most R X, or ride alone now. */
  const fillAskMessage = (prefix?: string) => {
    const q = data.quote!;
    const f = q.fill!;
    state = 'fill_confirm';
    replies.push({
      kind: 'buttons',
      body: [
        prefix,
        t().fillAsk({
          most: formatRand(f.fare_cents),
          place: f.hotspot,
          left: t().seatsLeft(f.seats_left, f.seats),
          time: clockTime(f.leave_by),
        }),
      ]
        .filter(Boolean)
        .join('\n\n'),
      footer: t().quoteExpires,
      buttons: [
        { id: id('fwait'), title: t().fillWait(formatRand(f.fare_cents)) },
        { id: id('falone'), title: t().fillAlone(formatRand(q.fare_cents)) },
        { id: id('stop'), title: t().cancel },
      ],
    });
  };

  /** RIDES: cars filling near the pin, to pick from. */
  const showRides = async (spot: Spot) => {
    delete data.ridesOnly;
    const rides = await deps.fillRidesNear(conv.riderId, spot);
    if (rides.length === 0) return askDropoff(`${t().pickupSet(spot.name)}\n\n${t().noRides}`);
    data.rides = rides;
    state = 'rides_pick';
    replies.push({
      kind: 'list',
      body: t().ridesList(spot.name),
      button: t().choose,
      rows: [
        ...rides.map((r, i) => ({
          id: id('fslot', String(i)),
          title: r.hotspot.slice(0, 24),
          description: t()
            .ridesRow(t().seatsLeft(r.seats_left, r.seats), clockTime(r.leave_by), formatDistance(r.away_m))
            .slice(0, 72),
        })),
        { id: id('fown'), title: t().ridesOwn, description: t().ridesOwnDetail },
      ],
    });
  };

  const startRides = async () => {
    const trip = await activeTrip();
    if (trip) {
      resetBooking();
      say(t().alreadyBooked);
      showTrip(trip);
      return;
    }
    data = { lastRoute: data.lastRoute, session: deps.newSession(), ridesOnly: true };
    state = 'pickup';
    replies.push({ kind: 'location_request', body: t().ridesAsk });
  };


  const minutesText = (seconds: number) =>
    lang === 'af' ? `${Math.max(1, Math.round(seconds / 60))} minute` : `${Math.max(1, Math.round(seconds / 60))} minutes`;

  /** Share · pay cash / card, or ride alone. */
  const shareButtons = (join: boolean): ReplyButton[] => [
    { id: id('sconfirm', 'cash'), title: join ? t().joinCash : t().shareCash },
    { id: id('sconfirm', 'card'), title: join ? t().joinCard : t().shareCard },
    join ? { id: id('stop'), title: t().cancel } : { id: id('alone'), title: t().rideAlone },
  ];

  const joinQuoteMessage = (prefix?: string) => {
    const q = data.quote!;
    replies.push({
      kind: 'buttons',
      body: [
        prefix,
        t().joinQuote({
          fare: formatRand(data.share!.fare_cents),
          solo: formatRand(q.fare_cents),
          names: nameList(data.join!.names, t().and),
          to: data.dropoff!.name,
          distance: formatDistance(q.distance_m),
        }),
      ]
        .filter(Boolean)
        .join('\n\n'),
      footer: t().quoteExpires,
      buttons: shareButtons(true),
    });
  };

  /** Joining a friend's ride: their pickup, this rider's drop-off. */
  const quoteJoin = async (prefix?: string): Promise<void> => {
    const { pickup, dropoff, join } = data;
    if (!pickup || !dropoff || !join) return startBooking();
    const roadM = await deps.roadDistance(pickup, dropoff);
    let q: SharedQuote;
    try {
      q = await deps.quoteShared(conv.riderId, pickup, dropoff, roadM, data.passengers ?? 1, join.ride_id);
    } catch (err) {
      if (err instanceof TripError && err.hint === 'share_gone') {
        delete data.join;
        return doQuote(t().shareGone);
      }
      throw err;
    }
    setQuote(q.solo, roadM);
    if (q.share) {
      data.share = { ride_id: q.share.ride_id, fare_cents: q.share.fare_cents };
      data.join = { ride_id: join.ride_id, names: q.share.riders.map((r) => r.first_name) };
      state = 'share_confirm';
      return joinQuoteMessage(prefix);
    }
    // Too far off their route, or no room: offer the solo price instead.
    delete data.join;
    delete data.share;
    state = 'confirm';
    quoteMessage([prefix, q.reason === 'full' ? t().shareFull : t().shareTooFar].filter(Boolean).join('\n\n'));
  };

  /** Share · pay less: who they'd ride with and their share, or the wait for others. */
  const offerShare = async (prefix?: string): Promise<void> => {
    const { pickup, dropoff } = data;
    if (!pickup || !dropoff) return startBooking();
    const roadM = data.quote?.road_m ?? (await deps.roadDistance(pickup, dropoff));
    const q = await deps.quoteShared(conv.riderId, pickup, dropoff, roadM, data.passengers ?? 1, null);
    setQuote(q.solo, roadM);
    if (q.reason === 'off' || q.reason === 'full') {
      state = 'confirm';
      return quoteMessage(q.reason === 'off' ? t().shareOff : t().shareTooMany(q.max_seats - 1));
    }
    const solo = formatRand(q.solo.fare_cents);
    data.share = q.share
      ? { ride_id: q.share.ride_id, fare_cents: q.share.fare_cents }
      : { ride_id: null, fare_cents: q.solo.fare_cents };
    state = 'share_confirm';
    const body = q.share
      ? t().shareMatched({
          names: nameList(
            q.share.riders.map((r) => r.first_name),
            t().and,
          ),
          fare: formatRand(q.share.fare_cents),
          solo,
          pct: savingPercent(q.share.fare_cents, q.solo.fare_cents),
        })
      : t().shareNobody({ solo, wait: minutesText(q.wait_seconds) });
    replies.push({
      kind: 'buttons',
      body: [prefix, body].filter(Boolean).join('\n\n'),
      footer: t().quoteExpires,
      buttons: shareButtons(false),
    });
  };

  const doQuote = async (prefix?: string): Promise<void> => {
    const { pickup, dropoff } = data;
    const passengers = data.passengers ?? 1;
    if (!pickup) return askPickup(prefix);
    if (!dropoff) return askDropoff(prefix);
    if (data.join) return quoteJoin(prefix);
    const roadM = await deps.roadDistance(pickup, dropoff);
    try {
      const q = await deps.quote(conv.riderId, pickup, dropoff, roadM, passengers);
      setQuote(q, roadM);
      state = 'confirm';
      quoteMessage(prefix);
    } catch (err) {
      const hint = err instanceof TripError ? err.hint : null;
      if (hint === 'outside_area_pickup') {
        delete data.pickup;
        return askPickup([prefix, t().outsidePickup, t().pickAnotherPickup].filter(Boolean).join('\n\n'));
      }
      if (hint === 'outside_area_dropoff') {
        delete data.dropoff;
        return askDropoff([prefix, t().outsideDropoff, t().pickAnotherDropoff].filter(Boolean).join('\n\n'));
      }
      if (hint === 'trip_too_long') {
        delete data.dropoff;
        return askDropoff([prefix, t().tooFar, t().pickAnotherDropoff].filter(Boolean).join('\n\n'));
      }
      if (hint === 'too_close') {
        delete data.dropoff;
        return askDropoff(`${t().tooClose} ${t().pickAnotherDropoff}`);
      }
      if (!(err instanceof TripError)) console.error('WhatsApp quote failed', err);
      state = 'passengers';
      replies.push({
        kind: 'buttons',
        body: t().quoteFailed,
        buttons: [
          { id: id('requote'), title: t().tryAgain },
          { id: id('stop'), title: t().cancel },
        ],
      });
    }
  };

  const setPlace = async (which: 'pickup' | 'dropoff', spot: Spot) => {
    delete data.results;
    delete data.query;
    delete data.googleAsked;
    if (which === 'pickup') {
      data.pickup = spot;
      if (data.ridesOnly) return showRides(spot);
      const set = t().pickupSet(spot.name);
      if (!data.dropoff) return askDropoff(set);
      if (!data.passengers) return askPassengers(set);
      return doQuote(set);
    }
    data.dropoff = spot;
    const set = t().dropoffSet(spot.name);
    if (!data.passengers) return askPassengers(set);
    return doQuote(set);
  };

  const fromLocation = async (c: Extract<IncomingContent, { type: 'location' }>): Promise<Spot> => {
    const name = c.name ?? c.address ?? (await deps.placeName(c)) ?? t().sharedPin;
    return { lat: c.lat, lng: c.lng, name: name.slice(0, 120) };
  };

  const search = async (which: 'pickup' | 'dropoff', text: string, googleOnly = false) => {
    const q = cleanQuery(text);
    if (!q) {
      say(t().notAPlace);
      state = which;
      return;
    }
    data.session ??= deps.newSession();
    const near = which === 'dropoff' ? (data.pickup ?? null) : null;
    const res = await deps.searchPlaces(q, near, data.session, googleOnly, which);
    if (!res) {
      say(t().searchDown);
      state = which;
      return;
    }
    if (res.places.length === 0) {
      say(t().nothingFound(q));
      state = which;
      return;
    }
    data.results = res.places.slice(0, MAX_RESULTS).map(({ id: placeId, name, detail, lat, lng, googlePlaceId }) => ({
      id: placeId,
      name,
      detail,
      ...(typeof lat === 'number' && typeof lng === 'number' ? { lat, lng } : {}),
      ...(googlePlaceId ? { googlePlaceId } : {}),
    }));
    data.query = q;
    data.googleAsked = googleOnly;
    resultsList(which, res.canSearchMore && !googleOnly);
  };

  const pick = async (which: 'pickup' | 'dropoff', index: number) => {
    const p = data.results?.[index];
    if (!p) return reprompt();
    let position: LatLng | null = isResolvedPlace(p) ? p : null;
    if (!position && p.googlePlaceId) {
      position = await deps.placePosition(p.googlePlaceId, data.session ?? deps.newSession());
    }
    if (!position) {
      say(t().placeNotFound);
      return;
    }
    // The pick closes Google's session; the next search starts a new one.
    delete data.session;
    await setPlace(which, { lat: position.lat, lng: position.lng, name: p.name.slice(0, 120) });
  };

  const setPassengers = async (n: number) => {
    data.passengers = n;
    await doQuote();
  };

  const startBooking = async () => {
    const trip = await activeTrip();
    if (trip) {
      resetBooking();
      say(t().alreadyBooked);
      showTrip(trip);
      return;
    }
    data = { lastRoute: data.lastRoute, session: deps.newSession() };
    askPickup();
  };

  const book = async (method: PaymentMethod, alone = false) => {
    const { pickup, dropoff, quote } = data;
    if (!pickup || !dropoff || !quote) return startBooking();
    if (quote.fill && !alone) {
      data.method = method;
      return fillAskMessage();
    }
    const passengers = data.passengers ?? 1;
    try {
      const trip = await deps.requestTrip(conv.riderId, {
        pickup,
        dropoff,
        needsCard: method === 'card',
        roadM: quote.road_m,
        quotedFareCents: quote.fare_cents,
        passengers,
      });
      data.lastRoute = { pickup, dropoff, passengers };
      resetBooking();
      replies.push({
        kind: 'buttons',
        body: t().booked(method === 'card'),
        buttons: [{ id: replyId('cancel_trip', version, trip.id), title: t().cancelRide }],
      });
    } catch (err) {
      const hint = err instanceof TripError ? err.hint : null;
      if (hint === 'fare_changed') return doQuote(t().fareChanged);
      if (hint === 'active_trip') {
        resetBooking();
        const trip = await activeTrip();
        say(t().alreadyBooked);
        if (trip) showTrip(trip);
        return;
      }
      if (hint === 'outside_area_pickup' || hint === 'outside_area_dropoff' || hint === 'trip_too_long') return doQuote();
      if (!(err instanceof TripError)) console.error('WhatsApp booking failed', err);
      say(t().bookingFailed);
      quoteMessage();
    }
  };

  /** Waits in the filling car, at the most the rider was shown. */
  const bookFill = async () => {
    const { dropoff, quote } = data;
    const f = quote?.fill;
    if (!dropoff || !quote || !f) return startBooking();
    const method = data.method ?? 'cash';
    try {
      const trip = await deps.bookFillSlot(conv.riderId, {
        rideId: f.ride_id,
        dropoff,
        needsCard: method === 'card',
        quotedFareCents: f.fare_cents,
        passengers: data.passengers ?? 1,
      });
      if (data.pickup) data.lastRoute = { pickup: data.pickup, dropoff, passengers: data.passengers ?? 1 };
      resetBooking();
      const fill = isRiderShare(trip.shared) ? trip.shared.fill : undefined;
      const v = fill?.driver?.vehicle;
      replies.push({
        kind: 'buttons',
        body: t().fillBooked({
          place: fill?.hotspot ?? f.hotspot,
          most: formatRand(trip.fare_cents),
          time: fill?.leave_by ? clockTime(fill.leave_by) : null,
          name: fill?.driver?.first_name ?? '',
          car: v ? [v.colour, v.make, v.model].filter(Boolean).join(' ') : null,
          plate: v?.registration ?? '',
        }),
        buttons: [{ id: replyId('cancel_trip', version, trip.id), title: t().cancelRide }],
      });
    } catch (err) {
      const hint = err instanceof TripError ? err.hint : null;
      if (hint === 'active_trip') {
        resetBooking();
        const trip = await activeTrip();
        say(t().alreadyBooked);
        if (trip) showTrip(trip);
        return;
      }
      if (hint === 'fare_changed' || hint?.startsWith('share_')) return doQuote(t().fillGone);
      if (!(err instanceof TripError)) console.error('WhatsApp slot booking failed', err);
      say(t().bookingFailed);
      fillAskMessage();
    }
  };

  const bookShared = async (method: PaymentMethod) => {

    const { pickup, dropoff, quote, share, join } = data;
    if (!pickup || !dropoff || !quote || !share) return startBooking();
    const passengers = data.passengers ?? 1;
    try {
      const trip = await deps.requestSharedTrip(conv.riderId, {
        pickup,
        dropoff,
        needsCard: method === 'card',
        roadM: quote.road_m,
        quotedFareCents: share.fare_cents,
        passengers,
        mode: join ? 'join' : 'open',
        rideId: join ? join.ride_id : share.ride_id,
      });
      data.lastRoute = { pickup, dropoff, passengers };
      resetBooking();
      const shared = isRiderShare(trip.shared) ? trip.shared : null;
      const others = shared?.riders.filter((r) => !r.me).map((r) => r.first_name) ?? [];
      replies.push({
        kind: 'buttons',
        body: t().bookedShared({
          code: shared?.code ?? '',
          names: others.length ? nameList(others, t().and) : null,
          wait: minutesText(Math.max(0, ((shared ? Date.parse(shared.dispatch_at) : now.getTime()) - now.getTime()) / 1000)),
        }),
        buttons: [{ id: replyId('cancel_trip', version, trip.id), title: t().cancelRide }],
      });
    } catch (err) {
      const hint = err instanceof TripError ? err.hint : null;
      if (hint === 'active_trip') {
        resetBooking();
        const trip = await activeTrip();
        say(t().alreadyBooked);
        if (trip) showTrip(trip);
        return;
      }
      if (hint === 'fare_changed' || hint === 'share_gone' || hint === 'share_full' || hint === 'share_too_far') {
        // The ride changed since the rider looked: show them what's on offer now.
        delete data.share;
        if (join && hint === 'fare_changed') return quoteJoin(t().fareChanged);
        delete data.join;
        return join ? doQuote(t().shareGone) : offerShare(t().shareGone);
      }
      if (hint === 'share_off') {
        delete data.share;
        delete data.join;
        state = 'confirm';
        return quoteMessage(t().shareOff);
      }
      if (!(err instanceof TripError)) console.error('WhatsApp shared booking failed', err);
      say(t().bookingFailed);
      return join ? joinQuoteMessage() : offerShare();
    }
  };

  /** "JOIN 1234": the friend's pickup, then where this rider is going. */
  const joinWithCode = async (code: string) => {
    const trip = await activeTrip();
    if (trip) {
      resetBooking();
      say(t().alreadyBooked);
      showTrip(trip);
      return;
    }
    let ride: SharedRideInvite;
    try {
      ride = await deps.rideByCode(conv.riderId, code);
    } catch (err) {
      if (err instanceof TripError) {
        say(t().codeNotFound);
        return;
      }
      throw err;
    }
    const names = ride.riders.map((r) => r.first_name);
    const place = (ride.pickup_note || ride.from_zone).slice(0, 120);
    data = {
      lastRoute: data.lastRoute,
      session: deps.newSession(),
      join: { ride_id: ride.ride_id, names },
      pickup: { lat: ride.pickup.lat, lng: ride.pickup.lng, name: place },
    };
    askDropoff(t().joinFound(nameList(names, t().and), place));
  };

  const askCancel = async () => {
    const trip = await activeTrip();
    if (!trip) {
      replies.push({ kind: 'buttons', body: t().nothingToCancel, buttons: [{ id: replyId('book', null), title: t().bookRide }] });
      return;
    }
    if (trip.status === 'in_progress') {
      say(t().cantCancel);
      return;
    }
    const coming = trip.status !== 'searching' ? t().cancelDriverComing(trip.driver?.first_name || '') : null;
    replies.push({
      kind: 'buttons',
      body: [t().cancelAsk, coming].filter(Boolean).join(' '),
      buttons: [
        { id: replyId('cancel_trip', version, trip.id), title: t().yesCancel },
        { id: id('keep'), title: t().keepRide },
      ],
    });
  };

  const cancelTrip = async (tripId: string | null) => {
    if (!tripId) return askCancel();
    try {
      await deps.cancelTrip(conv.riderId, tripId);
      resetBooking();
      replies.push({ kind: 'buttons', body: t().cancelled, buttons: [{ id: replyId('book', null), title: t().bookRide }] });
    } catch (err) {
      if (err instanceof TripError && /no longer/i.test(err.message)) {
        const trip = await deps.currentTrip(conv.riderId);
        if (trip?.id === tripId && trip.status === 'in_progress') say(t().cantCancel);
        else await menu();
        return;
      }
      if (err instanceof TripError && /not found/i.test(err.message)) return menu();
      console.error('WhatsApp cancel failed', err);
      say(t().bookingFailed);
    }
  };

  const myTrips = async () => {
    resetBooking();
    const [trip, recent] = await Promise.all([activeTrip(), deps.recentTrips(conv.riderId)]);
    if (trip) showTrip(trip);
    const past = recent.filter((r) => r.id !== trip?.id);
    const lines = past.map((r) => {
      const when = new Date(r.requested_at).toLocaleString(lang === 'af' ? 'af-ZA' : 'en-ZA', {
        timeZone: 'Africa/Johannesburg',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      const from = r.pickup_note || r.from_zone;
      const to = r.dropoff_note || r.to_zone;
      return `• ${when} · ${from} → ${to} · ${formatRand(r.fare_cents)} · ${t().tripStatus[r.status]}`;
    });
    const body = lines.length ? `${t().recentTitle}\n${lines.join('\n')}` : t().noTrips;
    if (trip) {
      if (lines.length) say(body);
    } else {
      replies.push({ kind: 'buttons', body, buttons: [{ id: replyId('book', null), title: t().bookRide }] });
    }
  };

  const retry = async () => {
    const route = data.lastRoute;
    if (!route || (await activeTrip())) return startBooking();
    data = { lastRoute: route, pickup: route.pickup, dropoff: route.dropoff, passengers: route.passengers };
    await doQuote();
  };

  /** Asks again for whatever the current step needs. */
  const reprompt = async (prefix?: string): Promise<void> => {
    switch (state) {
      case 'pickup':
        return askPickup(prefix);
      case 'dropoff':
        return askDropoff(prefix);
      case 'pickup_pick':
      case 'dropoff_pick':
        if (prefix) say(prefix);
        return resultsList(state === 'pickup_pick' ? 'pickup' : 'dropoff', false);
      case 'passengers':
        return askPassengers(prefix);
      case 'confirm':
        if (data.quote && data.pickup && data.dropoff) return quoteMessage(prefix);
        return doQuote(prefix);
      case 'share_confirm':
        if (data.join && data.share && data.quote) return joinQuoteMessage(prefix);
        return offerShare(prefix);
      case 'fill_confirm':
        if (data.quote?.fill && data.pickup && data.dropoff) return fillAskMessage(prefix);
        return doQuote(prefix);
      case 'rides_pick':
        if (data.pickup) return showRides(data.pickup);
        return startRides();
      default:
        return menu(prefix);
    }
  };

  // ------------------------------------------------------------------ the turn

  let timedOut = false;
  if (state !== 'idle' && conv.stateExpiresAt && new Date(conv.stateExpiresAt) <= now) {
    timedOut = true;
    resetBooking();
  }

  const c = content;
  const word = c.type === 'text' ? normaliseWord(c.text) : '';
  const code = c.type === 'text' ? joinCode(word) : null;

  if (code) {
    await joinWithCode(code);
  } else if (c.type === 'text' && RIDES_WORDS.has(word)) {
    await startRides();
  } else if (c.type === 'text' && GREETINGS.has(word)) {
    await menu(timedOut ? t().timedOut : undefined);
  } else if (c.type === 'text' && CANCEL_WORDS.has(word)) {
    if (state !== 'idle') {
      resetBooking();
      replies.push({ kind: 'buttons', body: t().stopped, buttons: [{ id: replyId('book', null), title: t().bookRide }] });
    } else {
      await askCancel();
    }
  } else if (c.type === 'reply') {
    const r = parseReplyId(c.id);
    if (ANY_TIME.has(r.action)) {
      if (r.action === 'book') await startBooking();
      else if (r.action === 'trips') await myTrips();
      else if (r.action === 'retry') await retry();
      else if (r.action === 'cancel_trip') await cancelTrip(r.arg);
      else if (r.action === 'lang') {
        lang = r.arg === 'af' ? 'af' : 'en';
        await menu();
      }
    } else if (timedOut || r.version !== conv.version) {
      await reprompt(timedOut ? t().timedOut : t().oldButton);
    } else if (r.action === 'stop') {
      resetBooking();
      replies.push({ kind: 'buttons', body: t().stopped, buttons: [{ id: replyId('book', null), title: t().bookRide }] });
    } else if (r.action === 'keep') {
      say(t().kept);
    } else if (r.action === 'pick' && (state === 'pickup_pick' || state === 'dropoff_pick')) {
      await pick(state === 'pickup_pick' ? 'pickup' : 'dropoff', Number(r.arg));
    } else if (r.action === 'more' && (state === 'pickup_pick' || state === 'dropoff_pick') && data.query) {
      await search(state === 'pickup_pick' ? 'pickup' : 'dropoff', data.query, true);
    } else if (r.action === 'pax' && state === 'passengers') {
      if (r.arg === 'more') {
        replies.push({
          kind: 'list',
          body: t().askMorePassengers,
          button: t().choose,
          rows: Array.from({ length: MAX_PASSENGERS - 2 }, (_, i) => ({
            id: id('pax', String(i + 3)),
            title: t().people(i + 3),
          })),
        });
      } else {
        const n = Number(r.arg);
        if (Number.isInteger(n) && n >= 1 && n <= MAX_PASSENGERS) await setPassengers(n);
        else await reprompt();
      }
    } else if (r.action === 'requote' && state === 'passengers') {
      await doQuote();
    } else if (r.action === 'confirm' && state === 'confirm') {
      await book(r.arg === 'card' ? 'card' : 'cash');
    } else if (r.action === 'share' && state === 'confirm') {
      await offerShare();
    } else if (r.action === 'alone' && state === 'share_confirm') {
      delete data.share;
      await doQuote();
    } else if (r.action === 'fwait' && state === 'fill_confirm') {
      await bookFill();
    } else if (r.action === 'falone' && state === 'fill_confirm') {
      await book(data.method ?? 'cash', true);
    } else if (r.action === 'fslot' && state === 'rides_pick') {
      const ride = data.rides?.[Number(r.arg)];
      delete data.rides;
      if (!ride) await reprompt();
      else askDropoff(t().slotPicked(ride.hotspot));
    } else if (r.action === 'fown' && state === 'rides_pick') {
      delete data.rides;
      askDropoff();
    } else if (r.action === 'sconfirm' && state === 'share_confirm') {
      await bookShared(r.arg === 'card' ? 'card' : 'cash');
    } else {
      await reprompt();
    }
  } else if (timedOut) {
    await menu(t().timedOut);
  } else {
    switch (state) {
      case 'pickup':
      case 'pickup_pick':
      case 'dropoff':
      case 'dropoff_pick': {
        const which = state.startsWith('pickup') ? 'pickup' : 'dropoff';
        if (c.type === 'location') await setPlace(which, await fromLocation(c));
        else if (c.type === 'text') await search(which, c.text);
        else await reprompt();
        break;
      }
      case 'passengers': {
        const n = Number(word);
        if (c.type === 'text' && Number.isInteger(n) && n >= 1 && n <= MAX_PASSENGERS) await setPassengers(n);
        else await reprompt();
        break;
      }
      default:
        await reprompt();
    }
  }

  const minutes =
    state === 'idle'
      ? null
      : state === 'confirm' || state === 'share_confirm' || state === 'fill_confirm'
        ? QUOTE_MINUTES
        : BOOKING_MINUTES;
  return {
    conversation: {
      ...conv,
      lang,
      state,
      data,
      version,
      stateExpiresAt: minutes === null ? null : new Date(now.getTime() + minutes * 60_000).toISOString(),
    },
    replies,
  };
}
