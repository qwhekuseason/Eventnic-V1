# Moving Eventnic off Firebase: own auth + Neon Postgres with RLS

Decisions agreed:

- **Start fresh.** No data is copied from Firebase.
- **Cloudinary** stores images.
- The **frontend stays on Vercel**.
- The **API runs on Render**.
- Sign-in options: **email + password, Google, phone code (OTP), and two-factor for admins.**

## 1. Target architecture

```
Browser ──► Vercel (React app)
              │  /api/*  is rewritten (proxied) to Render, so the
              │  browser only ever talks to one domain → first-party cookies
              ▼
          Render web service (Express API)
              │  every request runs inside a transaction with
              │  SET LOCAL app.user_id / app.role  → Postgres RLS
              ▼
          Neon Postgres  (RLS on every table)

  Side services: Paystack (payments), Cloudinary (images),
                 SMTP (email), SMS provider (OTP + USSD), Africa's Talking (USSD)
```

**Why the Vercel rewrite matters.** The site and the API sit on different domains, so browsers treat the API's cookies as third-party cookies and increasingly block them. A rewrite in `vercel.json` (`/api/(.*)` → `https://<render-app>/api/$1`) makes the API look like part of the same site. Login cookies stay `HttpOnly; Secure; SameSite=Lax`, and no tokens are kept in `localStorage`.

**Realtime.** Live vote counts and the check-in list currently use Firestore listeners. They'll use **Server-Sent Events** from the API instead: one `GET /api/events/:id/stream` per page, sent when votes or check-ins change. Pages fall back to polling every 10 seconds if the stream drops.

## 2. Stack choices

