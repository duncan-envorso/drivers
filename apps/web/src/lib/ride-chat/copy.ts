/**
 * Every word the WhatsApp ride chat sends, in English and Afrikaans. Same
 * voice as the apps (apps/rider/src/lib/copy.ts): warm, not cute; numbers
 * first; short and plain; own it. Afrikaans the way Atlantis speaks it
 * ("driver", not "bestuurder"). isiXhosa waits for a first-language writer.
 *
 * Button titles must fit in 20 characters and list rows in 24, Afrikaans too.
 * copy.test.ts checks.
 */
import type { Lang } from '@drivers/shared';

const en = {
  // Menu
  hello: (name: string | null) => (name ? `Hi ${name}! This is Hamba.` : 'Hi! This is Hamba.'),
  menuBody: 'Local drivers, fixed prices. You pay the driver directly, cash or card.\n\nWhat would you like to do?',
  menuFooter: 'Ons ry saam · We ride together',
  bookRide: 'Book a ride',
  myTrips: 'My trips',
  otherLang: 'Afrikaans',
  timedOut: 'That booking timed out, so we stopped it.',
  oldButton: 'That button is from an earlier message.',

  // Pickup
  askPickup:
    'Where should we pick you up?\n\nTap *Send location* to share where you are now. Or type a street, shop or place, like _Shoprite Atlantis_.',
  pickupSet: (place: string) => `Pickup: *${place}*`,
  askDropoff: 'Where are you going?\n\nType a street, shop or place, or send a location pin (📎 › Location).',
  dropoffSet: (place: string) => `Drop-off: *${place}*`,
  sharedPin: 'The pin you shared',
  whichOne: (q: string) => `Which one is “${q}”?`,
  choose: 'Choose',
  searchMore: 'Search more',
  searchMoreDetail: 'Can’t see it? Look further',
  nothingFound: (q: string) =>
    `We couldn’t find “${q}”. Try a nearby street or shop, or send a location pin (📎 › Location).`,
  searchDown: 'Search isn’t working right now. Send a location pin instead (📎 › Location).',
  placeNotFound: 'We couldn’t find that place on the map. Choose another one, or send a location pin.',
  notAPlace: 'Type a street, shop or place, or send a location pin (📎 › Location).',

  // Passengers
  askPassengers: 'How many people are riding, you included?',
  justMe: 'Just me',
  twoPeople: '2 people',
  threePlus: '3 or more',
  people: (n: number) => `${n} people`,
  askMorePassengers: 'How many people, you included? Up to 7.',

  // Quote
  workingOut: 'Working out your fare…',
  quote: (p: { fare: string; from: string; to: string; distance: string; passengers: number; band: string | null }) =>
    [
      `*${p.fare}* · fixed price`,
      '',
      `From: ${p.from}`,
      `To: ${p.to}`,
      [p.distance, p.passengers > 1 ? `${p.passengers} people` : null, p.band].filter(Boolean).join(' · '),
      '',
      'This won’t change, even if traffic is bad. You pay the driver directly.',
    ].join('\n'),
  nightRate: 'Night rate',
  busyRate: 'Busy-time rate',
  estimate: 'Distance is a best guess.',
  bookCash: 'Book · pay cash',
  bookCard: 'Book · pay card',
  cancel: 'Cancel',
  quoteExpires: 'This price holds for 10 minutes.',
  fareChanged: 'The price changed since we worked it out. Here’s the new one.',
  quoteFailed: 'We couldn’t get a price just now. Try again in a minute.',
  tryAgain: 'Try again',
  outsidePickup: 'We don’t pick up there yet. We’re starting in Atlantis and growing street by street.',
  outsideDropoff: 'We don’t go there yet. We’re starting in Atlantis and growing street by street.',
  tooClose: 'Pickup and drop-off are too close together.',
  pickAnotherPickup: 'Choose another pickup.',
  pickAnotherDropoff: 'Choose another drop-off.',

  // Booked
  booked: (card: boolean) =>
    [
      '*Booked.* Finding a driver near you.',
      '',
      'We ask the nearest drivers one at a time. It can take up to 5 minutes. We’ll message you as soon as one says yes.',
      card ? 'We’ll only ask drivers who take card.' : null,
    ]
      .filter((l) => l !== null)
      .join('\n'),
  cancelRide: 'Cancel ride',
  bookingFailed: 'That didn’t go through. Try again in a minute.',
  stopped: 'OK, booking stopped. Send *Hi* any time you need a ride.',
  nothingToCancel: 'There’s nothing to cancel. Send *Hi* to book a ride.',

  // Trips
  alreadyBooked: 'You already have a ride booked.',
  stillFinding: 'We’re still finding you a driver. We’ll message you as soon as one says yes.',
  onTheWay: (name: string) => `*${name} is on the way* 🚗`,
  car: (car: string, plate: string) => `${car} · *${plate}*`,
  eta: (min: number) => `About ${min} min to your pickup.`,
  checkPlate: 'Check the plate before you get in.',
  isOutside: (name: string, plate: string) => `*${name} is outside.* Check the plate: *${plate}*`,
  onYourWay: (name: string, fare: string, method: string) =>
    `*You’re on your way with ${name}.* You’ll pay ${fare} ${method} when you arrive.`,
  cashLower: 'cash',
  cardLower: 'by card',
  cashOrCardLower: 'cash or card',
  danger: 'In danger? Call 10111.',
  shareLine: (url: string) => `Track or share your ride: ${url}`,
  trackRide: 'Track your ride',
  cancelHint: 'Reply *cancel* to cancel · no charge',
  youreThere: (fare: string, method: string | null) =>
    `*You’re there.* ${method ? `${fare}, paid ${method}.` : `${fare}.`}\n\nHamba kakuhle, go well.`,
  driverWithdrew: 'Your driver had to drop out. Sorry! We’re finding you another one.',
  driverCancelled: 'Your driver cancelled this ride. Sorry, that one’s on us.',
  driverNoShow: 'Your driver waited but couldn’t find you, so the ride was cancelled.',
  noDrivers: 'All our drivers are busy right now. Try again in a few minutes.',
  cancelAsk: 'Cancel your ride?',
  cancelDriverComing: (name: string) => `${name} is already on the way.`,
  yesCancel: 'Yes, cancel',
  keepRide: 'Keep my ride',
  kept: 'Good, your ride is still on.',
  cancelled: 'Ride cancelled. No charge.',
  cantCancel: 'You’re in the car already, so this ride can’t be cancelled here.',
  recentTitle: 'Your last trips:',
  noTrips: 'No trips yet.',
  tripStatus: {
    searching: 'Finding a driver',
    accepted: 'Driver on the way',
    arrived: 'Driver waiting',
    in_progress: 'In the car',
    completed: 'Done',
    cancelled: 'Cancelled',
    no_drivers: 'No driver',
  },

  // Sign-in codes
  codeDidntWork: 'That code didn’t work. It may have expired. Get a new one in the Hamba app and send it again.',
};

