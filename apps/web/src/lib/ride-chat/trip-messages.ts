/**
 * What the rider is told about a booked trip on WhatsApp: when they ask (Hi
 * or My trips) and when its status changes. Pure, so it can be tested.
 */
import { clockTime, etaMinutes, formatRand, isRiderShare, type Lang, type Trip, type TripStatus } from '@drivers/shared';
import { CHAT_COPY, type ChatCopy } from './copy';
import type { Outgoing } from './messages';

/** Reply-button ids. Ones without a version work from any message, however old. */
export const replyId = (action: string, version: number | null, arg?: string) =>
  [action, version ?? 'x', ...(arg === undefined ? [] : [arg])].join(':');

function driverBits(trip: Trip, t: ChatCopy) {
  const d = trip.driver;
  const name = d?.first_name || (t === CHAT_COPY.af ? 'Jou driver' : 'Your driver');
  const v = d?.vehicle;
  const car = v ? [v.colour, v.make, v.model].filter(Boolean).join(' ') : null;
  const plate = v?.registration ?? '';
  return { name, car, plate };
}

/** "cash", "by card" or "cash or card": how the rider will pay this driver. */
export function payMethod(trip: Trip, t: ChatCopy): string {
  if (trip.paid_by) return trip.paid_by === 'card' ? t.cardLower : t.cashLower;
  if (trip.needs_card) return t.cardLower;
  return trip.driver?.accepts_card ? t.cashOrCardLower : t.cashLower;
}

/** The card for an active trip, as sent on "Hi", "My trips" or a status change. */
export function activeTripMessage(trip: Trip, lang: Lang, trackingUrl: string, version: number | null): Outgoing | null {
  const t = CHAT_COPY[lang];
  const { name, car, plate } = driverBits(trip, t);
  const fill = isRiderShare(trip.shared) ? trip.shared.fill : undefined;
  switch (trip.status) {
    case 'searching':
      return {
        kind: 'buttons',
        body: fill
          ? t.fillWaiting(fill.hotspot, fill.leave_by ? clockTime(fill.leave_by) : null)
          : isRiderShare(trip.shared) && trip.shared.status === 'gathering'
            ? t.shareWaiting(trip.shared.code)
            : t.stillFinding,
        buttons: [{ id: replyId('cancel_trip', version, trip.id), title: t.cancelRide }],
      };
    case 'accepted': {
      const eta = trip.driver_location ? etaMinutes(trip.driver_location, trip.pickup) : null;
      const lines = [t.onTheWay(name), car ? t.car(car, plate) : null, eta ? t.eta(eta) : null, '', t.checkPlate];
      return {
        kind: 'link',
        body: lines.filter((l) => l !== null).join('\n'),
        label: t.trackRide,
        url: trackingUrl,
        footer: t.cancelHint,
      };
    }
    case 'arrived':
      return {
        kind: 'link',
        // A filling car is already there: it's leaving, so the rider should go to it.
        body: fill ? `*${t.fillLeaving}*\n${t.isOutside(name, plate)}` : t.isOutside(name, plate),
        label: t.trackRide,
        url: trackingUrl,
        footer: t.cancelHint,
      };
    case 'in_progress':
      return {
        kind: 'link',
        body: `${t.onYourWay(name, formatRand(trip.fare_cents), payMethod(trip, t))}\n\n${t.danger}`,
        label: t.trackRide,
        url: trackingUrl,
      };
    default:
      return null;
  }
}

/**
 * The message for a change of trip status, or null when there's nothing to
 * say (the rider cancelled it themselves in the chat, which already answered).
 */
export function tripUpdateMessage(
  event: TripStatus,
  trip: Trip,
  lang: Lang,
  trackingUrl: string,
): Outgoing | null {
  const t = CHAT_COPY[lang];
  const book = { id: replyId('book', null), title: t.bookRide };
  switch (event) {
    case 'searching':
      // Back to searching after a driver accepted: the driver dropped out.
      return {
        kind: 'buttons',
        body: t.driverWithdrew,
        buttons: [{ id: replyId('cancel_trip', null, trip.id), title: t.cancelRide }],
      };
    case 'accepted':
    case 'arrived':
    case 'in_progress':
      return activeTripMessage(trip, lang, trackingUrl, null);
    case 'completed':
      return {
        kind: 'buttons',
        body: t.youreThere(formatRand(trip.fare_cents), trip.paid_by ? payMethod(trip, t) : null),
        buttons: [book],
      };
    case 'cancelled':
      if (trip.cancelled_by_rider) return null;
      return {
        kind: 'buttons',
        body: trip.arrived_at ? t.driverNoShow : t.driverCancelled,
        buttons: [book],
      };
    case 'no_drivers':
      return {
        kind: 'buttons',
        body: t.noDrivers,
        buttons: [{ id: replyId('retry', null), title: t.tryAgain }],
      };
  }
}
