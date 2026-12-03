# TableTap SaaS

A multi-tenant SaaS for restaurants: owners manage their menu, tables (with
QR codes), staff, and subscription, while customers scan a table's QR code
to browse the menu and place an order — no customer signup required. Kitchen
staff see new orders appear in real time over Socket.IO.

## Tech stack

| Layer     | Technology                                                       |
|-----------|------------------------------------------------------------------|
| Frontend  | React 19 + Vite + TypeScript, Tailwind CSS, Axios, Socket.IO   |
| Backend   | Node.js + Express 5 + TypeScript, Socket.IO, JWT, Multer, Prisma |
| Database  | PostgreSQL 16 (via Prisma)                                       |
| Email     | Brevo HTTP API (OTP signup + password reset)                     |
| Auth      | JWT (Bearer header + httpOnly cookie fallback)                   |
| Deploy    | Docker Compose (Postgres + backend + nginx + optional Caddy TLS) |

## Repository layout

```
tabletap-saas/
├── backend/
│   ├── prisma/
│   │   ├── schema.prisma          # PostgreSQL data model (Prisma)
│   │   └── seed.ts               # Seeds the FREE_TRIAL / BASIC / PRO plans
│   ├── src/
│   │   ├── app.ts                 # Express app: routes, rate limiters, error handler
│   │   ├── server.ts              # HTTP server + Socket.IO init
│   │   ├── socket.ts              # Socket.IO layer (per-restaurant rooms)
│   │   ├── config/prisma.ts       # Shared PrismaClient (pg adapter)
│   │   ├── error/AppError.ts      # AppError (status-bearing application error)
│   │   ├── middlewares/
│   │   │   ├── authenticate.ts    # JWT verify + restaurant status re-check
│   │   │   ├── error.middleware.ts# Global error handler (AppError / Prisma codes)
│   │   │   ├── requireSuperAdmin.ts # ADMIN_EMAIL guard for /api/admin/*
│   │   │   └── resetToken.middleware.ts
│   │   ├── repositories/          # One repository per domain (menu, orders, tables, …)
│   │   ├── services/             # Business rules (auth, menu, orders, public, …)
│   │   ├── controllers/          # Thin HTTP handlers (call services, return envelopes)
│   │   ├── routes/               # One router per domain, mounted in app.ts
│   │   ├── validations/          # Pure body/query validators (no req/res)
│   │   └── utils/                # asyncHandler, apiResponse, generateToken, …
│   ├── test/
│   │   ├── public-order.test.mjs   # E2E tests for /api/public/qr/:token/orders
│   │   ├── order-events.test.mjs   # E2E tests for the Socket.IO order layer
│   │   ├── idempotency.e2e.mjs     # orderKey dedup (retry + concurrent + DB check)
│   │   ├── security-smoke.mjs      # auth / isolation / QR / admin / suspension
│   │   └── payment-receipt.e2e.mjs # payment + receipt + dashboard/reports consistency
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── App.tsx                # Routes (landing, auth, restaurant, customer, admin)
│   │   ├── pages/                 # One file per route
│   │   ├── components/            # Shared UI (auth layout, customer, restaurant, ui, admin)
│   │   ├── services/              # Axios API clients (one per domain) + shared socket
│   │   ├── hooks/                 # useAuthUser, useCountdown
│   │   └── utils/                 # authSession, planSession, signupSession
│   └── package.json
└── deployment/
    ├── docker-compose.yml         # db + backend + frontend (+ optional caddy)
    ├── backend.Dockerfile         # Multi-stage: build TS → run dist/
    ├── frontend.Dockerfile        # Vite build → nginx
    ├── frontend.nginx.conf        # SPA + /api + /socket.io proxy
    ├── Caddyfile                  # Optional Let's Encrypt TLS termination
    ├── .env.example               # Production env-var template
    └── DEPLOY.md                  # End-to-end deployment walkthrough
```

## Local setup

### Prerequisites

- Node.js ≥ 20 (the backend uses ESM + `tsx` for dev).
- A running PostgreSQL 14+ instance with a `tabletap` database, or use
  Docker: `docker run -d --name tabletap-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16`.

### Backend

