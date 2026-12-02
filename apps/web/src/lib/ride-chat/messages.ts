/**
 * The messages the ride chat sends, and how each becomes a WhatsApp Cloud API
 * message. WhatsApp refuses anything over its limits, so every text is cut
 * to fit here rather than trusting the callers.
 */

export interface ReplyButton {
  id: string;
  title: string;
}

export interface ListRow {
  id: string;
  title: string;
  description?: string;
}

export type Outgoing =
  | { kind: 'text'; body: string }
  /** Up to 3 reply buttons. */
  | { kind: 'buttons'; body: string; buttons: ReplyButton[]; footer?: string }
  /** A list the rider opens with `button`; up to 10 rows. */
  | { kind: 'list'; body: string; button: string; rows: ListRow[]; footer?: string }
  /** WhatsApp's own "Send location" button. */
  | { kind: 'location_request'; body: string }
  /** A message with one button that opens a web page. */
  | { kind: 'link'; body: string; label: string; url: string; footer?: string };

/** Cuts text to WhatsApp's limit, ending with … when it had to. */
export function fit(text: string, max: number): string {
  const t = text.trim();
  if (t.length <= max) return t;
  return t.slice(0, max - 1).trimEnd() + '…';
}

export const LIMITS = {
  body: 1024,
  text: 4096,
  footer: 60,
  buttonTitle: 20,
  buttons: 3,
  id: 200,
  listButton: 20,
  rowTitle: 24,
  rowDescription: 72,
  rows: 10,
} as const;

/** The Cloud API body for one message, without `to` and `messaging_product`. */
export function toCloudApi(m: Outgoing): Record<string, unknown> {
  const footer = 'footer' in m && m.footer ? { footer: { text: fit(m.footer, LIMITS.footer) } } : {};
  switch (m.kind) {
    case 'text':
      return { type: 'text', text: { body: fit(m.body, LIMITS.text), preview_url: false } };
    case 'buttons':
      return {
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: fit(m.body, LIMITS.body) },
          ...footer,
          action: {
            buttons: m.buttons.slice(0, LIMITS.buttons).map((b) => ({
              type: 'reply',
              reply: { id: b.id.slice(0, LIMITS.id), title: fit(b.title, LIMITS.buttonTitle) },
            })),
          },
        },
      };
    case 'list':
      return {
        type: 'interactive',
        interactive: {
          type: 'list',
          body: { text: fit(m.body, LIMITS.body) },
          ...footer,
          action: {
            button: fit(m.button, LIMITS.listButton),
            sections: [
              {
                rows: m.rows.slice(0, LIMITS.rows).map((r) => ({
                  id: r.id.slice(0, LIMITS.id),
                  title: fit(r.title, LIMITS.rowTitle),
                  ...(r.description ? { description: fit(r.description, LIMITS.rowDescription) } : {}),
                })),
              },
            ],
          },
        },
      };
    case 'location_request':
      return {
        type: 'interactive',
        interactive: {
          type: 'location_request_message',
          body: { text: fit(m.body, LIMITS.body) },
          action: { name: 'send_location' },
        },
      };
    case 'link':
      return {
        type: 'interactive',
        interactive: {
          type: 'cta_url',
          body: { text: fit(m.body, LIMITS.body) },
          ...footer,
          action: { name: 'cta_url', parameters: { display_text: fit(m.label, LIMITS.buttonTitle), url: m.url } },
        },
      };
  }
}
