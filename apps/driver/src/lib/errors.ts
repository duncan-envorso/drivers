/**
 * An error with a short code (the database's hint, or one of ours) so screens
 * can say it in the driver's language. The message stays as the English
 * fallback.
 */
export class HintError extends Error {
  constructor(
    message: string,
    readonly hint: string | null,
  ) {
    super(message);
  }
}
