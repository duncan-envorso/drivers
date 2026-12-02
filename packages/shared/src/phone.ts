/**
 * Normalises a South African mobile number to E.164 (+27XXXXXXXXX).
 * Accepts 082 123 4567, 0821234567, 27821234567, +27 82 123 4567.
 * Numbers that already carry another country code (+XX...) are kept as long
 * as they look like E.164. Returns null for anything else.
 */
export function normalisePhone(input: string): string | null {
  const trimmed = input.trim();
  const digits = trimmed.replace(/[^\d]/g, '');
  if (!digits) return null;

  if (trimmed.startsWith('+') && !digits.startsWith('27')) {
    return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  }

  let national: string;
  if (digits.startsWith('27')) national = digits.slice(2);
  else if (digits.startsWith('0')) national = digits.slice(1);
  else national = digits;

  // SA numbers are 9 digits after the country code, mobile ranges start 6, 7 or 8.
  if (!/^[678]\d{8}$/.test(national)) return null;
  return `+27${national}`;
}

/** WhatsApp sends the sender's number as digits without a plus. */
export function phoneFromWhatsApp(waId: string): string | null {
  const digits = waId.replace(/[^\d]/g, '');
  return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
}
