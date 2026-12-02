# Drivers

A free ride-hailing platform for Cape Town's outskirts. Riders pay drivers directly; the platform handles no money.

This first slice is **driver onboarding**: drivers sign up with their WhatsApp number, add their vehicle and upload their documents, and an admin approves or rejects each document in the dashboard. A driver can only go online while every required document is approved and in date, and is taken offline again when one expires.

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js on Vercel: the admin dashboard, the API and the WhatsApp webhook |
| `apps/driver` | The driver app, React Native with Expo |
| `packages/shared` | Document rules, phone and code helpers shared by both apps |
| `supabase` | Database migrations, access rules, storage bucket and database tests |

## How onboarding works

1. **Sign in with WhatsApp.** The driver enters their number. The app shows a code and opens WhatsApp with `DRIVE <code>` ready to send to the business number. Meta forwards the message to `/api/whatsapp/webhook`; if the sender's number and code match, the server confirms it. The app has been polling `/api/auth/whatsapp/complete` and receives a Supabase session. Incoming WhatsApp messages are free, so there are no SMS costs.
2. **Add details and documents.** The driver adds their name and vehicle, then uploads the eight required documents (photo or PDF) into a private storage bucket, optionally typing the expiry date.
3. **Admin review.** The dashboard lists drivers waiting for review, oldest first. The admin opens each document, confirms the expiry date and approves it, or rejects it with a reason the driver sees.
4. **Going online.** `set_driver_online` checks every document against today's date before letting a driver go online. A daily job (`/api/cron/refresh-compliance`) marks drivers whose documents have expired and takes them offline. Uploading a renewal early doesn't block anyone: the old document counts until it expires.

The rules live in the database (`supabase/migrations`), so the apps can't get around them: drivers can only see and add their own records, can't change their status or approve anything, and can only upload into their own folder.

## Running locally

Needs Node 22, pnpm (`corepack enable`), Docker Desktop, and the Expo Go app on an Android phone (or an Android emulator).

```bash
pnpm install
npx supabase start          # local Postgres, Auth and Storage; applies the migrations and prints the keys
```

**Dashboard and API.** Copy `apps/web/.env.example` to `apps/web/.env.local`, paste the `API URL`, `anon key` and `service_role key` that `supabase start` printed, and set `WHATSAPP_BUSINESS_NUMBER`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` and `CRON_SECRET` to any values. Then:

```bash
pnpm --filter web create-admin you@example.org some-password
pnpm dev:web                # http://localhost:3000
```

**Driver app.** Your phone can't reach `localhost` on your computer, so use your computer's local network IP (for example `192.168.1.20`). Copy `apps/driver/.env.example` to `apps/driver/.env` and set:

```
EXPO_PUBLIC_SUPABASE_URL=http://192.168.1.20:54321
EXPO_PUBLIC_SUPABASE_ANON_KEY=<anon key from supabase start>
EXPO_PUBLIC_API_URL=http://192.168.1.20:3000
```

Then `pnpm dev:driver` and scan the QR code with Expo Go. Phone and computer must be on the same Wi-Fi.

**Signing in without WhatsApp.** Enter any SA number in the app. It shows a code like `DRIVE K7PQ2M` and tries to open WhatsApp; don't send it. Instead run:

```bash
pnpm --filter web fake-whatsapp 0821234567 K7PQ2M
```

This sends the same signed message Meta would, and the app signs in within a few seconds.

**Expiring a document.** To see a driver get blocked, set a document's expiry date in the past in Supabase Studio (http://localhost:54323), then run the daily job:

```bash
curl -H "Authorization: Bearer <CRON_SECRET>" http://localhost:3000/api/cron/refresh-compliance
```

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm test       # unit tests for the shared rules and the WhatsApp sign-in
pnpm test:db    # applies the migrations to a throwaway Postgres and tests the access rules
```

CI runs all of these on every pull request.

## Deploying

Everything below has a free tier. Nothing here needs a credit card except Meta, which asks for a payment method before a WhatsApp number can send messages beyond the free allowance.

1. **Supabase.** Create a project in the region closest to South Africa, then `npx supabase link` and `npx supabase db push` to apply the migrations.
2. **Vercel.** Import the repo with root directory `apps/web` and set the variables from `apps/web/.env.example`. `vercel.json` schedules the daily compliance job at 00:00 South African time.
3. **WhatsApp.** In a Meta developer app, add WhatsApp, register the business number, and point the webhook at `https://<your-app>.vercel.app/api/whatsapp/webhook` with your `WHATSAPP_VERIFY_TOKEN`. Subscribe to the `messages` field.
4. **First admin.** Create the user in Supabase (Authentication → Users → Add user), then run in the SQL editor: `update public.profiles set is_admin = true where id = (select id from auth.users where email = 'you@example.org');`
5. **Driver app.** Set the `EXPO_PUBLIC_*` variables and build with EAS (`npx eas build -p android`).
