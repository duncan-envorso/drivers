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
  driveBack: (amount: string) => `Includes ${amount} for the driver’s empty drive back.`,
  hotspotPrice: (amount: string, place: string) => `Hotspot price: ${amount} off at ${place}.`,
  bookCash: 'Book · pay cash',
  bookCard: 'Book · pay card',
  cancel: 'Cancel',
  quoteExpires: 'Price holds 10 min. Reply cancel to stop.',
  fareChanged: 'The price changed since we worked it out. Here’s the new one.',
  quoteFailed: 'We couldn’t get a price just now. Try again in a minute.',
  tryAgain: 'Try again',
  outsidePickup: 'We don’t pick up there yet. We’re starting in Atlantis and growing street by street.',
  outsideDropoff: 'We don’t go there yet. We’re starting in Atlantis and growing street by street.',
  tooFar: 'That’s further than we go. Drivers can take you out of Atlantis, but not that far.',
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

  // Shared rides
  shareRide: 'Share · pay less',
  shareCash: 'Share · pay cash',
  shareCard: 'Share · pay card',
  rideAlone: 'Ride alone',
  joinCash: 'Join · pay cash',
  joinCard: 'Join · pay card',
  and: 'and',
  shareMatched: (p: { names: string; fare: string; solo: string; pct: number }) =>
    [
      `*Share with ${p.names}: ${p.fare}* instead of ${p.solo} alone. You save ${p.pct}%.`,
      '',
      'Same pickup, each to your own stop, in the best order for everyone. Only first names are shared.',
    ].join('\n'),
  shareNobody: (p: { solo: string; wait: string }) =>
    [
      'Nobody is going your way just yet.',
      '',
      `Book to share and we look for others for ${p.wait}. Your price drops as people join. If nobody does, you ride alone for ${p.solo}.`,
    ].join('\n'),
  shareOff: 'Shared rides are switched off right now.',
  shareTooMany: (max: number) => `Shared rides take up to ${max} people.`,
  shareTooFar: 'Your stop is too far off that ride’s route to share, so here’s the price to ride alone.',
  shareFull: 'That ride is full, so here’s the price to ride alone.',
  shareGone: 'That shared ride has just left. Here’s what’s available now.',
  joinFound: (names: string, place: string) => `You’re joining ${names}’s ride from *${place}*.`,
  joinQuote: (p: { fare: string; solo: string; names: string; to: string; distance: string }) =>
    [
      `*${p.fare}* · your share`,
      '',
      `With: ${p.names}`,
      `To: ${p.to}`,
      p.distance,
      '',
      `Riding alone would be ${p.solo}. Your price can only go down from here.`,
    ].join('\n'),
  codeNotFound: 'No ride is waiting with that code. Check the 4 numbers with your friend.',
  bookedShared: (p: { code: string; names: string | null; wait: string }) =>
    [
      p.names
        ? `*Booked to share with ${p.names}.* We’ll message you when a driver says yes.`
        : `*Booked to share.* We look for others going your way for ${p.wait}, then find a driver. If nobody joins, you ride alone at the price you saw.`,
      '',
      `Friends can join too: they send *JOIN ${p.code}* to this number.`,
    ].join('\n'),
  shareWaiting: (code: string) =>
    `We’re waiting for others to join your ride, then we’ll find a driver. Friends can send *JOIN ${code}* to join.`,

  // Cars filling at a hotspot
  fillLine: (place: string, most: string) => `🚕 A car is filling up at ${place}. Wait for others and pay at most *${most}*.`,
  aloneExtra: (extra: string) => `Riding alone now costs ${extra} more while a car is filling here.`,
  fillAsk: (p: { most: string; place: string; left: string; time: string }) =>
    [
      `*Wait for others and pay at most ${p.most}?*`,
      '',
      `A car is filling up at ${p.place}. ${p.left}. It leaves when full or by ${p.time}. Your price only goes down as seats fill.`,
    ].join('\n'),
  seatsLeft: (left: number, seats: number) => `${left} of ${seats} seats left`,
  fillWait: (most: string) => `Wait · max ${most}`,
  fillAlone: (fare: string) => `Ride alone · ${fare}`,
  fillBooked: (p: { place: string; most: string; time: string | null; name: string; car: string | null; plate: string }) =>
    [
      `*Slot booked at ${p.place}.* You pay at most ${p.most}, less as seats fill.`,
      '',
      `Your driver is ${p.name}${p.car ? `, ${p.car}` : ''}${p.plate ? ` · *${p.plate}*` : ''}.`,
      p.time ? `The car leaves when it’s full or by ${p.time}. We’ll message you when it’s leaving.` : null,
    ]
      .filter((l) => l !== null)
      .join('\n'),
  fillWaiting: (place: string, time: string | null) =>
    `You have a slot in a car filling up at ${place}.${time ? ` It leaves when full or by ${time}.` : ''} We’ll message you when it’s leaving.`,
  fillLeaving: 'Your car is leaving. Go to it now.',
  fillGone: 'That car has just left or filled up. Here’s the price now.',
  ridesAsk: 'To see cars filling up near you, tap *Send location*, or type where you are.',
  ridesList: (place: string) => `Cars filling up near *${place}*. Choose one, then tell us where you’re going.`,
  ridesRow: (left: string, time: string, away: string) => `${left} · by ${time} · ${away}`,
  ridesOwn: 'Book my own ride',
  ridesOwnDetail: 'Ride alone or share',
  noRides: 'No cars are filling up near there right now.',
  slotPicked: (place: string) => `Car at *${place}*.`,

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
  driveBack: (amount) => `Sluit ${amount} in vir die driver se leë rit terug.`,
  hotspotPrice: (amount, place) => `Hotspot-prys: ${amount} af by ${place}.`,
  bookCash: 'Bespreek · kontant',
  bookCard: 'Bespreek · kaart',
  cancel: 'Kanselleer',
  quoteExpires: 'Prys hou 10 min. Antwoord kanselleer om te stop.',
  fareChanged: 'Die prys het verander. Hier is die nuwe een.',
  quoteFailed: 'Ons kon nie nou ʼn prys kry nie. Probeer weer oor ʼn minuut.',
  tryAgain: 'Probeer weer',
  outsidePickup: 'Ons laai nog nie daar op nie. Ons begin in Atlantis en groei straat vir straat.',
  outsideDropoff: 'Ons ry nog nie daarheen nie. Ons begin in Atlantis en groei straat vir straat.',
  tooFar: 'Dis verder as wat ons ry. Drivers kan jou uit Atlantis uit vat, maar nie so ver nie.',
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

  shareRide: 'Deel · betaal minder',
  shareCash: 'Deel · kontant',
  shareCard: 'Deel · kaart',
  rideAlone: 'Ry alleen',
  joinCash: 'Kom by · kontant',
  joinCard: 'Kom by · kaart',
  and: 'en',
  shareMatched: (p) =>
    [
      `*Deel met ${p.names}: ${p.fare}* in plaas van ${p.solo} alleen. Jy spaar ${p.pct}%.`,
      '',
      'Dieselfde oplaaiplek, elkeen na sy eie stop, in die beste volgorde vir almal. Net voorname word gedeel.',
    ].join('\n'),
  shareNobody: (p) =>
    [
      'Niemand gaan nou al jou kant toe nie.',
      '',
      `Bespreek om te deel en ons soek ${p.wait} lank vir ander. Jou prys sak soos mense bykom. As niemand bykom nie, ry jy alleen vir ${p.solo}.`,
    ].join('\n'),
  shareOff: 'Gedeelde ritte is nou af.',
  shareTooMany: (max) => `Gedeelde ritte vat tot ${max} mense.`,
  shareTooFar: 'Jou stop is te ver van daai rit se roete af om te deel, so hier is die prys om alleen te ry.',
  shareFull: 'Daai rit is vol, so hier is die prys om alleen te ry.',
  shareGone: 'Daai gedeelde rit is net weg. Hier is wat nou beskikbaar is.',
  joinFound: (names, place) => `Jy ry saam met ${names} van *${place}* af.`,
  joinQuote: (p) =>
    [
      `*${p.fare}* · jou deel`,
      '',
      `Saam met: ${p.names}`,
      `Na: ${p.to}`,
      p.distance,
      '',
      `Alleen sou dit ${p.solo} wees. Jou prys kan van nou af net sak.`,
    ].join('\n'),
  codeNotFound: 'Geen rit wag met daai kode nie. Kyk weer na die 4 syfers by jou vriend.',
  bookedShared: (p) =>
    [
      p.names
        ? `*Bespreek om saam met ${p.names} te ry.* Ons laat weet jou sodra ʼn driver ja sê.`
        : `*Bespreek om te deel.* Ons soek ${p.wait} lank vir ander wat jou kant toe gaan, dan kry ons ʼn driver. As niemand bykom nie, ry jy alleen teen die prys wat jy gesien het.`,
      '',
      `Vriende kan ook bykom: hulle stuur *SAAM ${p.code}* na dié nommer.`,
    ].join('\n'),
  shareWaiting: (code) =>
    `Ons wag vir ander om by jou rit aan te sluit, dan kry ons ʼn driver. Vriende kan *SAAM ${code}* stuur om by te kom.`,

  fillLine: (place, most) => `🚕 ʼn Kar raak vol by ${place}. Wag vir ander en betaal hoogstens *${most}*.`,
  aloneExtra: (extra) => `Om nou alleen te ry kos ${extra} meer terwyl ʼn kar hier vol raak.`,
  fillAsk: (p) =>
    [
      `*Wag vir ander en betaal hoogstens ${p.most}?*`,
      '',
      `ʼn Kar raak vol by ${p.place}. ${p.left}. Dit ry as dit vol is of teen ${p.time}. Jou prys kan net afgaan soos plekke vol raak.`,
    ].join('\n'),
  seatsLeft: (left, seats) => `${left} van ${seats} plekke oop`,
  fillWait: (most) => `Wag · max ${most}`,
  fillAlone: (fare) => `Ry alleen · ${fare}`,
  fillBooked: (p) =>
    [
      `*Plek bespreek by ${p.place}.* Jy betaal hoogstens ${p.most}, minder soos plekke vol raak.`,
      '',
      `Jou driver is ${p.name}${p.car ? `, ${p.car}` : ''}${p.plate ? ` · *${p.plate}*` : ''}.`,
      p.time ? `Die kar ry as dit vol is of teen ${p.time}. Ons laat weet jou as dit ry.` : null,
    ]
      .filter((l) => l !== null)
      .join('\n'),
  fillWaiting: (place, time) =>
    `Jy het ʼn plek in ʼn kar wat by ${place} vol raak.${time ? ` Dit ry as dit vol is of teen ${time}.` : ''} Ons laat weet jou as dit ry.`,
  fillLeaving: 'Jou kar ry nou. Gaan nou soontoe.',
  fillGone: 'Daai kar het net gery of is vol. Hier is die prys nou.',
  ridesAsk: 'Om karre te sien wat naby jou vol raak, tik *Send location*, of tik waar jy is.',
  ridesList: (place) => `Karre wat naby *${place}* vol raak. Kies een, sê dan waar jy heen gaan.`,
  ridesRow: (left, time, away) => `${left} · teen ${time} · ${away}`,
  ridesOwn: 'Bespreek my eie rit',
  ridesOwnDetail: 'Ry alleen of deel',
  noRides: 'Geen karre raak nou naby daar vol nie.',
  slotPicked: (place) => `Kar by *${place}*.`,

  codeDidntWork:
    'Daai kode het nie gewerk nie. Dit het dalk verval. Kry ʼn nuwe een in die Hamba-app en stuur dit weer.',
};

export const CHAT_COPY: Record<Lang, ChatCopy> = { en, af };

/** Words that start over, in any step. */
export const GREETINGS = new Set([
  'hi', 'hello', 'hey', 'hallo', 'hullo', 'howzit', 'heita', 'molo', 'sawubona', 'menu', 'start', 'book', 'ride',
  'bespreek', 'goeiemore', 'middag', 'naand',
]);

/** "JOIN 1234" or "SAAM 1234": join a friend's shared ride. Gives the code. */
export function joinCode(word: string): string | null {
  const m = /^(?:join|saam|sluit aan)\s*(\d{4})$/.exec(word);
  return m ? m[1]! : null;
}

/** "RIDES" or "RITTE": cars filling up near the rider. */
export const RIDES_WORDS = new Set(['rides', 'ritte', 'taxi', 'taxis']);

/** Words that stop a booking, or cancel a booked ride, in any step. */
export const CANCEL_WORDS = new Set(['cancel', 'stop', 'kanselleer', 'quit', 'exit', 'end', 'los', 'los dit']);
