# TableTap SaaS — production deployment
#
# This file walks through a production deployment of TableTap using the
# Docker Compose stack in `deployment/`. It is intentionally *not* tied
# to a specific VPS provider: any host that runs Docker + Docker Compose
# will work.
#
# ── Prerequisites ────────────────────────────────────────────────────────
#
#   1. A Linux host (or a VM) with Docker + Docker Compose installed.
#   2. A domain name (e.g. `tabletap.example.com`) with an A record
#      pointing at the host's public IP.
#   3. Outbound HTTPS to `https://registry-1.docker.io` (for pulling
#      images) and to `https://api.brevo.com` (for email, if you want
#      to use the Brevo provider).
#
# ── 1. Clone the repository and create the .env ─────────────────────────
#
#   cd tabletap-saas
#   cp deployment/.env.example deployment/.env
#
# Then edit `deployment/.env` and fill in:
#
#   - `POSTGRES_PASSWORD` — a strong random password (≥ 24 chars).
#   - `JWT_SECRET` — a long random string (≥ 32 bytes). Use
#     `openssl rand -hex 32` to generate one.
#   - `CORS_ORIGIN` — the public URL of your frontend (e.g.
#     `https://tabletap.example.com`). Comma-separated if you have more
#     than one origin.
#   - `BREVO_API_KEY` + `BREVO_FROM_EMAIL` — your Brevo SMTP API key and
#     a verified sender address. Without these, the signup + password
#     reset flows will fail (the email service throws in production).
#   - `ADMIN_EMAIL` (optional) — the email that may access the super
#     admin panel. Leave empty to disable the admin API entirely.
#   - `POSTGRES_DB` / `POSTGRES_USER` — defaults are fine.
#
# ── 2. Start the stack ──────────────────────────────────────────────────
#
#   cd deployment
#   docker compose up -d --build
#
# This builds the backend + frontend images and starts:
#   - `db`       — PostgreSQL 16 (internal network only).
#   - `backend`  — the compiled Express app, port 3001 (internal).
#   - `frontend` — nginx serving the built SPA, port 80 (published as
#                   `${WEB_PORT:-80}`).
#
# Verify the API is up:
#
#   curl http://localhost/api/health
#
# Verify the SPA is up:
#
#   curl -I http://localhost/
#
# ── 3. Seed the plan catalog ────────────────────────────────────────────
#
# The backend's `prisma/seed.ts` creates the three plans (FREE_TRIAL,
# BASIC, PRO) in the `plans` table. Run it once after the DB is up:
#
#   docker compose exec backend npx prisma db seed
#
# (The seed is idempotent — re-running is safe.)
#
# ── 3b. Existing databases: orderKey backfill ──────────────────────────
#
# If you are upgrading from a TableTap version that predates the
# `orders.orderKey` and `restaurants.status` columns (the 20261130000000
# migration), the bundled `db` service starts from an empty image and the
# migration runs automatically on first boot. On an *existing* database
# (e.g. you mounted a backup into `pgdata/` before the first `docker
# compose up`), `prisma migrate deploy` detects the missing migration and
# applies it:
#
#   - Existing restaurant rows get `status = 'Active'` (the column's
#     default), so no operator action is needed.
#   - Existing order rows get a deterministic `orderKey` of the form
#     `legacy-<orderId>` (the order id is the PK, so it is unique and
#     stable). The `legacy-` prefix distinguishes a backfilled key from
#     a client-minted 32-hex-char token, so a future customer can never
#     accidentally collide with a legacy row.
#   - The column is then promoted to NOT NULL + UNIQUE, which is the
#     constraint the duplicate-order protection relies on.
#
# A fresh database (the default) goes through the same migration in one
# pass — there is no separate code path. You do NOT need to run a manual
# `UPDATE orders SET "orderKey" = 'legacy-' || id ...` by hand: the
# migration already includes that backfill as a no-op-safe step.
#
# ── 4. HTTPS (Let's Encrypt via Caddy) ─────────────────────────────────
#
# The compose file includes an optional `caddy` service (enabled with
# `--profile https`). To use it:
#
#   1. Make sure your domain's A record points at the host's public IP.
#   2. Start Caddy:
#
#        docker compose --profile https up -d caddy
#
#   3. Caddy will automatically request + renew a Let's Encrypt cert
#      for the domain. The `Caddyfile` is at `deployment/Caddyfile`.
#
# After this, the public URL is `https://your-domain.com`. Point
# `CORS_ORIGIN` at that URL (and rebuild the frontend, since Vite bakes
# it in at build time).
#
# ── 5. (Optional) Use an external Postgres ─────────────────────────────
#
# Instead of the bundled `db` service, you can point the backend at an
# external Postgres (RDS, Neon, Cloud SQL, etc.) by setting:
#
#   DATABASE_URL=postgresql://user:pass@host:5432/tabletap
#
# in `deployment/.env` and commenting out the `db` service in the
# compose file. The rest of the stack is unchanged.
#
# ── 6. Updating / rolling back ──────────────────────────────────────────
#
#   # Pull the latest source, rebuild, and restart:
#   git pull
#   cd deployment
#   docker compose up -d --build
#
# To roll back to a previous commit, check out that commit and repeat.
# The DB schema is versioned by Prisma migrations; run
# `npx prisma migrate deploy` inside the `backend` container to apply
# any pending migrations before restarting the app:
#
#   docker compose exec backend npx prisma migrate deploy
#
# ── Operational notes ───────────────────────────────────────────────────
#
#   - **Uploaded files**: menu images are stored on a Docker volume
#     (`uploads`). Back up that volume when you back up the DB — losing
#     it loses the restaurant logos + dish photos.
#   - **Rate limits**: the backend throttles /api/auth (100 / 15 min /
#     IP) and /api/public/qr/:token/orders (5 / min / token). These are
#     per-container in-memory counters; if you scale the backend to
#     multiple replicas, you must move the limiter to a shared store
#     (e.g. Redis) or the limits become per-replica.
#   - **Socket.IO in multi-replica mode**: the backend's Socket.IO rooms
#     are in-memory. Multiple replicas cannot see each other's rooms,
#     so you must configure a Socket.IO adapter (e.g. `@socket.io/
#     redis-adapter`) and share the Redis URL across replicas. The
#     single-container deployment in this file is unaffected.
#   - **JWT lifetime**: `JWT_EXPIRES_IN` defaults to 1 day. The
#     `authenticate` middleware re-checks the user's restaurant status on
#     every request, so a suspension by the super admin takes effect on
#     the next request even if the JWT is still signed.
#   - **Admin access**: the super admin is identified by the `ADMIN_EMAIL`
#     env var. A JWT whose `email` claim matches that address (case-
#     insensitive) has access to /api/admin/*. There is *no* second
#     admin user row in the DB — the operator logs in with their normal
#     restaurant OWNER account, and the env var grants that email the
#     admin surface.
