# Hamba

A free ride-hailing platform for Cape Town's outskirts, starting in Atlantis. Riders pay drivers directly; the platform handles no money.

So far it has four pieces:

- **Driver onboarding.** Drivers sign up with their WhatsApp number, add their vehicle and upload their documents, and an admin approves or rejects each document in the dashboard. A driver can only go online while every required document is approved and in date, and is taken offline again when one expires.
- **Ride booking and live tracking.** Riders book in the rider app at a price set by road distance and fixed when they book. The request goes to the nearest approved, online driver, one at a time. Once a driver accepts, the rider watches the car come on a map, and the driver records how the rider paid at the end.
- **Shared rides.** Riders picked up at the same place ride together, each to their own stop, and each pays less than riding alone. Strangers going the same way are matched only if they choose to share, and see who they'd ride with (first names) and their share before booking; friends join each other's ride with a 4-digit code.
- **Booking on WhatsApp.** Riders without the app chat with the Hamba number: pickup, drop-off, how many people, then the fixed price and *Book*. It's the same trip, price and dispatch as the app, and the rider gets the driver's name, car and plate, a live tracking link and updates through to the fare at drop-off.

## Brand

The product is called **Hamba** (isiXhosa for "go"). The look is built for cheap Android phones in full sun: ink text on yellow, sand and white, big type, and one big yellow button per screen.

- **Colours, type and components** live in `apps/*/src/components/ui.tsx` (the same file in both apps) and `apps/web/src/app/globals.css`. Yellow `#FFC72C`, Atlantic `#0B3C5D`, Ink `#121212`, Sand `#F4EAD5`.
- **Fonts**: Archivo (800, 900) for headings, buttons and numbers; Atkinson Hyperlegible (400, 700) for reading. Latin subsets ship inside the apps (about 135 KB) and the dashboard (as WOFF2, about 54 KB), so nothing downloads from Google. Licences are next to the files.
- **Logo**: the rising H in `apps/*/src/components/brand.tsx` and `apps/web/src/components/brand.tsx`. The rider app icon is yellow, the driver app icon is ink, so drivers can tell them apart.
- **Words**: every screen's copy is in `apps/*/src/lib/copy.ts` in English and Afrikaans, and the shared trip and document text is in `packages/shared/src/i18n.ts`. Afrikaans is written the way Atlantis speaks it ("driver", not "bestuurder"). isiXhosa is waiting for a first-language writer; don't machine-translate it.
- **Data saver**: the rider map is off until the rider asks for it, and the choice is remembered on the phone. Maps draw without 3D buildings, tilt or rotation and at most 1.5× pixel density, so they stay smooth on cheap phones.
- **Small phones and big text**: every screen fits 320 × 568 with the phone's text size at 200 %. Body text follows the phone's setting; titles, buttons and big numbers grow less and shrink to fit. `useLayout` in `ui.tsx` says when to stack things side by side and shrink big decorations.

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js on Vercel: the admin dashboard, the API and the WhatsApp webhook |
| `apps/driver` | The driver app, React Native with Expo |
| `apps/rider` | The rider app, React Native with Expo |
| `packages/shared` | Document, phone, fare and tracking rules shared by the apps |
| `supabase` | Database migrations, access rules, storage bucket and database tests |

## How onboarding works

1. **Sign in with WhatsApp.** The driver enters their number. The app shows a code and opens WhatsApp with `DRIVE <code>` ready to send to the business number. Meta forwards the message to `/api/whatsapp/webhook`; if the sender's number and code match, the server confirms it. The app has been polling `/api/auth/whatsapp/complete` and receives a Supabase session. Incoming WhatsApp messages are free, so there are no SMS costs.
2. **Add details and documents.** The driver adds their name and vehicle, then uploads the eight required documents (photo or PDF) into a private storage bucket, optionally typing the expiry date.
3. **Admin review.** The dashboard lists drivers waiting for review, oldest first. The admin opens each document, confirms the expiry date and approves it, or rejects it with a reason the driver sees.
4. **Going online.** `set_driver_online` checks every document against today's date before letting a driver go online. A daily job (`/api/cron/refresh-compliance`) marks drivers whose documents have expired and takes them offline. Uploading a renewal early doesn't block anyone: the old document counts until it expires.

