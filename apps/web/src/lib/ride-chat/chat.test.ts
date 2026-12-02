import type { FareQuote, Trip } from '@drivers/shared';
import { describe, expect, it, vi } from 'vitest';
import { handleMessage, parseReplyId, TripError, type ChatDeps, type Conversation } from './chat';
import { CHAT_COPY } from './copy';
import { LIMITS, toCloudApi, type Outgoing } from './messages';
import { tripUpdateMessage } from './trip-messages';
import type { IncomingContent } from '../whatsapp';

const RIDER = 'f1000000-0000-0000-0000-000000000001';
const NOW = new Date('2026-12-02T10:00:00Z');

const QUOTE: FareQuote = {
  from_zone: 'Atlantis',
  to_zone: 'Atlantis',
  distance_m: 4200,
  distance_source: 'road',
  passengers: 2,
  time_band: null,
  multiplier: 1,
  fare_cents: 4500,
};

function trip(over: Partial<Trip> = {}): Trip {
  return {
    id: 'a0000000-0000-0000-0000-000000000001',
    status: 'searching',
    fare_cents: 4500,
    distance_m: 4200,
    passengers: 2,
    time_band: null,
    needs_card: false,
    paid_by: null,
    pickup: { lat: -33.57, lng: 18.49 },
    pickup_note: 'Shoprite Atlantis',
    dropoff: { lat: -33.6, lng: 18.47 },
    dropoff_note: 'Day hospital',
    from_zone: 'Atlantis',
    to_zone: 'Atlantis',
    cancel_reason: null,
    cancelled_by_rider: null,
    requested_at: NOW.toISOString(),
    search_started_at: NOW.toISOString(),
    accepted_at: null,
    arrived_at: null,
    started_at: null,
    completed_at: null,
    cancelled_at: null,
    driver: null,
    ...over,
  };
}

const DRIVER = {
  first_name: 'Dawid',
  accepts_card: false,
  vehicle: { make: 'Toyota', model: 'Corolla', colour: 'White', registration: 'CA 123-456' },
};

function fakeDeps(over: Partial<ChatDeps> = {}): ChatDeps {
  return {
    searchPlaces: vi.fn(async () => ({
      places: [
        { id: 'N1', name: 'Day hospital', detail: 'Wesfleur, Atlantis', lat: -33.6, lng: 18.47 },
        { id: 'Gabc', name: '5 Loerie Ave', detail: 'Robinvale', googlePlaceId: 'abc' },
      ],
      canSearchMore: true,
    })),
    placePosition: vi.fn(async () => ({ lat: -33.58, lng: 18.48 })),
    placeName: vi.fn(async () => 'Wesfleur Ave'),
    roadDistance: vi.fn(async () => 4200),
    quote: vi.fn(async () => QUOTE),
    requestTrip: vi.fn(async () => trip()),
    currentTrip: vi.fn(async () => null),
    cancelTrip: vi.fn(async () => trip({ status: 'cancelled', cancelled_by_rider: true })),
    recentTrips: vi.fn(async () => []),
    trackingUrl: (id, lang) => `https://hamba.test/t/${id}${lang === 'af' ? '?l=af' : ''}`,
    newSession: () => 'session-0001',
    ...over,
  };
}

const fresh = (over: Partial<Conversation> = {}): Conversation => ({
  phone: '+27850000001',
  riderId: RIDER,
  lang: 'en',
  state: 'idle',
  data: {},
  version: 0,
  stateExpiresAt: null,
  ...over,
});

const text = (t: string): IncomingContent => ({ type: 'text', text: t });
/** Taps the button or row whose title starts with `title` in the last reply. */
function tap(replies: Outgoing[], title: string): IncomingContent {
  const last = replies[replies.length - 1]!;
  const options = last.kind === 'buttons' ? last.buttons : last.kind === 'list' ? last.rows : [];
  const option = options.find((o) => o.title.startsWith(title));
  if (!option) throw new Error(`No "${title}" in ${JSON.stringify(last)}`);
  return { type: 'reply', id: option.id, title: option.title };
}

async function walk(deps: ChatDeps, steps: ((last: Outgoing[]) => IncomingContent)[], start = fresh()) {
  let conv = start;
  let replies: Outgoing[] = [];
  for (const step of steps) {
    const r = await handleMessage(conv, step(replies), { profileName: 'Wanda Jacobs' }, deps, NOW);
    conv = r.conversation;
    replies = r.replies;
  }
  return { conv, replies };
}

