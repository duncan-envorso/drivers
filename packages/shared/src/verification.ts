/** Letters and digits that can't be confused with each other when read aloud or typed. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
export const CODE_PREFIX = 'DRIVE';
/** Riders send "RIDE <code>"; the word only helps people recognise the message. */
export const CODE_PREFIXES = { driver: 'DRIVE', rider: 'RIDE' } as const;
export type SignInApp = keyof typeof CODE_PREFIXES;
export const VERIFICATION_TTL_MINUTES = 10;

export function generateCode(randomBytes: (n: number) => Uint8Array): string {
  // Rejection sampling keeps every character equally likely.
  const out: string[] = [];
  while (out.length < CODE_LENGTH) {
    for (const b of randomBytes(CODE_LENGTH * 2)) {
      if (b < 256 - (256 % ALPHABET.length)) out.push(ALPHABET[b % ALPHABET.length]!);
      if (out.length === CODE_LENGTH) break;
    }
  }
  return out.join('');
}

/** The message the driver or rider sends us on WhatsApp. */
export function verificationMessage(code: string, app: SignInApp = 'driver'): string {
  return `${CODE_PREFIXES[app]} ${code}`;
}

/** Finds a verification code in an incoming WhatsApp message, or null. */
export function extractCode(text: string): string | null {
  const m = text
    .toUpperCase()
    .match(new RegExp(`(?:^|[^A-Z0-9])(?:(?:${Object.values(CODE_PREFIXES).join('|')})[\\s:-]*)?([${ALPHABET}]{${CODE_LENGTH}})(?![A-Z0-9])`));
  return m ? m[1]! : null;
}

/** wa.me link that opens WhatsApp with the message ready to send. */
export function whatsAppLink(businessNumber: string, code: string, app: SignInApp = 'driver'): string {
  const digits = businessNumber.replace(/[^\d]/g, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(verificationMessage(code, app))}`;
}