| Concern | Choice | Why |
|---|---|---|
| DB driver / ORM | **Drizzle ORM** + `pg` (Neon pooled connection) | Typed SQL, small, SQL migrations we can read; works with RLS session settings |
| Migrations | `drizzle-kit` generated SQL, checked in, run on deploy | Reviewable, expand-and-contract friendly |
| Password hashing | **argon2id** (`@node-rs/argon2`) | Current OWASP recommendation |
| Sessions | Opaque random token in an `HttpOnly` cookie; SHA-256 hash stored in `sessions` table | Revocable (log out everywhere, ban user), no JWT key management |
| Google sign-in | OAuth 2.0 Authorization Code + PKCE (`arctic` library) | Server-side flow, no Google SDK in the browser |
| Phone OTP | 6-digit code, hashed, 5-minute expiry, 5 attempts; sent via SMS provider (Hubtel or Africa's Talking) | Ghana-friendly delivery |
| Admin 2FA | TOTP (authenticator app) via `otplib`, plus 10 one-time recovery codes | Required for every ADMIN login |
| Images | Cloudinary **signed direct uploads**: API signs, browser uploads straight to Cloudinary, DB stores only the URL/public ID | Keeps the API and DB small; automatic resizing |
| Validation | Existing zod schemas, extended | Already in place |

## 3. Database schema (first version)

All tables have `id uuid` primary keys and `created_at` / `updated_at` columns, and RLS is enabled on every one.

- `users`: email (unique, case-insensitive), phone (unique), name, role (`ADMIN | ORGANIZER | NOMINEE | VOTER | VENDOR`), status, verification_status, email_verified_at, password_hash (nullable when Google-only), totp_secret (encrypted), vote_price_default
- `auth_identities`: user_id, provider (`google`), provider_user_id
- `sessions`: user_id, token_hash, expires_at, ip, user_agent, mfa_passed
- `one_time_codes`: purpose (`verify_email | reset_password | phone_login`), target, code_hash, expires_at, attempts
- `events`: organizer_id → users, title, slug (unique), category, venue fields, starts_at, status (`draft | pending | published | rejected | ended`), **vote_price**, voting_ends_at, fee_mode, cover_url
- `ticket_tiers`: event_id, name, admits, price, quantity, sold (guarded by `CHECK (sold <= quantity)`)
- `voting_categories`, `nominees`: event_id, category_id, name, code (for USSD), photo_url, user_id (nominee login), vote_count
- `orders`: reference (unique), kind (`ticket | vote | listing`), buyer email/phone, amount, status (`pending | paid | needs_refund | failed`), paystack data
- `tickets`: order_id, tier_id, attendee name, code (unique), checked_in_at, checked_in_by
- `votes`: order_id, nominee_id, quantity, channel (`web | ussd`)
- `nominations` (public submissions), `withdrawal_requests`, `broadcasts`
- `marketplace_listings`, `enquiries`, `contact_messages`, `newsletter_subscribers`, `platform_settings`

Database constraints do the work Firestore rules used to do: unique codes, `CHECK` on counts and amounts, and foreign keys with sensible `ON DELETE`.

## 4. Row-level security design

- The API connects as **`eventnic_app`**: not the table owner, and without `BYPASSRLS`.
- Each request runs `BEGIN; SELECT set_config('app.user_id', $1, true), set_config('app.role', $2, true); … COMMIT;`.
- The helper functions `app.uid()` and `app.role()` read those settings.
- Anonymous requests set role `anon`.
- Policy examples:
  - `events`: anyone can `SELECT` where `status = 'published'`. The organizer can read and write their own events. Admins can do everything. An organizer can't set `status = 'published'`; a `WITH CHECK` blocks it.
  - `tickets`: the buyer can see tickets matching their email. The event's organizer can see and check in tickets for their events. Nobody else can.
  - `marketplace_listings`: the public sees approved listings only. Vendors manage their own listings. `paid` and `status = 'approved'` can only be set by the `system` or `admin` role.
  - `orders` / `votes`: only the `system` role can write them. That role is set only by the payment-finalising code path (Paystack webhook / verify).
- Background and webhook work uses `app.role = 'system'` inside the same app role, so there's no superuser connection at runtime.
- **RLS tests:** every policy gets a test that runs as anon, as a different organizer, and as the owner. Tests run against a Neon **branch** created per CI run.

## 5. Auth endpoints

`POST /api/auth/signup`, `/login`, `/logout`, `/logout-all`
`POST /api/auth/verify-email`, `/forgot-password`, `/reset-password`
`GET  /api/auth/google` → `/api/auth/google/callback`
`POST /api/auth/phone/start`, `/phone/verify`
`POST /api/auth/2fa/setup`, `/2fa/verify`, `/2fa/recovery`
`GET  /api/auth/me`

Rate limits:

- Login: 5 per 15 minutes per IP and email.
- OTP: 3 sends per hour per phone.

Also included:

- Lock-out and generic error messages, so the API never reveals whether an email exists.
- A CSRF check on state-changing requests (`Origin` header must match).

## 6. Phases

Each phase ends with passing tests and a working app.

1. **Foundations.**
   - Neon project and branches.
   - Drizzle schema, migrations and RLS policies with tests.
   - Request-scoped DB helper.
   - Health check switched to Postgres.
2. **Auth (API side).** ✅ Done.
   - Email + password, verification, reset and sessions.
   - Google sign-in, phone OTP, admin TOTP.
   - Mounted at `/api/auth/*` once `DATABASE_URL` is set; 29 HTTP tests against Postgres.
   - **Decision:** the frontend keeps Firebase sign-in until Phase 3, because its pages read
     Firestore directly and need a Firebase session. The new sign-in screens and the
     `AuthContext` rewrite ship together with Phase 3's data move.
3. **Sign-in switch + events and ticketing.** Built; switched on with `VITE_DATA_BACKEND=api`.
   - API side: events, orders, Paystack webhook, tickets, check-in, attendees and analytics on
     Postgres (`DATA_BACKEND=postgres`).
   - Frontend: `src/lib/api.ts` (cookie session, same-origin `/api`), API versions of
     `AuthProvider` and `EventsProvider` behind the same hooks, and new screens for sign in
     (email, phone code, Google), sign up, confirm email, reset password and two-factor.
   - Ticketing pages use the API in that mode: checkout and votes (orders), ticket lookup,
     My tickets, check-in scanner (now picks an event), attendee list, transactions, admin
     approve/reject (asks for a reason), and the team manager (event co-organizers).
   - **Firebase sign-in stays the default** until Phase 5 is done, because vendor, payout,
     nomination, broadcast and admin pages still read Firestore. The live site is unchanged.
   - Local run: `npm run dev:pg` in `backend/` (port 5001) and `npm run dev:api` in
     `frontend/` (port 5174). In dev, phone codes are printed to the server log.
4. **Voting and nominations.** Built; migration `0004_voting` applied to the dev database.
   - **Votes are always paid.** The organizer sets a price per vote on each event, and voters
     can buy as many as they like. Votes are counted only after Paystack confirms the payment
     (checkout callback or signed webhook) and the amount matches. A voting event can't go for
     review, or drop its price to zero, without a price (database check plus API).
   - **USSD** (`POST /api/ussd`, Africa's Talking format): event code → nominee code → number
     of votes → confirm → MoMo prompt. The organizer picks the event code (3–8 letters or
     digits, unique). One order per USSD session, so a repeated request never charges twice.
     Production needs `USSD_SECRET`, sent by the gateway as `?key=`.
   - **Live results** over Server-Sent Events (`/api/events/:slug/results/stream`): one poller
     per watched event every 3 s, sent only when counts change (Neon's pooler has no
     LISTEN/NOTIFY).
   - **Nominations:** a public form while the organizer has them open; accepting one puts the
     person on the ballot with the next nominee code.
   - **Nominee profiles are claimed, not handed out.** The organizer enters a nominee's email
     and/or phone, and signing in with that verified email or phone links the profile (voter
     accounts become nominee accounts). No generated passwords. Nominees can edit only their
     bio, photo and link; changing a nominee's contact unlinks the old account.
   - Frontend (API mode): vote price and USSD code in the create wizard and the edit page,
     nominee phone field, live counts and real nominee codes on the voting pages, nomination
     form, a new nominations manager (with nominee sign-in status), and nominee and voter
     dashboards on the API. Also `GET /api/fees` and `GET /api/me/votes`.
   - Tests: 26 HTTP tests in `backend/tests/voting-api.test.ts`.
5. **Marketplace, payouts, admin.** Built; migration `0005_platform` applied to the dev database.
   - **Payouts.** The balance is calculated from paid orders, never stored. Each order records
     the organizer's share (`payout_pesewas`), so a fee the organizer absorbs comes out of their
     payout. Ticket money unlocks the day after the event; vote money unlocks when voting closes.
     Withdrawals (minimum GH₵ 10) lock the organizer's row, so two requests at once can't
     overdraw. An admin sends the money by hand and marks it paid with the transaction ID; a
     database trigger allows only pending → approved → paid, or → rejected. The organizer is
     emailed when a request is paid or declined. Payout details: MoMo (MTN/Telecel/AT, Ghana
     number checked) or a bank account.
   - **Marketplace.** Listings start as drafts and reach review only once the one-time fee is
     paid (Paystack `lst-` order, finished by the callback or webhook; a second payment is
     flagged for refund). A fee of 0 skips payment. Editing a live listing sends it back for
     review without a new fee. Photos must be Cloudinary uploads. Enquiries go to approved
     listings only and are emailed to the vendor, who can mark them read or replied.
   - **Admin.** Overview counts, people (verify or decline organizers with an emailed reason;
     suspend signs the account out everywhere; admins can't be changed from the browser), all
     orders with filters and paging, platform fees, the contact inbox and newsletter list.
   - **Broadcasts.** Email ticket holders and/or voters, one copy per person, sent in the
     background; 5 per event a day.
   - **Uploads.** `POST /api/uploads/sign` signs a direct Cloudinary upload into
     `eventnic/<purpose>/<userId>` (JPG/PNG/WebP, resized to 1600 px). Off until
     `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` are set;
     until then photo upload says it isn't set up yet.
   - Frontend (API mode): new payouts page (organizer and admin), transactions and people
     pages, messages page; the marketplace, vendor, admin dashboard, inbox, contact form,
     newsletter, account settings, checkout fees and revenue tracker all use the API.
   - Tests: 30 HTTP tests in `backend/tests/platform-api.test.ts` (191 in total).
6. **Cleanup and launch.** *(built)*
   - **Frontend is API-only.** The `firebase` package, `config/firebase.ts`, the Firebase
     sign-in/sign-up/payout/admin/broadcast pages, the Firestore nominations feed and every
     `VITE_DATA_BACKEND` switch are gone. `createAdmin.mjs` (which had a password in it) is
     deleted; the first admin comes from `npm run db:create-admin -- <email> "<name>"`, which
     prompts for the password.
   - **Backend is Postgres-only.** The Firestore route handlers (`modules/auth`, `events`,
     `orders`, `tickets`, `ussd`, `webhooks`, `email`, `enquiries`, `stats`), their validators and
     `config/firebase.ts` are removed. `DATA_BACKEND` is gone; `DATABASE_URL` is required in
     production. Readiness checks Postgres only. `modules/paystack.ts` stays (used by the API).
   - **Firebase as a backup.** Every 6 hours in production the server copies Neon into
     Firestore under `neonBackup/{table}/rows/{id}`, with a lease, per-table watermarks and the
     last run summary in `neonBackup/_meta`. Incremental by `updated_at` with a 10-minute
     overlap; writes are idempotent. Never copied: `sessions`, `one_time_codes`,
     `recovery_codes`, and on users the password hash, TOTP secret and lockout counters. JSON
     columns are stored as JSON text; rows too big for Firestore (inline images) drop their
     largest text fields, listed in `_omitted`. Deletes are not mirrored. Needs
     `FIREBASE_SERVICE_ACCOUNT_JSON` on Render; `BACKUP_SCHEDULE=off` turns it off, and
     `npm run backup:firebase` runs one by hand. `firestore.rules` now denies browsers
     everything (deploy it with `firebase deploy --only firestore:rules`).
   - **Deploy config.** `vercel.json` rewrites `/api/*` to the Render service;
     `render.yaml` records the Render settings (build, start with migrations, health check,
     env var names).
   - Tests: `backend/tests/backup.test.ts` (8, PGlite + in-memory store); the HTTP shell
     tests now run without Firebase.
   - Still to do: create the Render service, set its secrets, point the rewrite at its URL,
     and run the full end-to-end test.

## 7. What you'll need to provide

- **Neon:** a project. Send the two connection strings (owner, for migrations; app role, for runtime) as Render environment variables. Don't paste them in chat.
- **Cloudinary:** account cloud name, API key and secret, set in Render.
- **Google Cloud:** an OAuth client ID and secret, with redirect URL `https://<your-site>/api/auth/google/callback`.
- **SMS provider:** an account for OTP texts (Hubtel or Africa's Talking).
- **Render:** environment variables for all of the above, plus `AUTH_SECRET`, `USSD_SECRET` and the Firebase service account for the backup (see `render.yaml`).
- **Vercel:** the `/api` rewrite in `vercel.json`, pointing at the Render URL.

## 8. Risks and how they're handled

| Risk | Mitigation |
|---|---|
| Large rewrite breaks working features | Phase-by-phase on a branch; each phase tested end to end before the next |
| RLS mistakes leak data | Policy tests for every table; app role has no `BYPASSRLS` |
| Neon cold starts on free tier | Pooled connection string; health check keeps API warm |
| Render free tier sleeps | Paid starter instance before the client demo |
| Realtime on Render | SSE with polling fallback; no extra service needed |
