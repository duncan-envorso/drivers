# Drivers

A free ride-hailing platform for Cape Town's outskirts. Riders pay drivers directly; the platform handles no money.

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js on Vercel: the admin dashboard, the API and the WhatsApp webhook |
| `apps/driver` | The driver app, React Native with Expo |
| `packages/shared` | Types and rules shared by the apps |
| `supabase` | Database migrations, storage and access rules for Supabase (Postgres, Auth, Storage, Realtime) |

## Getting started

```bash
corepack enable
pnpm install
pnpm dev:web      # admin dashboard and API on http://localhost:3000
pnpm dev:driver   # Expo dev server for the driver app
```

Each app has an `.env.example` listing the settings it needs.