The rules live in the database (`supabase/migrations`), so the apps can't get around them: drivers can only see and add their own records, can't change their status or approve anything, and can only upload into their own folder.

## How ride booking works

1. **Fares.** An admin draws the zones we operate in on the map under **Fares** in the dashboard (clicking round the edge; pasting GeoJSON from [geojson.io](https://geojson.io) also works). Pickups must be in an active zone; drop-offs can be anywhere (Atlantis to Cape Town, say), up to the longest trip set on the Fares page (80 km to start). A trip costs a base fare plus a rate per km, never less than a minimum, plus a charge for each extra passenger; night and weekday busy times can have a multiplier. The zone the trip starts in can have its own base fare, rate and minimum. The rider sees the distance and price before booking, the price is fixed on the trip, and they pay the driver directly in cash or by the driver's card machine.

   A driver who drops someone outside every zone drives back empty. The Fares page can add a charge for that: a percentage of the rate per km on the distance from the drop-off back to the nearest zone (straight line × 1.3). It starts at 0 % (off), is added after the minimum, isn't raised at night or busy times, and the rider sees it in the price. On a shared ride it's charged once, from the last drop-off, inside the shared total. A trip that ends outside every zone has no drop-off zone; apps and the dashboard show the rider's note (WhatsApp sends the place's name) or "Outside our area" instead (`place_name` in the `dropoff_anywhere` migration).

   **Hotspots** are places and times where drivers already wait, like Shoprite around 1pm on a Saturday. An admin adds them under **Hotspots** in the dashboard: click the map where it is, set how far around it counts (50 m to 3 km), the discount (a percent of the base fare or a rand amount off it) and the weekly times, in Cape Town time. A pickup inside an active hotspot during one of its times gets the discount, in the app, on WhatsApp and on shared rides started there, and the rider sees "Hotspot price, R8 off at Shoprite". It comes off the base fare only, since the driver is already close: the rate per km and the minimum stay, so a driver never earns less than the minimum, and a short trip already at the minimum saves nothing. Where hotspots overlap, the bigger discount wins. Hotspots are only what an admin adds; nothing is found automatically (`price_trip` in the `hotspots` migration).

   The road distance comes from free OpenStreetMap routing: the rider app asks the public [OSRM](https://project-osrm.org) demo server, then the [FOSSGIS](https://routing.openstreetmap.de) one. Both are volunteer-run with no uptime promise (OSRM asks for at most one request a second), and the app asks once per quote. If neither answers within 5 seconds, or a distance looks wrong, the database charges the straight line × 1.3 instead (`trip_distance` in the `distance_pricing` migration). If traffic grows, run your own OSRM server and point `ROUTERS` in `packages/shared/src/pricing.ts` at it.
2. **Booking.** The rider app sets the pickup from the phone's location. The rider searches for where they're going (or the pickup, if it's somewhere else) by street, shop or place name, or taps the map where there's no address, and `request_trip` creates the trip. Search goes through the dashboard's `/api/places`, which asks the free [Photon](https://photon.komoot.io) OpenStreetMap geocoder for places around Cape Town and Atlantis and keeps each answer in Vercel's cache for a day. Pickup search only suggests places inside the active zones (`pickup_areas`): Photon searches the box around the zones and anything outside their outlines is dropped, Google is restricted to that box, and the rider app hides recent and saved places outside the zones while choosing a pickup. WhatsApp pickup search works the same way. Drop-off search stays wide. The last six places a rider chose are kept on their phone. OpenStreetMap has few house numbers around Cape Town, so Google Places (New) is the fallback when `GOOGLE_MAPS_API_KEY` is set. To keep it inside Google's free allowance, Google is only asked when the rider taps *Can't find it? Search more*, or when a search starts with a house number OpenStreetMap lacks ("5 Loerie Ave"); only after a half-second pause and 4 letters; and with one session token per search that the final pick closes, so Google charges one place lookup per pick and nothing for the typing. Home, Work and recent places are kept on the phone, so repeat trips never reach Google (a Google place's position is dropped after Google's 30 days and looked up again when picked). A counter in the database also caps each kind of call at `GOOGLE_PLACES_MONTHLY_CAP` a month (default 9 000). Riders who have no cash can ask for a driver who takes card.
3. **Dispatch.** `dispatch_trip` offers the trip to the nearest driver who is online, approved, not on a trip and has reported a position in the last 3 minutes, within 15 km. Each driver gets 20 seconds to accept. On a decline or timeout the next nearest driver is asked. After 5 minutes without a driver the trip ends as "no drivers".
   There's no background worker: dispatch moves forward whenever the rider app checks the trip (every 4 seconds while searching) or a driver answers. The daily job closes searches nobody is watching any more.
4. **The trip.** The driver taps *I've arrived*, *Start trip* and, at the drop-off, *Paid cash* or *Paid by card*. Directions open in Google Maps or Waze on the driver's phone. Before pickup the rider can cancel; a driver who cancels before arriving hands the trip back to dispatch, and after arriving can cancel for a no-show.
5. **Privacy.** Riders see the driver's first name, car and number plate; drivers see the rider's first name. Neither sees the other's phone number. Every change goes through database functions that check who is asking, and riders and drivers can only read their own trips.

### Live tracking and the free Realtime allowance

Supabase Realtime **broadcast** carries live updates on private channels, and row-level security on `realtime.messages` decides who may join:

| Channel | Who can join | What's on it |
| --- | --- | --- |
| `driver:<driver id>` | that driver | new offers and withdrawn offers, sent by the database |
| `trip:<trip id>` | the rider and the driver, while the trip is active | status changes (sent by the database) and the car's position (sent only by the trip's driver) |

The free plan includes 2 million Realtime messages a month, and a broadcast counts once when it's sent plus once for each phone that receives it. To stay inside that, the driver app (rules in `packages/shared/src/trips.ts`):

- doesn't use Realtime for its position while waiting for trips. It writes it to the database every 60 seconds, which is what dispatch reads.
- broadcasts every 10 seconds while driving to the pickup, nothing while waiting at the pickup, and every 30 seconds during the ride, and skips a broadcast when the car has moved less than 25 m (with one at least every minute).

That's under 200 messages for a typical trip (8 minutes to the pickup, a 17 minute ride), so 50 drivers doing 7 trips a day comes to about 1.9 million a month. Keep an eye on **Usage** in the Supabase dashboard as the pilot grows; the next step is Supabase Pro ($25 a month, 5 million messages). If Realtime drops, both apps fall back to checking the database every 10 seconds, which uses no Realtime messages.

The car's route is kept in `trip_locations` (one point every 30 seconds) for safety and disputes, and points older than 90 days are deleted by the daily job.

### Known limits

- Location is shared only while the driver app is open; the app keeps the screen on while online. Tracking with the screen off needs background location, which needs a development build rather than Expo Go.
- The rider map runs MapLibre with free [OpenFreeMap](https://openfreemap.org) tiles inside a WebView, so it works in Expo Go. A native MapLibre map can replace it in a development build.
- Arrival times are a rough estimate from straight-line distance; there's no paid routing service.
- There are no push notifications yet, so a driver has to have the app open to get requests.

## Shared rides

Several riders picked up at the same place (say four leaving the gym) ride together. Each is dropped at their own stop, each pays less than riding alone, and the driver earns more per kilometre than on a solo trip.

1. **Choosing to share.** On *Check your ride* the rider picks *Ride alone*, *Share with others going my way* or *Ride with friends*. On WhatsApp the price message has *Share · pay less*.
   - **Strangers** are matched only when the rider chooses to share. Before booking they see who's already in the ride (first names only, never numbers or addresses) and their share. If nobody is going their way, they start a new ride: it waits up to 2 minutes for others (a setting), then asks a driver, and if nobody joined they ride alone at the solo price they were shown. "The same place" means pickups within 250 m.
   - **Friends**: the first rider gets a 4-digit code and shares it. Friends tap *Got a ride code? Join a friend* in the app, or send `JOIN 1234` (`SAAM 1234`) on WhatsApp, and choose their own drop-off; the pickup is the first rider's. Strangers are never matched into a friends' ride. It waits up to 10 minutes, or until the first rider taps *Find a driver now*.
2. **The split** (`share_plan` in the `shared_rides` migration, mirrored by `sharePlan` in `packages/shared/src/pricing.ts`). The drop-offs go in the shortest order: the first leg is that rider's own charged distance, legs between drop-offs are the straight line × 1.3. The driver is paid (base + rate × route km) × any night or busy-time rate, at least the minimum, plus a charge for each stop after the first and for extra passengers. That total is split in proportion to what each rider would pay alone, so everyone saves the same percentage, and nobody pays less than the smallest share. At the starting prices (R20 plus R6 a km, at least R30) with R10 a stop and a R20 smallest share, four riders going 2, 4, 6 and 9 km along one road pay R20, R21, R27 and R36 instead of R32, R44, R56 and R74, and the driver collects R104 for 9 km. The Fares page works out this example for the current settings.
3. **Fair to everyone.** A rider can join only if nobody already in the ride would pay more than they agreed to, and everyone pays at most 80% of riding alone (a setting). A stop far off the route therefore isn't matched; with a code, the rider is told to book their own ride. When someone leaves before pickup, the others keep the lower of their old and new share: a price never goes up. Prices are fixed when the driver accepts.
4. **Dispatch.** Each rider has their own trip, fare, tracking link and WhatsApp updates; the trips point at one `shared_rides` row. Dispatch offers only the first rider's trip, showing the driver every stop and the total. Accepting it accepts everyone; *I've arrived* and *Start trip* move everyone together; the driver can mark one rider as not here and the others still ride. Each drop-off is completed on its own, with how that rider paid, and the driver app moves on to the next stop. The car's position is broadcast on every rider's trip channel and its trail kept on every rider's trip.
5. **Settings** are on the dashboard's **Fares** page under *Shared rides*: on or off, the charge per extra stop, the smallest share, the cap as a percentage of riding alone, the most people in one ride (4) and the wait for strangers. The trips page marks shared trips with their code and what the rider would have paid alone.

### Filling cars at hotspots

A driver waiting at a hotspot can fill their car, like a taxi at a rank (`fill_rides` migration).

1. **The driver.** Online, free and parked inside an active hotspot, the driver app shows *You're at Shoprite* with a seat count (up to the car's seats) and *Fill my car*. While filling they get no other requests, and see each booking, where each rider is going, and when they'll leave. *Leave now* takes whoever has booked; *Stop filling* closes an empty car.
2. **The rider.** Riders near the car (inside the hotspot and within 1 km) see *Rides filling up near you* on the app's home screen, or send `RIDES` (`RITTE`) on WhatsApp with a pin. They book as usual at the ride-alone price, then are asked: *Wait for others and pay at most R X?* X is the shared-ride cap (80% of riding alone, from the car's spot), even if nobody else books. They either wait in the car's slot or ride alone now. Before booking they see the hotspot, seats left and time only; once booked, the driver, car, plate and the other riders' first names.
3. **Leaving.** As soon as every seat is booked, 15 minutes after the first booking (a setting), or when the driver taps *Leave now*. Every rider's trip goes straight to *Your driver is here* ("Your car is leaving, go to it now" on WhatsApp). From there it's a normal shared ride: the driver can mark someone as not here, starts the trip, and drops each rider off. A car nobody books within 30 minutes (a setting) stops filling.
4. **Prices** follow the shared split on the hotspot's discounted base and only ever go down as seats fill. A slot is only offered if everyone stays under the cap. Riding alone next to a filling car can cost extra (a setting, 0% to start with).
5. **Settings** are on **Fares** under *Filling cars at hotspots*; the **Trips** page lists cars filling now. A `fill-rides` pg_cron job (every 15 seconds) sends cars off on time when nobody has the app open; if it isn't listed under **Integrations → Cron**, run `select cron.schedule('fill-rides', '15 seconds', 'select public.fill_tick()');`.

## Booking on WhatsApp

A rider sends *Hi* to the Hamba number and books in the chat. No app, no download, and nothing for us to pay: Meta doesn't charge for replies inside the 24 hours after a rider's message.

1. **Hi.** Buttons: *Book a ride*, *My trips*, and *Afrikaans* (or *English*). The rider's account is made from their WhatsApp number the first time, with the name on their WhatsApp profile, so the driver sees a first name. Signing in to the rider app later with the same number gives the same account.
2. **Pickup.** WhatsApp's own *Send location* button shares where they are; or they type a street, shop or place. Typed places go through the same search as the app (OpenStreetMap first, then Google for house numbers OpenStreetMap lacks, or when it finds nothing) and come back as a list to pick from, with *Search more* to ask Google when OpenStreetMap had results.
3. **Drop-off.** The same, searched near the pickup, or a location pin.
4. **People.** *Just me*, *2 people* or *3 or more* (then a list up to 7).
5. **Price.** The road distance from the same free OSRM routing, priced by the database's `price_trip` like the app: `R45 · fixed price`, distance, people and any night or busy-time rate. *Book · pay cash*, *Book · pay card* (only drivers who take card are asked) or *Cancel*. The price holds 10 minutes; if pricing changed in between, the rider is shown the new price instead of being charged it.
6. **Booked.** `request_trip` creates the trip and dispatch starts, exactly as from the app. When a driver accepts, the rider gets the driver's first name, car, plate, a rough arrival time and a *Track your ride* button. Then *driver outside* (with the plate again), *on your way* (with the fare, how to pay and 10111), and *you're there* with the fare. If no driver is found in 5 minutes they get *Try again*, which prices the same route again.

*Hi* starts over and *cancel* stops a booking from any step, or (after asking) cancels a booked ride. A booking left half way times out after 30 minutes. Taps on buttons from older messages are recognised and ignored. Sign-in codes (`DRIVE …`, `RIDE …`) work as before; an expired one gets a reply saying so.

**How it fits together.** The chat is `apps/web/src/lib/ride-chat`: `chat.ts` is the conversation, written as one function with no I/O so `chat.test.ts` can walk through it, and `server.ts` connects it to Supabase, place search and the Cloud API. Where each rider is in the chat lives in `whatsapp_conversations`. The server books as the rider through `wa_*` database functions (service role only) that call the rider app's own `request_trip`, `get_trip` and `cancel_trip`, so every rule and check is the same.

The rider app moves dispatch along by checking its trip every 4 seconds. A WhatsApp rider has no app doing that, so a **pg_cron job** (`whatsapp-trips`, every 10 seconds) dispatches WhatsApp trips that are still searching. When a WhatsApp trip changes status, a trigger queues the update in `whatsapp_trip_events` and asks the dashboard, through **pg_net**, to send it (`/api/whatsapp/trip-events`). The job asks again for anything not sent, up to 3 times. Updates are only sent inside the rider's 24-hour window, and an update the trip has already moved past is skipped.

**Tracking page.** `/t/<link>` shows the status, the driver's first name, car and plate, the arrival estimate, pickup and drop-off, the fare, and buttons for 10111 and 112. The map stays off until the rider taps *Show map*, to save data. The link is the trip id signed with a server secret (`TRACKING_LINK_SECRET`, or the WhatsApp app secret), so it can't be guessed, and the rider can share it. It shows everything while the trip is on, only the outcome for an hour after it ends, and nothing after that. Nothing about the rider is on it. The page checks for changes every 10 seconds while it's open, using the driver's stored position (every 30 seconds) rather than Realtime.

**Limits.**

- While the Meta app is in development mode only the numbers on its allow list (up to 5) can chat. Going live needs a real business number and Meta business verification.
- The temporary access token Meta gives in the developer console lasts 24 hours. For the chat to keep answering, use a System User's permanent token as `WHATSAPP_ACCESS_TOKEN`.
- If the rider's last message is more than 24 hours old (a very long search or ride), later updates aren't sent: a message then would need a paid template.
- isiXhosa isn't offered yet, for the same reason as in the apps.

## Running locally

Needs Node 22, pnpm (`corepack enable`), Docker Desktop, and the Expo Go app on an Android phone (or an Android emulator).

```bash
pnpm install
npx supabase start          # local Postgres, Auth, Storage and Realtime; applies the migrations and sample fare zones, and prints the keys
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

**Rider app.** Copy `apps/rider/.env.example` to `apps/rider/.env` with the same three values, then `pnpm dev:rider`. To try a whole trip you need two phones (or a phone and an Android emulator): one signed in as an approved, online driver, the other as a rider. The sample zones in `supabase/seed.sql` cover rough boxes around Mitchells Plain and Khayelitsha; in an emulator, set its location inside them (for example -34.04, 18.62) under *Extended controls → Location*.

**Signing in without WhatsApp.** Enter any SA number in the app. It shows a code like `DRIVE K7PQ2M` and tries to open WhatsApp; don't send it. Instead run:

```bash
pnpm --filter web fake-whatsapp 0821234567 K7PQ2M
```

This sends the same signed message Meta would, and the app signs in within a few seconds. The rider app shows `RIDE K7PQ2M`; the same command works for it.

**Expiring a document.** To see a driver get blocked, set a document's expiry date in the past in Supabase Studio (http://localhost:54323), then run the daily job:

```bash
curl -H "Authorization: Bearer <CRON_SECRET>" http://localhost:3000/api/cron/refresh-compliance
```

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm test       # unit tests for the shared rules, the WhatsApp sign-in and the WhatsApp ride chat
pnpm test:db    # applies the migrations to a throwaway Postgres and tests the access rules, dispatch and trips
```

The database tests need PostGIS for Postgres 16 (`sudo apt-get install postgresql-16-postgis-3` on Ubuntu). CI runs all of these on every pull request.

## Deploying

Everything below has a free tier. Nothing here needs a credit card except Meta, which asks for a payment method before a WhatsApp number can send messages beyond the free allowance.

1. **Supabase.** Create a project in the region closest to South Africa, then `npx supabase link` and `npx supabase db push` to apply the migrations.
   Then in **Realtime → Settings**, turn off *Allow public access* so only private channels (with the rules above) can be used.
2. **Vercel.** Import the repo with root directory `apps/web` and set the variables from `apps/web/.env.example`. `vercel.json` schedules the daily job at 00:00 South African time: it updates driver compliance, closes abandoned trip searches and trims old location trails.
3. **WhatsApp.** In a Meta developer app, add WhatsApp, register the business number, and point the webhook at `https://<your-app>.vercel.app/api/whatsapp/webhook` with your `WHATSAPP_VERIFY_TOKEN`. Subscribe to the `messages` field. For booking on WhatsApp, also set `WHATSAPP_ACCESS_TOKEN` (a System User's permanent token), `WHATSAPP_PHONE_NUMBER_ID`, `PUBLIC_SITE_URL` and `WHATSAPP_HOOK_SECRET` in Vercel, then tell the database where to send trip updates, in the Supabase SQL editor:

   ```sql
   insert into public.whatsapp_hook (url, secret)
   values ('https://<your-app>.vercel.app/api/whatsapp/trip-events', '<WHATSAPP_HOOK_SECRET>');
   ```

   The migration turns on pg_cron and pg_net and schedules the `whatsapp-trips` job; check it's listed under **Integrations → Cron**. If it isn't, turn on both extensions under **Database → Extensions** and run `select cron.schedule('whatsapp-trips', '10 seconds', 'select public.whatsapp_tick()');`.
4. **First admin.** Create the user in Supabase (Authentication → Users → Add user), then run in the SQL editor: `update public.profiles set is_admin = true where id = (select id from auth.users where email = 'you@example.org');`
5. **Fares.** Sign in to the dashboard, open **Fares**, add the zones and check the pricing. Nobody can book until there's at least one zone.
6. **Apps.** Each app is its own EAS project, so always run EAS from `apps/rider` or `apps/driver`, never the repo root (the root has no app, and a build there fails at *Bundle JavaScript*). Each app's `eas.json` has a `preview` profile (an APK you can install straight on a phone) and a `production` profile (an app bundle for the Play Store). `EXPO_PUBLIC_API_URL` is set in `eas.json`; the Supabase values live on EAS, because `.env` files aren't uploaded. Once per app:

   ```sh
   cd apps/rider            # then the same in apps/driver
   npx eas-cli@latest init  # links the app to its EAS project
   npx eas-cli@latest env:set --name EXPO_PUBLIC_SUPABASE_URL --value https://<ref>.supabase.co \
     --visibility plaintext --environment preview --environment production --non-interactive
   npx eas-cli@latest env:set --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value <anon key> \
     --visibility plaintext --environment preview --environment production --non-interactive
   ```

   Then build with `npx eas-cli@latest build -p android --profile preview`. Only the public anon key goes in the apps; never put the service role key there.