export type ChatCopy = typeof en;

const af: ChatCopy = {
  hello: (name) => (name ? `Hallo ${name}! Dis Hamba.` : 'Hallo! Dis Hamba.'),
  menuBody: 'Plaaslike drivers, vaste pryse. Jy betaal die driver direk, kontant of kaart.\n\nWat wil jy doen?',
  menuFooter: 'Ons ry saam · We ride together',
  bookRide: 'Bespreek ʼn rit',
  myTrips: 'My ritte',
  otherLang: 'English',
  timedOut: 'Dié bespreking het uitgetel, so ons het dit gestop.',
  oldButton: 'Daai knoppie is van ʼn ouer boodskap.',

  askPickup:
    'Waar moet ons jou oplaai?\n\nTik *Send location* om te deel waar jy nou is. Of tik ʼn straat, winkel of plek, soos _Shoprite Atlantis_.',
  pickupSet: (place) => `Oplaai: *${place}*`,
  askDropoff: 'Waarheen gaan jy?\n\nTik ʼn straat, winkel of plek, of stuur ʼn ligging-speld (📎 › Location).',
  dropoffSet: (place) => `Aflaai: *${place}*`,
  sharedPin: 'Die speld wat jy gestuur het',
  whichOne: (q) => `Watter een is “${q}”?`,
  choose: 'Kies',
  searchMore: 'Soek verder',
  searchMoreDetail: 'Sien dit nie? Soek wyer',
  nothingFound: (q) =>
    `Ons kon nie “${q}” kry nie. Probeer ʼn straat of winkel naby, of stuur ʼn ligging-speld (📎 › Location).`,
  searchDown: 'Soek werk nie nou nie. Stuur eerder ʼn ligging-speld (📎 › Location).',
  placeNotFound: 'Ons kon nie daardie plek op die kaart kry nie. Kies ʼn ander een, of stuur ʼn ligging-speld.',
  notAPlace: 'Tik ʼn straat, winkel of plek, of stuur ʼn ligging-speld (📎 › Location).',

  askPassengers: 'Hoeveel mense ry, jy ingesluit?',
  justMe: 'Net ek',
  twoPeople: '2 mense',
  threePlus: '3 of meer',
  people: (n) => `${n} mense`,
  askMorePassengers: 'Hoeveel mense, jy ingesluit? Tot 7.',

  workingOut: 'Ons werk jou prys uit…',
  quote: (p) =>
    [
      `*${p.fare}* · vaste prys`,
      '',
      `Van: ${p.from}`,
      `Na: ${p.to}`,
      [p.distance, p.passengers > 1 ? `${p.passengers} mense` : null, p.band].filter(Boolean).join(' · '),
      '',
      'Dit verander nie, al is die verkeer sleg. Jy betaal die driver direk.',
    ].join('\n'),
  nightRate: 'Nagtarief',
  busyRate: 'Besige-tyd-tarief',
  estimate: 'Die afstand is ʼn skatting.',
  bookCash: 'Bespreek · kontant',
  bookCard: 'Bespreek · kaart',
  cancel: 'Kanselleer',
  quoteExpires: 'Dié prys hou vir 10 minute.',
  fareChanged: 'Die prys het verander. Hier is die nuwe een.',
  quoteFailed: 'Ons kon nie nou ʼn prys kry nie. Probeer weer oor ʼn minuut.',
  tryAgain: 'Probeer weer',
  outsidePickup: 'Ons laai nog nie daar op nie. Ons begin in Atlantis en groei straat vir straat.',
  outsideDropoff: 'Ons ry nog nie daarheen nie. Ons begin in Atlantis en groei straat vir straat.',
  tooClose: 'Die oplaai- en aflaaiplek is te naby aan mekaar.',
  pickAnotherPickup: 'Kies ʼn ander oplaaiplek.',
  pickAnotherDropoff: 'Kies ʼn ander aflaaiplek.',

  booked: (card) =>
    [
      '*Bespreek.* Ons soek ʼn driver naby jou.',
      '',
      'Ons vra die naaste drivers een vir een. Dit kan tot 5 minute vat. Ons laat weet jou sodra een ja sê.',
      card ? 'Ons vra net drivers wat kaart vat.' : null,
    ]
      .filter((l) => l !== null)
      .join('\n'),
  cancelRide: 'Kanselleer rit',
  bookingFailed: 'Dit het nie deurgegaan nie. Probeer weer oor ʼn minuut.',
  stopped: 'OK, bespreking gestop. Stuur *Hallo* wanneer jy ʼn rit nodig het.',
  nothingToCancel: 'Daar is niks om te kanselleer nie. Stuur *Hallo* om ʼn rit te bespreek.',

  alreadyBooked: 'Jy het klaar ʼn rit bespreek.',
  stillFinding: 'Ons soek nog vir jou ʼn driver. Ons laat weet jou sodra een ja sê.',
  onTheWay: (name) => `*${name} is op pad* 🚗`,
  car: (car, plate) => `${car} · *${plate}*`,
  eta: (min) => `Omtrent ${min} min na jou oplaaiplek.`,
  checkPlate: 'Kyk na die nommerplaat voor jy inklim.',
  isOutside: (name, plate) => `*${name} is buite.* Kyk na die nommerplaat: *${plate}*`,
  onYourWay: (name, fare, method) => `*Jy is op pad met ${name}.* Jy betaal ${fare} ${method} as jy aankom.`,
  cashLower: 'kontant',
  cardLower: 'met kaart',
  cashOrCardLower: 'kontant of kaart',
  danger: 'In gevaar? Bel 10111.',
  shareLine: (url) => `Volg of deel jou rit: ${url}`,
  trackRide: 'Volg jou rit',
  cancelHint: 'Antwoord *kanselleer* om te kanselleer · gratis',
  youreThere: (fare, method) =>
    `*Jy’s daar.* ${method ? `${fare}, betaal ${method}.` : `${fare}.`}\n\nHamba kakuhle, mooi loop.`,
  driverWithdrew: 'Jou driver moes uittrek. Jammer! Ons soek vir jou ʼn ander een.',
  driverCancelled: 'Jou driver het dié rit gekanselleer. Jammer, dié een is op ons.',
  driverNoShow: 'Jou driver het gewag maar kon jou nie kry nie, so die rit is gekanselleer.',
  noDrivers: 'Al ons drivers is nou besig. Probeer weer oor ʼn paar minute.',
  cancelAsk: 'Kanselleer jou rit?',
  cancelDriverComing: (name) => `${name} is klaar op pad.`,
  yesCancel: 'Ja, kanselleer',
  keepRide: 'Hou my rit',
  kept: 'Reg so, jou rit staan nog.',
  cancelled: 'Rit gekanselleer. Geen koste nie.',
  cantCancel: 'Jy is klaar in die kar, so dié rit kan nie hier gekanselleer word nie.',
  recentTitle: 'Jou laaste ritte:',
  noTrips: 'Nog geen ritte nie.',
  tripStatus: {
    searching: 'Soek ʼn driver',
    accepted: 'Driver op pad',
    arrived: 'Driver wag',
    in_progress: 'In die kar',
    completed: 'Klaar',
    cancelled: 'Gekanselleer',
    no_drivers: 'Geen driver',
  },

  codeDidntWork:
    'Daai kode het nie gewerk nie. Dit het dalk verval. Kry ʼn nuwe een in die Hamba-app en stuur dit weer.',
};

export const CHAT_COPY: Record<Lang, ChatCopy> = { en, af };

/** Words that start over, in any step. */
export const GREETINGS = new Set([
  'hi', 'hello', 'hey', 'hallo', 'hullo', 'howzit', 'heita', 'molo', 'sawubona', 'menu', 'start', 'book', 'ride',
  'bespreek', 'goeiemore', 'middag', 'naand',
]);

/** Words that stop a booking, or cancel a booked ride, in any step. */
export const CANCEL_WORDS = new Set(['cancel', 'stop', 'kanselleer', 'quit', 'exit', 'end', 'los', 'los dit']);
