import { describe, expect, it } from 'vitest';
import { incomingMessages } from './whatsapp';

const wrap = (messages: unknown[], contacts: unknown[] = []) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ value: { contacts, messages, statuses: [{ status: 'read' }] } }] }],
});

describe('incoming WhatsApp messages', () => {
  it('reads texts, shared locations, button and list taps, with the sender’s name', () => {
    const payload = wrap(
      [
        { id: 'wamid.1', from: '27850000001', type: 'text', text: { body: 'Hi' } },
        { id: 'wamid.2', from: '27850000001', type: 'location', location: { latitude: -33.57, longitude: 18.49, name: 'Shoprite' } },
        { id: 'wamid.3', from: '27850000001', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'book:x', title: 'Book a ride' } } },
        { id: 'wamid.4', from: '27850000001', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'pick:3:0', title: 'Day hospital' } } },
        { id: 'wamid.5', from: '27850000001', type: 'sticker', sticker: {} },
      ],
      [{ wa_id: '27850000001', profile: { name: 'Wanda Jacobs' } }],
    );
    const got = incomingMessages(payload);
    expect(got.map((m) => m.content)).toEqual([
      { type: 'text', text: 'Hi' },
      { type: 'location', lat: -33.57, lng: 18.49, name: 'Shoprite', address: null },
      { type: 'reply', id: 'book:x', title: 'Book a ride' },
      { type: 'reply', id: 'pick:3:0', title: 'Day hospital' },
      { type: 'other' },
    ]);
    expect(got[0]).toMatchObject({ id: 'wamid.1', from: '27850000001', profileName: 'Wanda Jacobs' });
  });

  it('skips payloads with no messages', () => {
    expect(incomingMessages({})).toEqual([]);
    expect(incomingMessages(null)).toEqual([]);
    expect(incomingMessages(wrap([{ type: 'text', text: { body: 'no sender' } }]))).toEqual([]);
  });
});
