/**
 * Afrikaans copy for the shared rider and driver text. The English lives next
 * to the rules it describes (trips.ts, documents.ts); these follow the Hamba
 * voice guide: short, numbers first, and Afrikaans the way Atlantis speaks it
 * ("driver", not "bestuurder"). isiXhosa is left out on purpose: the brand
 * guide asks for it to be written by first-language speakers, never machine
 * translated.
 */
import { COMPLIANCE_MESSAGES, DOCUMENT_INFO, type ComplianceStatus, type DocumentType } from './documents';
import { DRIVER_STATUS_TEXT, RIDER_STATUS_TEXT, TRIP_ERROR_MESSAGES, type TripStatus } from './trips';

export type Lang = 'en' | 'af';
export const LANGS: readonly Lang[] = ['en', 'af'];
export const LANG_NAMES: Record<Lang, string> = { en: 'English', af: 'Afrikaans' };
export const isLang = (v: unknown): v is Lang => v === 'en' || v === 'af';

const RIDER_STATUS_AF: Record<TripStatus, string> = {
  searching: 'Ons soek vir jou ʼn driver',
  accepted: 'Jou driver is op pad',
  arrived: 'Jou driver is hier',
  in_progress: 'Jy is op pad',
  completed: 'Jy’s daar',
  cancelled: 'Rit gekanselleer',
  no_drivers: 'Al ons drivers is besig',
};

const DRIVER_STATUS_AF: Record<TripStatus, string> = {
  searching: 'Wag vir ʼn driver',
  accepted: 'Ry na die oplaaiplek',
  arrived: 'Wag vir die ryer',
  in_progress: 'Ry na die aflaaiplek',
  completed: 'Rit klaar',
  cancelled: 'Rit gekanselleer',
  no_drivers: 'Geen driver gekry nie',
};

const TRIP_ERRORS_AF: Record<string, string> = {
  outside_area_pickup: 'Ons laai nog nie daar op nie. Skuif die oplaaiplek binne een van ons areas.',
  outside_area_dropoff: 'Ons laai nog nie daar af nie. Kies ʼn aflaaiplek binne een van ons areas.',
  trip_too_long: 'Dis verder as wat ons ry. Kies ʼn aflaaiplek wat nader is.',
  fare_changed: 'Die prys het verander. Kyk na die nuwe prys en bespreek weer.',
  passengers: 'ʼn Rit vat 1 tot 7 mense.',
  active_trip: 'Jy het klaar ʼn rit bespreek.',
  offline: 'Gaan eers aanlyn.',
  share_gone: 'Daai gedeelde rit is al weg. Kyk na die prys en bespreek weer.',
  share_too_far: 'Jou stop is te ver van dié rit se roete af om te deel. Bespreek jou eie rit.',
  share_full: 'Daai gedeelde rit is vol.',
  share_off: 'Gedeelde ritte is nou af. Jy kan nog alleen ry.',
  share_code: 'Geen rit wag met daai kode nie. Kyk weer na die 4 syfers by jou vriend.',
  fill_off: 'Om jou kar vol te maak is nou af.',
  fill_busy: 'Maak eers jou rit klaar.',
  fill_location: 'Ons kan nie sien waar jy is nie. Maak seker jou ligging is aan.',
  fill_not_hotspot: 'Jy kan jou kar net by ʼn hotspot vol maak terwyl dit aan is.',
  fill_seats: 'Kies hoeveel sitplekke jy oop het.',
  fill_gone: 'Jy maak nie meer jou kar vol nie.',
  fill_empty: 'Niemand het nog bespreek nie. Hou eerder op.',
  fill_booked: 'Ryers het bespreek. Tik Ry nou om hulle te vat.',
};

const COMPLIANCE_AF: Record<ComplianceStatus, string> = {
  incomplete: 'Laai die dokumente hieronder op voor jy kan ry.',
  expired: 'ʼn Dokument het verval. Laai die nuwe een op om weer te ry.',
  pending_review: 'Dankie! Ons kyk na jou dokumente. Dit vat gewoonlik ʼn dag.',
  approved: 'Jy is goedgekeur om te ry.',
};

const DOCUMENTS_AF: Record<DocumentType, { label: string; hint: string }> = {
  id_or_work_permit: {
    label: 'SA ID of werkpermit',
    hint: 'Albei kante van jou ID-kaart, of die fotobladsy van jou ID-boek. Buitelanders: jou geldige werkpermit.',
  },
  drivers_licence: { label: 'Rybewys', hint: 'Die voorkant van jou rybewyskaart.' },
  prdp: {
    label: 'Professionele rypermit (PrDP)',
    hint: 'Jou PrDP, kategorie P. Dit staan op jou rybewyskaart.',
  },
  police_clearance: {
    label: 'Polisieklaringsertifikaat',
    hint: 'Uitgereik deur SAPD in die laaste 6 maande.',
  },
  operating_licence: {
    label: 'Bedryfslisensie',
    hint: 'Die bedryfslisensie vir jou voertuig, van die Provinsiale Regulerende Entiteit.',
  },
  vehicle_licence_disc: {
    label: 'Lisensieskyf',
    hint: 'ʼn Duidelike foto van die skyf op jou voorruit.',
  },
  roadworthy: {
    label: 'Padwaardigheidsertifikaat',
    hint: 'Jou jongste padwaardigheidsertifikaat vir hierdie voertuig.',
  },
  passenger_insurance: {
    label: 'Passasiersaanspreeklikheidsversekering',
    hint: 'Die skedulebladsy wat passasiersdekking wys.',
  },
};

export function riderStatusText(status: TripStatus, lang: Lang): string {
  return lang === 'af' ? RIDER_STATUS_AF[status] : RIDER_STATUS_TEXT[status];
}

export function driverStatusText(status: TripStatus, lang: Lang): string {
  return lang === 'af' ? DRIVER_STATUS_AF[status] : DRIVER_STATUS_TEXT[status];
}

export function complianceMessage(status: ComplianceStatus, lang: Lang): string {
  return lang === 'af' ? COMPLIANCE_AF[status] : COMPLIANCE_MESSAGES[status];
}

export function documentText(type: DocumentType, lang: Lang): { label: string; hint: string } {
  const en = DOCUMENT_INFO[type];
  return lang === 'af' ? DOCUMENTS_AF[type] : { label: en.label, hint: en.hint };
}

/** The message for an error the database raised, by its hint, or null when there's none for it. */
export function tripErrorText(hint: string | null | undefined, lang: Lang): string | null {
  if (!hint) return null;
  return (lang === 'af' ? TRIP_ERRORS_AF[hint] : TRIP_ERROR_MESSAGES[hint]) ?? null;
}