describe('WhatsApp ride chat', () => {
  it('greets by first name with the three choices', async () => {
    const { conv, replies } = await walk(fakeDeps(), [() => text('Hi!! 👋')]);
    expect(conv.state).toBe('idle');
    expect(replies).toHaveLength(1);
    const menu = replies[0]!;
    expect(menu.kind).toBe('buttons');
    expect(menu.kind === 'buttons' && menu.body).toContain('Hi Wanda!');
    expect(menu.kind === 'buttons' && menu.buttons.map((b) => b.title)).toEqual(['Book a ride', 'My trips', 'Afrikaans']);
  });

  it('books a ride from a shared pin and a typed drop-off', async () => {
    const deps = fakeDeps();
    const { conv, replies } = await walk(deps, [
      () => text('hi'),
      (r) => tap(r, 'Book a ride'),
      () => ({ type: 'location', lat: -33.57, lng: 18.49, name: null, address: null }),
      () => text('day hospital'),
      (r) => tap(r, 'Day hospital'),
      (r) => tap(r, '2 people'),
    ]);
    expect(conv.state).toBe('confirm');
    expect(conv.data.pickup).toEqual({ lat: -33.57, lng: 18.49, name: 'Wesfleur Ave' });
    expect(conv.stateExpiresAt).toBe(new Date(NOW.getTime() + 10 * 60_000).toISOString());
    expect(deps.searchPlaces).toHaveBeenCalledWith('day hospital', conv.data.pickup, 'session-0001', false);
    expect(deps.quote).toHaveBeenCalledWith(RIDER, conv.data.pickup, conv.data.dropoff, 4200, 2);
    const quote = replies[0]!;
    expect(quote.kind === 'buttons' && quote.body).toContain('*R45* · fixed price');
    expect(quote.kind === 'buttons' && quote.body).toContain('4.2 km · 2 people');

    const booked = await handleMessage(conv, tap(replies, 'Book · pay card'), { profileName: null }, deps, NOW);
    expect(deps.requestTrip).toHaveBeenCalledWith(RIDER, {
      pickup: conv.data.pickup,
      dropoff: conv.data.dropoff,
      needsCard: true,
      roadM: 4200,
      quotedFareCents: 4500,
      passengers: 2,
    });
    expect(booked.conversation.state).toBe('idle');
    expect(booked.conversation.stateExpiresAt).toBeNull();
    expect(booked.conversation.data.lastRoute?.passengers).toBe(2);
    expect(booked.replies[0]!.kind === 'buttons' && booked.replies[0]!.body).toContain('only ask drivers who take card');
  });

  it('asks the location before choosing a Google result', async () => {
    const deps = fakeDeps();
    const { conv } = await walk(deps, [
      (r) => tap([{ kind: 'buttons', body: '', buttons: [{ id: 'book:x', title: 'Book a ride' }] }, ...r], 'Book a ride'),
      () => text('5 loerie ave'),
      (r) => tap(r, '5 Loerie Ave'),
    ]);
    expect(deps.placePosition).toHaveBeenCalledWith('abc', 'session-0001');
    expect(conv.data.pickup).toEqual({ lat: -33.58, lng: 18.48, name: '5 Loerie Ave' });
    expect(conv.state).toBe('dropoff');
    expect(conv.data.session).toBeUndefined();
  });

  it('offers a wider search, and Google only when asked', async () => {
    const deps = fakeDeps();
    const { replies } = await walk(deps, [
      () => text('hi'),
      (r) => tap(r, 'Book a ride'),
      () => text('spar'),
      (r) => tap(r, 'Search more'),
    ]);
    expect(deps.searchPlaces).toHaveBeenLastCalledWith('spar', null, 'session-0001', true);
    const list = replies[0]!;
    expect(list.kind === 'list' && list.rows.some((r) => r.title === 'Search more')).toBe(false);
  });

  it('ignores a tap on an old message and asks again', async () => {
    const deps = fakeDeps();
    const first = await walk(deps, [() => text('hi'), (r) => tap(r, 'Book a ride'), () => text('day hospital')]);
    const oldList = first.replies;
    const moved = await walk(deps, [() => text('spar')], first.conv);
    const r = await handleMessage(moved.conv, tap(oldList, 'Day hospital'), { profileName: null }, deps, NOW);
    expect(r.replies[0]).toEqual({ kind: 'text', body: CHAT_COPY.en.oldButton });
    expect(r.conversation.data.pickup).toBeUndefined();
  });

  it('times out a half-done booking', async () => {
    const deps = fakeDeps();
    const conv = fresh({ state: 'dropoff', data: { pickup: { lat: 1, lng: 2, name: 'x' } }, stateExpiresAt: '2026-12-02T09:00:00Z' });
    const r = await handleMessage(conv, text('Day hospital'), { profileName: null }, deps, NOW);
    expect(r.conversation.state).toBe('idle');
    expect(r.conversation.data.pickup).toBeUndefined();
    expect(r.replies[0]!.kind === 'buttons' && r.replies[0]!.body).toContain(CHAT_COPY.en.timedOut);
    expect(deps.searchPlaces).not.toHaveBeenCalled();
  });

  it('stops a booking on "cancel" from any step', async () => {
    const r = await handleMessage(fresh({ state: 'passengers', data: { pickup: { lat: 1, lng: 2, name: 'x' } } }), text('Cancel'), { profileName: null }, fakeDeps(), NOW);
    expect(r.conversation.state).toBe('idle');
    expect(r.conversation.data).toEqual({ lastRoute: undefined });
    expect(r.replies[0]!.kind === 'buttons' && r.replies[0]!.body).toBe(CHAT_COPY.en.stopped);
  });

  it('sends the rider back when the pickup is outside every zone', async () => {
    const deps = fakeDeps({
      quote: vi.fn(async () => {
        throw new TripError('We don’t pick up there yet', 'outside_area_pickup');
      }),
    });
    const conv = fresh({
      state: 'passengers',
      data: { pickup: { lat: 1, lng: 2, name: 'Far' }, dropoff: { lat: 3, lng: 4, name: 'Clinic' } },
    });
    const r = await handleMessage(conv, text('1'), { profileName: null }, deps, NOW);
    expect(r.conversation.state).toBe('pickup');
    expect(r.conversation.data.pickup).toBeUndefined();
    expect(r.conversation.data.dropoff?.name).toBe('Clinic');
    expect(r.replies[0]!.kind).toBe('location_request');
  });

  it('shows the new price when it changed before booking', async () => {
    const requestTrip = vi.fn(async () => {
      throw new TripError('The fare is now R50', 'fare_changed');
    });
    const deps = fakeDeps({ requestTrip, quote: vi.fn(async () => ({ ...QUOTE, fare_cents: 5000 })) });
    const { conv, replies } = await walk(deps, [
      () => text('hi'),
      (r) => tap(r, 'Book a ride'),
      () => ({ type: 'location', lat: -33.57, lng: 18.49, name: 'Shoprite', address: null }),
      () => ({ type: 'location', lat: -33.6, lng: 18.47, name: 'Clinic', address: null }),
      (r) => tap(r, 'Just me'),
      (r) => tap(r, 'Book · pay cash'),
    ]);
    expect(conv.state).toBe('confirm');
    expect(conv.data.quote?.fare_cents).toBe(5000);
    expect(replies[0]!.kind === 'buttons' && replies[0]!.body).toContain(CHAT_COPY.en.fareChanged);
  });

  it('asks before cancelling a booked ride, then cancels it', async () => {
    const onTheWay = trip({ status: 'accepted', driver: DRIVER, driver_location: { lat: -33.575, lng: 18.48, at: NOW.toISOString() } });
    const deps = fakeDeps({ currentTrip: vi.fn(async () => onTheWay) });
    const ask = await handleMessage(fresh(), text('cancel'), { profileName: null }, deps, NOW);
    expect(ask.replies[0]!.kind === 'buttons' && ask.replies[0]!.body).toBe('Cancel your ride? Dawid is already on the way.');
    const done = await handleMessage(ask.conversation, tap(ask.replies, 'Yes, cancel'), { profileName: null }, deps, NOW);
    expect(deps.cancelTrip).toHaveBeenCalledWith(RIDER, onTheWay.id);
    expect(done.replies[0]!.kind === 'buttons' && done.replies[0]!.body).toBe(CHAT_COPY.en.cancelled);
  });

  it('shows the booked ride instead of the menu', async () => {
    const onTheWay = trip({ status: 'accepted', driver: DRIVER, driver_location: { lat: -33.575, lng: 18.48, at: NOW.toISOString() } });
    const r = await handleMessage(fresh(), text('hello'), { profileName: null }, fakeDeps({ currentTrip: vi.fn(async () => onTheWay) }), NOW);
    const card = r.replies[0]!;
    expect(card.kind).toBe('link');
    expect(card.kind === 'link' && card.body).toContain('*Dawid is on the way*');
    expect(card.kind === 'link' && card.body).toContain('White Toyota Corolla · *CA 123-456*');
    expect(card.kind === 'link' && card.url).toBe(`https://hamba.test/t/${onTheWay.id}`);
  });

  it('switches to Afrikaans and stays there', async () => {
    const { conv, replies } = await walk(fakeDeps(), [() => text('hi'), (r) => tap(r, 'Afrikaans'), (r) => tap(r, 'Bespreek')]);
    expect(conv.lang).toBe('af');
    expect(replies[0]!.kind === 'location_request' && replies[0]!.body).toContain('Waar moet ons jou oplaai?');
  });

  it('lists past trips under My trips', async () => {
    const deps = fakeDeps({
      recentTrips: vi.fn(async () => [
        {
          id: 'x',
          status: 'completed' as const,
          fare_cents: 4500,
          paid_by: 'cash' as const,
          pickup_note: 'Shoprite',
          dropoff_note: 'Clinic',
          from_zone: 'Atlantis',
          to_zone: 'Atlantis',
          requested_at: '2026-12-01T12:05:00Z',
        },
      ]),
    });
    const { replies } = await walk(deps, [() => text('hi'), (r) => tap(r, 'My trips')]);
    expect(replies[0]!.kind === 'buttons' && replies[0]!.body).toMatch(/• 0?1 Dec.*14:05 · Shoprite → Clinic · R45 · Done/);
  });

  it('quotes the last route again after no driver was found', async () => {
    const deps = fakeDeps();
    const lastRoute = { pickup: { lat: -33.57, lng: 18.49, name: 'Shoprite' }, dropoff: { lat: -33.6, lng: 18.47, name: 'Clinic' }, passengers: 2 };
    const retry = tripUpdateMessage('no_drivers', trip({ status: 'no_drivers' }), 'en', 'u');
    const r = await handleMessage(fresh({ data: { lastRoute } }), tap([retry!], 'Try again'), { profileName: null }, deps, NOW);
    expect(r.conversation.state).toBe('confirm');
    expect(deps.quote).toHaveBeenCalledWith(RIDER, lastRoute.pickup, lastRoute.dropoff, 4200, 2);
  });

  it('parses reply ids', () => {
    expect(parseReplyId('pick:4:2')).toEqual({ action: 'pick', version: 4, arg: '2' });
    expect(parseReplyId('book:x')).toEqual({ action: 'book', version: null, arg: null });
  });
});