```bash
cd backend
npm install

# Create your .env (copy .env.example and fill in DATABASE_URL, JWT_SECRET, …).
cp .env.example .env
# Edit .env: set DATABASE_URL to your local Postgres, generate a real JWT_SECRET.

# Run Prisma migrations (creates the tables).
npx prisma migrate deploy

# Seed the plan catalog (FREE_TRIAL, BASIC, PRO). Idempotent.
npx prisma db seed

# Start the dev server (tsx watch, auto-reloads on change).
npm run dev
# → http://localhost:3001/health
```

### Frontend

```bash
cd frontend
npm install
npm run dev
# → http://localhost:5173 (Vite dev server)
```

The Vite dev server proxies nothing by default; the frontend's axios client
uses `VITE_API_URL` (default `http://localhost:3001/api`) to talk to the
backend. For production, set `VITE_API_URL` in the build args so the SPA
can call the API from the same origin (see `deployment/frontend.Dockerfile`).

### Running the tests

The E2E tests run against a live backend + Postgres. Start the backend
first, then:

```bash
cd backend
node --test test/public-order.test.mjs    # customer order flow
node --test test/order-events.test.mjs    # Socket.IO order events
node test/idempotency.e2e.mjs            # orderKey dedup (retry + concurrent + DB check)
node test/security-smoke.mjs             # auth / isolation / QR / admin / suspension
node test/payment-receipt.e2e.mjs        # payment + receipt + dashboard/reports consistency
```

## Environment variables

### Backend (`backend/.env`)

| Variable            | Required | Notes                                                         |
|---------------------|----------|---------------------------------------------------------------|
| `NODE_ENV`          | no       | `development` / `production`. The dev email fallback is only active in `development`. |
| `PORT`              | no       | Default `3001`.                                               |
| `CORS_ORIGIN`       | no       | Comma-separated list of allowed browser origins.               |
| `DATABASE_URL`      | yes      | `postgresql://user:pass@host:5432/tabletap`.                  |
| `JWT_SECRET`        | yes      | Long random string. Generate with `openssl rand -hex 32`.     |
| `JWT_EXPIRES_IN`    | no       | Default `1d`.                                                 |
| `BREVO_API_KEY`     | no*      | *Required in production for the signup / password-reset OTPs. |
| `BREVO_FROM_EMAIL`  | no*      | *Same. The sender must be verified with Brevo.                |
| `TRIAL_DAYS`        | no       | Free-trial length in days. Default `14`.                       |
| `ADMIN_EMAIL`       | no       | Email of the super admin. A JWT whose `email` claim matches this value (case-insensitive) can call `/api/admin/*`. Leave empty to disable the admin API. |

### Frontend (`frontend/.env`)

| Variable             | Required | Notes                                                         |
|----------------------|----------|---------------------------------------------------------------|
| `VITE_API_URL`      | no       | Backend base URL, default `http://localhost:3001/api`.        |
| `VITE_SOCKET_URL`   | no       | Socket.IO origin. Default is derived from `VITE_API_URL` (strip the `/api` suffix). |

### Billing / Payments

The MVP requirement is **manual recording of externally received payments**
— no online payment gateway is wired in. The flow:

1. The kitchen (or the owner from the Orders page) advances an order to
   `Completed` and, at that moment, records the payment method
   (`Cash` / `UPI` / `Card` / `Online` / `Other`) and the payment status
   (`Paid` / `Unpaid` / `Partial`).
2. The values are persisted on the `Order` row (`paymentMethod`,
   `paymentStatus` columns) — no new Prisma model is needed, which keeps
   the schema simple and the historical receipt layout intact.
3. The printable receipt shows the payment method + status when recorded.

When a real gateway (Razorpay / Stripe / Cashfree) is integrated later,
the `paymentStatus` field will be set by the gateway webhook instead of
by manual selection. The schema is forward-compatible with that change.

## API overview

All endpoints return the standard envelope:

```json
{ "success": true, "message": "…", "data": … }
```

Errors return the same shape with `success: false` and an HTTP 4xx/5xx status.

### Auth

