# AGENTS.md

## Cursor Cloud specific instructions

This is a Next.js 15 (App Router) "University Library" app. It normally depends on
cloud services (Neon Postgres, Upstash Redis/QStash, ImageKit, Resend). For local
development in the cloud VM, an **offline backing stack** is provided so the app
runs without any cloud credentials. Application code is unchanged; everything
below is dev infrastructure under `scripts/dev/`.

### Architecture of the local stack
- **Postgres** runs locally on `127.0.0.1:5432` (db `main`, user/pass `app`/`app`).
- The app uses `@neondatabase/serverless`, which always POSTs SQL to
  `https://api.<db-host>/sql`. With `DATABASE_URL` host `db.localtest.me`, that
  endpoint is `https://api.localtest.me/sql`. `/etc/hosts` pins
  `*.localtest.me -> 127.0.0.1`, and `scripts/dev/neon-http-proxy.mjs` serves
  that endpoint on port **443** (self-signed TLS), forwarding to local Postgres.
- **Redis** runs locally on `127.0.0.1:6379`. `@upstash/redis` talks REST, so
  `scripts/dev/upstash-redis-shim.mjs` exposes an Upstash-compatible REST API on
  `127.0.0.1:8079` backed by local Redis.
- The proxy/shim third-party deps (`pg`, `ioredis`) live in
  `/home/ubuntu/.dev-tools/node_modules` (kept out of the project so `npm ci`
  doesn't remove them). The `.mjs` scripts load them via `createRequire`, so they
  must be run with `NODE_PATH=/home/ubuntu/.dev-tools/node_modules`.

### Critical gotcha
- The Next.js dev server (and any script using the Neon driver) **must** run with
  `NODE_TLS_REJECT_UNAUTHORIZED=0` so `fetch()` accepts the proxy's self-signed
  cert. Without it, all DB queries fail with a TLS error.

### Start the services (not started automatically)
Postgres/Redis are not under systemd here; start them and the two proxies, then
the dev server. `.env.local` is gitignored — create it from the example if absent.

```bash
# DB + cache
sudo pg_ctlcluster 16 main start
sudo redis-server --daemonize yes --bind 127.0.0.1 --port 6379

# env (only if missing)
[ -f .env.local ] || { cp scripts/dev/env.local.example .env.local; \
  sed -i "s|^AUTH_SECRET=.*|AUTH_SECRET=$(openssl rand -base64 32)|" .env.local; }

# schema + demo data (idempotent)
NODE_PATH=/home/ubuntu/.dev-tools/node_modules node scripts/dev/migrate-local.mjs
NODE_PATH=/workspace/node_modules:/home/ubuntu/.dev-tools/node_modules node scripts/dev/seed-local.mjs

# proxies (run each in its own tmux session; neon proxy needs :443 -> sudo)
sudo env NODE_PATH=/home/ubuntu/.dev-tools/node_modules node scripts/dev/neon-http-proxy.mjs
NODE_PATH=/home/ubuntu/.dev-tools/node_modules node scripts/dev/upstash-redis-shim.mjs

# app
NODE_TLS_REJECT_UNAUTHORIZED=0 npm run dev
```

Demo login (seeded, APPROVED): `student@uni.edu` / `password123`.

### Commands
- Dev server: `NODE_TLS_REJECT_UNAUTHORIZED=0 npm run dev` (Turbopack, port 3000).
- Build: `npm run build` (note: `next.config.ts` sets `eslint.ignoreDuringBuilds`
  and `typescript.ignoreBuildErrors`, so build skips lint/type errors).
- Migrations: use `scripts/dev/migrate-local.mjs` (above). `npm run db:migrate`
  (drizzle-kit) does **not** work locally because it uses the Neon WebSocket
  driver instead of plain TCP.

### Known issues / limitations
- `npm install` fails on peer deps; use `npm ci --legacy-peer-deps` (or
  `npm install --legacy-peer-deps`). `eslint-config-standard@17` wants ESLint 8
  but the repo has ESLint 9.
- `npm run lint` fails: `eslint-plugin-tailwindcss@3` calls
  `tailwindcss/resolveConfig`, which Tailwind v4 no longer exports. This is a
  pre-existing repo dependency mismatch, unrelated to the environment.
- Sign-in + browsing + borrowing work fully offline. Sign-up, file uploads
  (university ID, admin book covers), onboarding emails, and book preview videos
  use ImageKit / QStash / Resend and need real cloud credentials.

### Optional: enable real ImageKit covers
If real ImageKit credentials are present in `.env.local`
(`NEXT_PUBLIC_IMAGEKIT_URL_ENDPOINT`, `NEXT_PUBLIC_IMAGEKIT_PUBLIC_KEY`,
`IMAGEKIT_PRIVATE_KEY`), upload real book covers and point the DB at them:
```bash
set -a; . ./.env.local; set +a
NODE_PATH=/workspace/node_modules:/home/ubuntu/.dev-tools/node_modules \
  node scripts/dev/upload-covers.mjs
```
`NEXT_PUBLIC_*` values are inlined into the client bundle at build time, so after
changing them you must restart the dev server AND hard-refresh the browser
(Ctrl+Shift+R) — a normal reload serves the cached old bundle and looks broken.

### QStash / Resend limitations (local)
Even with real QStash/Resend credentials, the onboarding workflow can't run
end-to-end locally: `signUp` triggers QStash with a callback URL of
`http://localhost:3000/api/workflows/onboarding`, and QStash (cloud) cannot reach
localhost. Also `lib/workflow.ts` hardcodes the email `from` as
`contact@adrianjsmastery.com`, a domain your Resend account won't own, so sends
are rejected. Configuring the creds does let `signUp`'s `workflowClient.trigger`
succeed (so the sign-up flow itself completes); full onboarding emails require a
public tunnel (e.g. ngrok) and editing the hardcoded `from` address.

Note: `app/api/auth/imagekit` is fetched by `FileUpload`, but the actual route is
`app/api/imagekit` — uploads (e.g. university-ID during sign-up) may not get a
signature locally because of this path mismatch in the app code.
- `npm run build` and `npm run dev` share the `.next` directory; running a
  production build while the dev server is up corrupts its manifests (500s with
  `ENOENT ... app-build-manifest.json`). Stop dev first, or `rm -rf .next` and
  restart dev afterward.