describe('trip updates', () => {
  const url = 'https://hamba.test/t/abc';

  it('sends the driver, car, plate and tracking link when a driver accepts', () => {
    const m = tripUpdateMessage('accepted', trip({ status: 'accepted', driver: DRIVER, driver_location: { lat: -33.575, lng: 18.48, at: '' } }), 'en', url);
    expect(m).toMatchObject({ kind: 'link', url, label: 'Track your ride' });
    expect(m?.kind === 'link' && m.body).toMatch(/About \d+ min to your pickup/);
  });

  it('gives the fare at drop-off', () => {
    const m = tripUpdateMessage('completed', trip({ status: 'completed', paid_by: 'cash' }), 'af', url);
    expect(m?.kind === 'buttons' && m.body).toBe('*Jy’s daar.* R45, betaal kontant.\n\nHamba kakuhle, mooi loop.');
  });

  it('says nothing about a cancel the rider made', () => {
    expect(tripUpdateMessage('cancelled', trip({ status: 'cancelled', cancelled_by_rider: true }), 'en', url)).toBeNull();
    expect(tripUpdateMessage('cancelled', trip({ status: 'cancelled', cancelled_by_rider: false, arrived_at: NOW.toISOString() }), 'en', url))
      .toMatchObject({ body: CHAT_COPY.en.driverNoShow });
  });
});