| Method | Path                       | Purpose                          |
|--------|----------------------------|----------------------------------|
| POST   | `/api/auth/signup`         | Stage a signup (PendingUser)     |
| POST   | `/api/auth/send-otp`       | Email a REGISTRATION OTP         |
| POST   | `/api/auth/verify-otp`     | Verify + promote to a real user  |
| POST   | `/api/auth/login`          | Email + password → JWT           |
| GET    | `/api/auth/me`             | Current user + restaurant + sub  |
| POST   | `/api/auth/forgot-password`| Email a RESET_PASSWORD OTP       |
| POST   | `/api/auth/verify-reset-otp` | Verify + mint a reset token    |
| POST   | `/api/auth/reset-password` | Change the password              |
| POST   | `/api/auth/logout`         | Clear the httpOnly cookie        |

### Restaurant (owner-scoped)

| Method | Path                         | Purpose                            |
|--------|------------------------------|------------------------------------|
| GET    | `/api/restaurants/me`        | The owner's restaurant             |
| PUT    | `/api/restaurants/me`        | Update name / phone / address      |
| GET    | `/api/restaurants/me/settings` | Read the JSON settings column    |
| PUT    | `/api/restaurants/me/settings` | Write the JSON settings column   |

### Menu

| Method | Path                            | Purpose                       |
|--------|---------------------------------|-------------------------------|
| GET    | `/api/menu`                     | List the restaurant's items   |
| POST   | `/api/menu`                     | Create an item (multipart)    |
| PATCH  | `/api/menu/:id`                 | Update an item (multipart)    |
| PATCH  | `/api/menu/:id/availability`    | Toggle the available flag     |
| DELETE | `/api/menu/:id`                 | Delete an item                |

### Tables + QR

| Method | Path                              | Purpose                     |
|--------|-----------------------------------|-----------------------------|
| GET    | `/api/tables`                     | List the restaurant's tables|
| POST   | `/api/tables`                     | Create a table (fresh QR token)|
| PATCH  | `/api/tables/:id`                 | Update number / capacity / status / enabled |
| PATCH  | `/api/tables/:id/status`          | Fast-path status change     |
| POST   | `/api/tables/:id/regenerate-qr`   | Mint a new QR token         |
| DELETE | `/api/tables/:id`                 | Delete a table              |

### Orders

| Method | Path                              | Purpose                     |
|--------|-----------------------------------|-----------------------------|
| GET    | `/api/orders`                     | List (paginated + status + date filters) |
| GET    | `/api/orders/:id`                 | Single order with items     |
| POST   | `/api/orders`                     | Create an order (owner)     |
| PATCH  | `/api/orders/:id/status`          | Advance / cancel            |

### Public (customer)

| Method | Path                              | Purpose                     |
|--------|-----------------------------------|-----------------------------|
| GET    | `/api/public/menu/:slug`          | Menu by slug (legacy)       |
| GET    | `/api/public/qr/:qrToken/menu`    | Menu + table resolved from QR token |
| POST   | `/api/public/qr/:qrToken/orders`  | Place an order on a scanned table |

### Reports + Dashboard

| Method | Path                | Purpose                          |
|--------|---------------------|----------------------------------|
| GET    | `/api/dashboard`    | Today's totals + recent + top items |
| GET    | `/api/reports`      | Date-range analytics (daily/weekly/monthly sales, top items, table usage) |

### Subscriptions + Plans

| Method | Path                            | Purpose                     |
|--------|---------------------------------|-----------------------------|
| GET    | `/api/plans`                    | List the plan catalog       |
| GET    | `/api/subscription`             | The owner's current sub     |
| POST   | `/api/subscription/change`      | Switch plan (dev only; 501 in production until a payment gateway is wired) |

### Admin (super admin)

Every endpoint requires `authenticate` → `requireSuperAdmin` (the caller's
JWT email must equal `ADMIN_EMAIL`).

| Method | Path                              | Purpose                     |
|--------|-----------------------------------|-----------------------------|
| GET    | `/api/admin/restaurants`          | List every registered restaurant |
| GET    | `/api/admin/restaurants/:id`      | Single restaurant detail    |
| PATCH  | `/api/admin/restaurants/:id/status` | Suspend / re-enable       |
| GET    | `/api/admin/subscriptions`        | Every subscription (plan + restaurant) |
| GET    | `/api/admin/activity`             | Platform-wide counts + 30-day revenue |

## Authentication flow

