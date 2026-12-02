// Local testing only: pretends a driver sent "DRIVE <code>" on WhatsApp, so
// you can sign in to the driver app without a Meta account.
//
//   pnpm --filter web fake-whatsapp 0821234567 K7PQ2M
import { createHmac } from 'node:crypto';
import { loadEnv } from './local-env.mjs';

const [phone, code] = process.argv.slice(2);
if (!phone || !code) {
  console.error('Usage: pnpm --filter web fake-whatsapp <phone as typed in the app> <code shown in the app>');
  process.exit(1);
}
const env = loadEnv();
const digits = phone.replace(/\D/g, '');
const from = digits.startsWith('0') ? `27${digits.slice(1)}` : digits;
const body = JSON.stringify({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ value: { messages: [{ from, type: 'text', text: { body: `DRIVE ${code}` } }] } }] }],
});
const signature = 'sha256=' + createHmac('sha256', env.WHATSAPP_APP_SECRET).update(body).digest('hex');
const url = `${env.LOCAL_API_URL ?? 'http://localhost:3000'}/api/whatsapp/webhook`;
const res = await fetch(url, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
  body,
});
console.log(res.ok ? `Sent DRIVE ${code} from +${from}. The app should sign in within a few seconds.` : `Webhook answered ${res.status}`);