describe('WhatsApp limits', () => {
  it('every button and row title fits, in both languages', () => {
    for (const t of Object.values(CHAT_COPY)) {
      for (const title of [t.bookRide, t.myTrips, t.otherLang, t.bookCash, t.bookCard, t.cancel, t.tryAgain, t.cancelRide,
        t.yesCancel, t.keepRide, t.justMe, t.twoPeople, t.threePlus, t.choose, t.trackRide]) {
        expect(title.length, title).toBeLessThanOrEqual(LIMITS.buttonTitle);
      }
      expect(t.searchMore.length).toBeLessThanOrEqual(LIMITS.rowTitle);
      expect(t.searchMoreDetail.length).toBeLessThanOrEqual(LIMITS.rowDescription);
      expect(t.people(7).length).toBeLessThanOrEqual(LIMITS.rowTitle);
      expect(t.menuFooter.length).toBeLessThanOrEqual(LIMITS.footer);
      expect(t.cancelHint.length).toBeLessThanOrEqual(LIMITS.footer);
      expect(t.quoteExpires.length).toBeLessThanOrEqual(LIMITS.footer);
    }
  });

  it('cuts long place names to fit a list row', () => {
    const api = toCloudApi({
      kind: 'list',
      body: 'Which one?',
      button: 'Choose',
      rows: [{ id: 'pick:1:0', title: 'Atlantis Industria Business Park North', description: 'x'.repeat(100) }],
    }) as { interactive: { action: { sections: { rows: { title: string; description: string }[] }[] } } };
    const row = api.interactive.action.sections[0]!.rows[0]!;
    expect(row.title).toHaveLength(24);
    expect(row.title.endsWith('…')).toBe(true);
    expect(row.description).toHaveLength(72);
  });
});