1. **Signup**: `POST /auth/signup` stages a `PendingUser` row (bcrypt-hashed
   password, never stored in cleartext). The caller then visits
   `POST /auth/send-otp`, which emails a 6-digit code (SHA-256-hashed before
   persisting). `POST /auth/verify-otp` promotes the pending user into a
   real `User` + `Restaurant` + a `TRIALING` subscription in a single
   transaction.
2. **Login**: `POST /auth/login` verifies the bcrypt hash, signs a JWT
   (1 day by default), and returns it in the body *and* sets it as an
   httpOnly cookie. The frontend stores it in `sessionStorage` and attaches
   it as `Authorization: Bearer <token>` on every subsequent request.
3. **Protected routes**: every owner-facing API route runs the
   `authenticate` middleware, which verifies the JWT *and* re-checks the
   caller's restaurant status (a suspended restaurant's owner is blocked on
   the next request, not just at login).
4. **Logout**: `POST /auth/logout` clears the httpOnly cookie; the frontend
   also clears its sessionStorage token and disconnects the Socket.IO
   connection.
5. **Password reset**: `POST /auth/forgot-password` emails a
   `RESET_PASSWORD` OTP (same cooldown + attempt-limit rules as the signup
   OTP). `POST /auth/verify-reset-otp` mints a short-lived (10-minute)
   JWT with a `purpose: "password-reset"` claim. `POST /auth/reset-password`
   validates that claim and hashes + persists the new password.

## QR / customer flow

1. The owner creates a table on the Tables page. The backend mints a
   high-entropy QR token (`crypto.randomBytes(16)` → 32 hex chars) and
   stores it on the row. The QR code encodes the customer menu URL:
   `/customer/menu?slug=<slug>&table=<qrToken>`.
2. The customer scans the QR. The customer page calls
   `GET /api/public/qr/<qrToken>/menu`, which resolves the *table* and its
   *owning restaurant* from the token alone — the client is never trusted
   with a restaurantId.
3. The customer builds a cart and taps "Place Order". The frontend mints a
   32-hex-char `orderKey` (idempotency token) and POSTs it to
   `POST /api/public/qr/<qrToken>/orders`. The backend re-validates every
   menu item against the DB (availability + ownership + price), computes
   subtotal / tax / total, and persists the order in a single transaction
   (marking the table `Occupied`). A retry with the same `orderKey`
   resolves to the already-created order, so a double-tap never duplicates.
4. The kitchen (owner's Socket.IO client, seated in the
   `restaurant:<id>` room) receives the `order:new` event in real time and
   the KDS board advances the order through `New → Preparing → Ready →
   Served → Completed`.

## Database

PostgreSQL via Prisma. The `backend/prisma/` directory contains:

- `schema.prisma` — the full data model (users, pending_users,
  otp_verifications, restaurants, plans, subscriptions, menu_items,
  tables, staff, orders, order_items).
- `migrations/` — the SQL migration history (generated by
  `npx prisma migrate dev`).
- `seed.ts` — idempotent plan catalog seeding.

Run migrations:

```bash
npx prisma migrate dev --name <description>   # dev: creates + applies
npx prisma migrate deploy                      # prod: applies pending
```

The `orders.orderKey` column (a 32-hex-char unique token) backs the
duplicate-order protection described above.

## Production / Docker setup

See `deployment/DEPLOY.md` for the full walkthrough. In short:

```bash
cd deployment
cp .env.example .env
# Edit .env: set POSTGRES_PASSWORD, JWT_SECRET, CORS_ORIGIN, BREVO_API_KEY, …
docker compose up -d --build
docker compose exec backend npx prisma db seed   # one-time plan seeding
```

For HTTPS with Let's Encrypt:

```bash
docker compose --profile https up -d caddy
```

The compose file starts Postgres + the backend + nginx (frontend). An
optional Caddy sidecar terminates TLS in front of nginx.

## Nginx / HTTPS deployment notes

- nginx serves the built SPA and reverse-proxies `/api/`, `/socket.io/`,
  and `/uploads/` to the backend container. The browser only ever talks to
  nginx, so CORS is same-origin and the auth cookie works with
  `sameSite=Lax`.
- For multi-replica deployments, the in-memory rate limiters and Socket.IO
  rooms must be moved to a shared store (Redis). See
  `deployment/DEPLOY.md` → "Operational notes".
