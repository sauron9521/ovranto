# OVRANTO Athlete

Next.js App Router + TypeScript + Tailwind CSS 4 + shadcn/ui, managed by pnpm Workspaces and Turborepo.

## Current product scope

Athlete Web owns the athlete-facing experience. Current routes include `/dashboard`, `/workouts`, `/workouts/new`, `/workouts/[id]`, `/workouts/calendar`, `/exercises`, `/exercises/new`, `/exercises/[id]`, `/profile`, `/athlete/trainers`, `/athlete/programs` and `/athlete/programs/[assignmentId]`, plus public authentication and recovery routes.

The existing `/trainer/athletes` and `/trainer/programs` route family still provides capability-gated legacy trainer workflows, including draft editing. The independent [Trainer Web](../trainer/README.md) already handles dashboard/client reads and published-version assignment. These are distinct implementation surfaces; ADR-005 governs incremental migration. Do not infer that all legacy Trainer routes have moved or that the new builder is released.

## Start

From the monorepo root:

```bash
pnpm install --frozen-lockfile
pnpm --filter @ovranto/athlete dev
```

Open http://localhost:3000.

The workout journal and own/received template libraries recover stale pagination
when another session removes or archives items. A successful out-of-range page
offers a direct return to the last available page (or page one for an empty
collection), without changing the selected filter or folder. Empty-page copy
is distinguished from an empty collection; authentication and error handling
remain unchanged. The exercise catalog and workout, own-template and legacy
program exercise pickers use the same bounded back-navigation rule, retaining
search and selections without mutating workouts or programs.

## Quality checks

```bash
pnpm --filter @ovranto/athlete lint
pnpm --filter @ovranto/athlete typecheck
pnpm --filter @ovranto/athlete test
pnpm --filter @ovranto/athlete build
```

## Architecture

- `src/app/` — Next.js routing, layouts, and global styles.
- `src/widgets/` — page-level sections (Feature-Sliced Design).
- `src/shared/ui/` — reusable shadcn/ui components.
- `src/shared/lib/` — shared utilities.

Add shadcn/ui components from `apps/athlete` with `pnpm dlx shadcn@latest add <component>`.
Keep code in the appropriate FSD slice; do not add a Next.js `src/pages` directory.

## Browser authentication foundation

`src/shared/api/client.ts` wraps `@ovranto/api-client` with browser-session
cookies (`credentials: 'include'`). A 401 means unauthenticated; a 403
means insufficient permissions. The `onAuthFailure` callback can update
client-side UI state without consuming the response.

This is a browser-only adapter. **Next.js Server Components must not reuse
its singleton** for authenticated requests: pass cookies explicitly through
a server-side boundary, with appropriate authorization and CSRF checks.
`/login` provides browser sign-in using the generated `@ovranto/api-client` contract.
It confirms the HttpOnly session through `GET /v1/users/me` before redirecting to
`/dashboard`. The dashboard renders no private information until that check
succeeds. HTTP 401 redirects to `/login`; HTTP 403 shows an access error; network
failures are retryable. Sign-out calls `POST /auth/sign-out` and clears the
server-side session (no JWTs or browser token storage).

Dashboard shortcuts follow the workout action and precede analytics in keyboard order. Athletes see programs and trainers first. Compact screens keep the full tile clickable and hide secondary descriptions.

For local development set OVRANTO_API_INTERNAL_URL=http://localhost:3001 in
apps/athlete/.env.local, plus APP_URL=http://localhost:3000 and
CORS_ORIGINS=http://localhost:3000 in the API environment.

## Server-side browser sessions

- Browser calls to /backend/* are proxied by Next.js to the fixed API origin,
  so the API's host-only HttpOnly session cookie is scoped to the web host.
- Deployments MUST configure a trusted HTTP(S) API origin (prefer OVRANTO_API_INTERNAL_URL) at
  build time and runtime. Legacy GYM_API_INTERNAL_URL is accepted during transition; conflicting or invalid values fail closed. The localhost default is only for development/CI.
- Next.js server pages forward the incoming Cookie header to NestJS /v1/users/me
  with cache: no-store, no redirects, and a bounded timeout.
- Every protected page must perform its OWN session check. Layouts are cached
  by the Next.js client router and MUST NOT be treated as an auth guard.
- Enter the Privacy Center from app settings through a native document link.
  This works before client hydration and requests a fresh protected page with
  current cookies; it does not replace the server-session or action checks.
- Privacy confirmation remains in uncontrolled form inputs only. Tab visibility
  changes, page hide/history restoration and status refresh clear both the
  password and confirmation; hidden pages cannot submit a new intake. An
  already-started request may finish and still requires receipt reconciliation.
- 401 redirects to login; 403 and backend failures render no private content.
  API authentication/authorization still secures every data operation.
- Production: serve the web via HTTPS, confirm cookie HttpOnly/Secure/SameSite
  flags and host-only Domain, and keep the internal API origin trusted.
  Configure NestJS APP_URL to the public web origin for session/CSRF validation.
- Do not call the backend directly from browser code or persist access tokens.
  MFA challenge UI remains a separate PR.

## Registration flow

The public `/register` route uses the existing generated OpenAPI contract
(`POST /auth/register`) and sends only email and password to NestJS.
The browser never stores bearer tokens. The backend enforces password strength,
uniqueness, rate limits and email verification policy; frontend checks only
basic input completeness and matching passwords. HTTP 409 (existing email),
400 (invalid input), 403 (origin security), 429 (rate limit) and network errors
have distinct user-facing messages without exposing backend internals.

Registration creates a session server-side. On HTTP 201 the screen shows
whether verification email submission was `SUBMITTED` or
`RETRY_REQUIRED`; neither status guarantees that the email is verified.
The screen does **not** assume a verified email or automatically redirect
past an authentication check. The existing `/dashboard` route verifies the
session independently via `GET /v1/users/me`. Email confirmation, resend and
password recovery are already implemented at `/verify-email`,
`/verify-email/resend`, `/forgot-password` and `/reset-password`.

## Email verification and resend

The API creates a verification link using `APP_URL/verify-email?token=...`.
The public `/verify-email` page checks the token's shape and **only
consumes the one-time token after an explicit click**, never on a GET or
automatically during hydration (mail scanners may open links). The
browser removes the token query from its address bar during hydration
without reloading, never renders or logs the token, and requests the
same-origin typed `POST /auth/email/verify` with `{ token }`.
The page is noindex/no-referrer and only HTTP 200 is considered confirmed;
HTTP 400 includes expired/replayed links. Do not claim success after
a failed request or infer verification from a logged-in session.

`/verify-email/resend` calls `POST /auth/email/verification` **only
on an explicit button click**. The API sends to the authenticated
user's own email, so there is no free-form email input; HTTP 401
requires sign-in, 409 means already verified, 429 means throttling,
503 means the mailer is unavailable, and 202 means only that the
send request was accepted, not that the message was delivered.
The browser never holds an access token and the Web app continues
to use HttpOnly session cookies through `/backend`.

For local email links, set `APP_URL=http://localhost:3000` in the API
environment. Configure HTTPS, cache/referrer policies and access log
redaction for query strings at the reverse proxy in any deployment.
Actual deliverability, mailer availability and end-to-end confirmation
against a live server require manual integration verification.

## Password recovery

The public `/forgot-password` page submits only a normalized email
to `POST /auth/password-reset/forgot`. HTTP 202 shows the **same generic
message** for existing and nonexistent accounts, without revealing which
accounts are registered. Throttling and transport errors are surfaced as
operational failures, not account-existence claims.

NestJS generates links to `APP_URL/reset-password?token=...`. The
`/reset-password` page parses and bounds the token, uses `noindex`
and `no-referrer` metadata and removes the token from visible browser
history on hydration. A GET never consumes the token: only an explicit
form submission calls `POST /auth/password-reset/reset` with the
opaque token and new password. The browser never renders, logs or stores
reset tokens in local/session storage, or treats HTTP 200 alone as
authorization to enter private pages.

Password complexity and token validity are enforced by NestJS. Client
checks only length, whitespace and matching confirmation. Reset errors
are derived from HTTP status, not untrusted API response bodies. The API
may create an authenticated or MFA-pending session during reset, so the
screen directs the user to the existing login flow; it never bypasses
the independently protected dashboard.

Set `APP_URL=http://localhost:3000` locally. Deployments require
HTTPS, query-string redaction in all reverse-proxy/access logs, secure
session cookies and real SMTP checks. Email delivery and end-to-end
password recovery against a live server are not claimed by offline CI.

## User profile

The dynamic /profile route verifies the cookie-backed session server-side before rendering any private UI. Its client form loads profile data using the typed same-origin GET /v1/users/me and updates using PATCH /users/me. PATCH 200 has no response body in OpenAPI; the UI re-reads GET after successful changes. Weight and height accept decimal values; nullable fields can be cleared. Email and account role are read-only. Avatar upload, replacement and removal are implemented on the same profile page (see below). Tokens and raw API errors are never displayed or stored in browser storage.

## Avatar management

The authenticated /profile page displays a backend-managed avatar from GET /v1/users/me.
Only canonical /avatars/<uuid>.(png|jpg|webp) paths are accepted and mapped to
same-origin /backend/avatars/*, never arbitrary external URLs. Image files are
posted using native multipart FormData with field "file" to POST /v1/users/me/avatar.
DELETE /v1/users/me/avatar removes the avatar only after explicit confirmation.
Both mutations re-read GET /v1/users/me; on failure the UI does not claim success.
Client-side guards allow PNG/JPEG/WebP up to 2 MiB, while the API remains
authoritative for image content validation and dimensions. No bearer tokens,
image blobs, or arbitrary upstream errors are stored or logged. No new packages.

## Dashboard measurements

The Athlete dashboard pairs a 30-day weight chart with the three most
recent journal entries, including entries without a weight. It uses the
journal's UTC daily series and rolling baseline. Recent entries use device
time. The last recorded weight may predate the chart window. The profile
weight is independent and never fills gaps in the journal.

The dashboard requests one bounded history page and one weight series
after the browser account matches the server athlete. It checks the
account again after both reads. Only the validated readings and trend
enter the owner-scoped query cache. Notes stay in the journal. Refetching
hides stale readings, and access loss hides both panels. The journal link
opens `/profile/measurements` for the full history, edits and downloads.

## Body measurement history

Open `/profile/measurements` from the signed-in profile. This owner-only
journal is independent of the profile weight. Log one or more measurements
using a comma or decimal point. Entry times use the device zone. Editing
sends only changed fields, including explicit clears. Deletion requires
confirmation. The client checks the active owner before writes and after
reads. Ambiguous writes are never automatically retried.

Charts use the last available reading per UTC calendar day and preserve
gaps on the time axis. The latest reading is independent of the selected
7/30/90-day chart. The API compares it with a baseline at or before the
rolling cutoff. Missing comparisons display a dash. Body fat changes use
percentage points. History includes all measurements, ten entries per page.

Use **Download CSV** or **Download JSON** to save the entire signed-in
owner's journal, independent of the visible page or chart window. The
browser reads fresh pages of up to 100 entries in API order, checks the
active account after each page and prepares the file locally. Cancel or
leave the journal to stop. Access loss, inconsistent pagination, duplicate
IDs and incomplete responses stop the download. The API uses offset
pagination without a snapshot token, so avoid concurrent edits during
export. Changes that preserve totals and ordering can go undetected.

Both formats contain the measurement ID, UTC measurement, creation and
update times, seven metrics (kg, cm, percent) and notes. JSON is an array
with explicit nulls and the original notes. CSV uses UTF-8 with a BOM,
comma delimiters, decimal points, blank cells for nulls and a leading
apostrophe for formula-like text. Treat downloaded files as private.

## Profile forms (React Hook Form + Zod)

The profile editor uses React Hook Form for field lifecycle, dirty state,
submit handling and accessible inline errors. Zod 4 validates the input via
`zodResolver(profileSchema)` and the same schema is rechecked before building
the typed `PATCH /users/me` payload. Height is an integer between 50 and 300
centimeters, weight has up to two decimal places between 1 and 600 kg and
timezones use IANA names. The API remains authoritative.

Authentication, session verification and avatar upload remain unchanged.
Avoid rewriting other forms in this PR; migrate them in focused follow-ups.

## Login form validation

The login form uses React Hook Form with the Zod resolver. It trims and
validates the email address, checks for a non-blank password without
transforming password bytes, and displays accessible field errors. It keeps
the existing MFA-pending safeguard and verifies the session through
`GET /v1/users/me` before routing to the dashboard. Backend authorization,
rate limiting and credentials checks remain authoritative.

## Registration form (React Hook Form + Zod)

The public /register form uses React Hook Form and Zod 4 for email normalization,
minimum password length and matching confirmation. Field-level messages are
accessible via aria-invalid and aria-describedby. Only email and the unchanged
password are sent through the typed same-origin POST /auth/register. On HTTP 201,
the form clears credentials and preserves the distinction between accepted
verification email submission and successful email verification. NestJS remains
authoritative for password strength, account creation and rate limiting.

## Workout journal (create, edit and log sets)

The private `/workouts` route checks the HttpOnly session on every server page
request before rendering the browser list. It uses `GET /workouts` through the
same-origin typed `@ovranto/api-client` adapter with `view=summary`, a page size of
10, optional status filtering and server-provided pagination metadata. The API
remains authoritative for access controls. HTTP 401 returns to sign-in; HTTP
403, API errors and network outages never display private workout data.

The list distinguishes PLANNED, IN_PROGRESS, COMPLETED and CANCELLED workouts,
shows scheduled dates and exercise counts when available, and handles loading,
empty, error and retry states. At `/workouts/new`, an authenticated user with workout permissions
can choose exercises and planned sets, then persist a workout through
`POST /workouts`. `/workouts/:id` shows details and supports editing name/notes for
PLANNED workouts, starting/cancelling/completing a workout, and recording or
correcting actual set results while it is IN_PROGRESS. These writes go through
the typed same-origin API; the backend enforces ownership and state transitions.
No browser token storage.

On **Workouts → Completed**, use **Download CSV** or **Download JSON** to
save all completed workouts, including those outside the current page. The
browser reads fresh pages of 20, checks the signed-in account after every
page and prepares the file in memory. Cancel, change filters or leave the
page to stop. The API does not guarantee a snapshot across concurrent edits.

Web and Mobile use the same version 1 format. Times are UTC. JSON preserves
exact decimal strings and nulls. CSV includes one row per recorded set and
a row for each workout without recorded sets. Formula-like text gets a
leading apostrophe. Both formats omit identifiers, notes, planned targets
and skipped or pending sets.

For one completed workout, open its details and select **Export results**.
The browser fetches the localized summary on demand and rechecks the account.
Review the text before copying, sharing (when supported) or downloading TXT.
JSON includes the same text, schema version 1 and structured recorded results.
Workout and exercise names may identify you. Hiding the tab closes the preview.

When a status filter has no results, athletes can reset it and return to the first
page. The calendar shows a chronological agenda on narrow screens and a Monday-first
month grid on wide screens. Both use the same scheduled workouts, device-local
dates, times and derived statuses. The current-month action resets month navigation.

### Active workout rest and quick entry

When editing a pending set, athletes can copy missing reps and weight from the
last completed set of the same type in that exercise. This changes only the
open form. Saving still requires an explicit action.

The inline timer starts only after the API confirms a pending set as completed.
A positive saved rest duration takes precedence over the account default. Zero
means no rest. If settings are unavailable or auto-start is disabled, no new
countdown starts. The timer follows the open editor, including Save and next.
Skipping rest never changes a workout. The deadline survives client navigation
inside the protected layout and is recalculated on foregrounding. Reloading the
document or leaving the protected layout drops the in-memory timer. There is
no background notification or cross-device countdown.

## Exercise progress

Athletes can open `/exercises/[id]/progress` from a strength exercise or a
completed workout. The page checks the live athlete capability. The existing
analytics API reports completed workouts grouped by UTC day over 7, 30 or
90 days. The chart compares daily maximum recorded weights, including zeros.
The change compares the latest two days with a known weight. No estimated
one-rep max or lifetime record is inferred.

The separate set breakdown loads on demand. It covers only the most recent
occurrence in a completed workout in the last 90 days, independent of the
selected chart period. Completing a workout invalidates cached analytics.

## Exercise library

`/exercises` shows the searchable, paginated catalogue with type and taxonomy
filters. `/exercises/new` lets authenticated athletes/trainers create a custom
exercise with muscle groups and optional equipment. Athletes can choose private
visibility or selected-trainer access (which still requires a separate grant).
`/exercises/:id` shows details and allows the owner to edit or archive their
custom exercise. Global exercises are not editable by ordinary athletes, and
private exercises remain invisible to unrelated users. These permissions are
validated by NestJS, not merely by hidden Web controls.

## Relationships, athlete assignments and legacy trainer program editing

`/trainer/athletes` and `/athlete/trainers` provide role-specific relationship
lists with invitations, status filters and available relationship actions. Both
views share a typed TanStack Query: each list key includes actor ID, actor role,
status and page, while contact search remains local to the loaded page.
Invitations and accept/decline/cancel/terminate actions use shared
TanStack Query mutation hooks, replacing manual request/loading/error state.
Only successful writes invalidate relationship status/page caches: invitations
mark lists stale without an extra request for the old filter, while status
changes revalidate active lists. Failed writes preserve entered form data and
show safe messages; 401 clears the private cache and redirects to login.
Request cancellation, retry and session-expiry handling for list queries are
preserved. HTTP 401 clears the browser query cache and hides private contacts
before redirecting to login; historical relationships still redact contacts.
`/trainer/programs` lists a trainer's programs and versions with pagination and
status filters; `/athlete/programs` lists assigned programs. The trainer-only
`/trainer/programs/new` page uses React Hook Form + Zod and the typed same-origin
`POST /training-programs` operation to create version 1 as a **DRAFT**. Title
is required (2–120 characters), while description (up to 5000 characters) and
duration (1–52 weeks) are optional. The API remains authoritative for role
checks and validation; 401 redirects to login and other errors never expose
raw server messages. A successful create returns to the owned program list.

Trainers can open `/trainer/programs/[programId]` to see the latest version,
status, description and duration. For an active DRAFT, React Hook Form + Zod
validates edits and uses the generated API client for
`PATCH /training-programs/{programId}/versions/{versionId}`. Empty description
and duration fields intentionally send `null` to clear saved values. The
backend enforces ownership, immutable published versions, archive restrictions
and week-duration consistency. Only a successfully saved version updates the
display; HTTP 409 prompts a reload, and 401 redirects to login. The page
verifies its own server session and hides foreign or unavailable programs.

The latest-version details screen also loads its workout days from the typed
`GET /training-programs/{programId}/versions/{versionId}` response. Trainers
can see workout days ordered by week and day (including existing published
days), and add a day to an editable DRAFT using React Hook Form + Zod and
`POST /training-programs/{programId}/versions/{versionId}/workouts`.
Week numbers are 1–52, days 1–7, and the week must not exceed the configured
program duration. The API enforces unique (week, day) pairs, trainer ownership,
and draft immutability after publication; the Web shows safe error messages
for conflicts or access failures. Adding a day updates the visible list
without requiring a reload.

For editable DRAFTs, trainers can also update or remove an existing workout day
via the typed same-origin `PATCH/DELETE
/training-programs/{programId}/versions/{versionId}/workouts/{workoutId}`
operations. React Hook Form + Zod validates editing, and PATCH sends
`notes: null` to clear existing notes. Deletion requires an explicit inline
confirmation; cancellation performs no request. The returned version replaces
the rendered list after successful mutations, including when days reorder.
409 conflicts and revoked draft permissions are handled without displaying raw
server errors. Published or archived versions remain read-only in the Web and
are rejected by the API even if called directly.

An editable DRAFT training day can also gain a catalogue exercise through the
typed same-origin `POST /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises`.
A searchable and paginated catalogue offers global or trainer-created,
non-archived exercises; the backend remains authoritative for ownership and
availability. The picker reuses the main exercise catalog's cancellable TanStack
Query and normalized search/page keys, with a 250 ms input debounce and 30-second
freshness window to avoid repeated requests. Athlete-only, archived, and already
added exercises stay unavailable for selection; the backend still validates all
writes. HTTP 401 clears private cached data and redirects to login. The browser uses React Hook Form + Zod, excludes duplicates in
the current workout and supports optional notes. On HTTP 201, the full returned
program version updates exercise names, types and set counts immediately.
Existing published exercises remain visible but cannot be added to. Errors are
mapped from HTTP status without exposing raw backend responses.

An editable DRAFT program exercise can now add planned sets via typed same-origin
`POST /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}/sets`
(where the path exercise ID is the **program exercise record**, not the global
catalogue exercise ID). React Hook Form + Zod validates set type, integer
repetitions/duration/rest/RIR, decimal weight/distance (two places), RPE
(one place), and optional notes. Omitted fields remain unspecified; the API
allocates monotonically increasing set numbers and enforces authorization.
The full version response updates the visible workout immediately; existing
sets render read-only with their targets, including in published versions.
For declined/immutable requests, Web shows status-based errors, not raw API
payloads. Browser tests cover real API persistence and trainer isolation.

Editable DRAFTs also support editing or deleting existing planned sets using typed
same-origin `PATCH/DELETE /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}/sets/{setId}`.
Editing reuses the existing React Hook Form + Zod validation; blank numeric
fields or notes are explicitly sent as `null` to clear previously planned
targets. The saved version is displayed immediately, and cancellation does not
issue a mutation. Deletion is gated by a separate in-page confirmation; 401
redirects to login, while access and stale-draft failures show safe errors.
Published plans display all saved targets but never offer edit/delete controls,
and the backend refuses direct mutation requests. Browser E2E covers editing,
null clears, persistence after reload, cancel/confirm deletion, and ownership.

In editable DRAFT program exercises, trainers can move a planned set up or
down via the typed same-origin `PATCH /training-programs/{programId}/versions/{versionId}/workouts/{workoutId}/exercises/{exerciseId}/sets/reorder`.
The client sends an exact permutation of **all** set IDs (not partial
positions), and the API transaction atomically updates set numbers.
The first/last move buttons are disabled at their respective boundaries,
and pending changes disable competing set actions. On HTTP 200, the full
returned version refreshes the displayed list; errors derived from HTTP
statuses are shown without raw server details. Published programs display
the saved set order but provide no move controls; NestJS also rejects
reorder requests against published versions.
The browser+real API tests check both directions, preservation after reload,
ownership, and invalid permutations.

The Web still shows only the **latest version**, not the full version history.
Editing/removing/reordering individual exercises and publishing versions are not documented as implemented by this legacy editor. The separate Trainer Web already supports assigning a published version to an active owned client. See its guide for that flow and remaining migration boundaries.

## Browser E2E (Playwright + Chromium)

Browser tests live in `apps/athlete/e2e/specs/` and use the **real Next.js UI**
and its same-origin `/backend` rewrite. An isolated, loopback-only Node HTTP
fixture API in `e2e/support/mock-api.mjs` supplies deterministic authentication,
role, profile and workout responses. **No real user accounts, secrets or
production/staging databases are accessed.** API behavior is intentionally
limited to the endpoints exercised by these browser scenarios.

From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm --filter @ovranto/athlete exec playwright install chromium
pnpm --filter @ovranto/athlete test:e2e
```

Playwright starts and stops the fixture API on `127.0.0.1:3101` and Next.js on
`127.0.0.1:3100`. Both ports must be available. It deliberately refuses to
reuse a server on either port, to avoid testing against a real local API by
accident. No `.env.local` or remote API configuration is required.

The browser suite covers: anonymous redirects, unsuccessful login, client-side
validation, HttpOnly cookie session and sign-out, profile edit/reload, workout
listing/filtering, and athlete/trainer role isolation. It runs separately from
fast Node unit tests via `test:e2e`.

GitHub Actions executes the browser suite whenever Web or shared dependencies
change. The protected `Quality / Node 24` check fails if the browser job
fails or does not run when required. On failure, a short-retention trace,
screenshot and HTML report artifact is uploaded for debugging.

**Scope limit:** This verifies browser routing, UI behavior, cookie proxying
and expected HTTP contracts against a deterministic fixture API. Real NestJS,
PostgreSQL, Redis, migrations and true authorization are exercised by the
separate API integration/E2E suite, not the fixture server. An additional
Web-to-real-Nest integration suite is available separately as described below.

## Browser integration with the real API

`pnpm --filter @ovranto/athlete test:e2e:integration` runs Chromium against real NestJS,
Next.js and PostgreSQL. Set identical `DATABASE_URL` and `TEST_DATABASE_URL` values
pointing to a disposable loopback PostgreSQL database whose name ends in `_test`.
Generate Prisma, apply migrations and build the API before running the suite:

```bash
pnpm --filter @ovranto/api db:generate
pnpm --filter @ovranto/api db:migrate:deploy
pnpm --filter @ovranto/api db:seed
pnpm --filter @ovranto/api build
pnpm --filter @ovranto/athlete test:e2e:integration
```

Provide the API's required test JWT/environment settings. The suite reserves
ports 3200/3201 and creates unique users in the disposable database. It covers
login, secure HttpOnly cookies, profile persistence, role isolation and session
revocation, plus browser creation/editing of workouts and sets and creation/editing
of private exercises. The privacy scenario confirms that guests and unrelated
athletes cannot read or mutate another user's private exercise. Twelve authenticated
profile reads within one minute guard against the former 10/minute limit; an
independent HTTP context also requires 401 when replaying a revoked session.

The integration spec files live in `e2e/integration/`. The `test:e2e:integration`
command runs **every spec in a separate Playwright invocation**, restarting its
disposable API/Web servers between files to preserve the real API's per-IP
registration rate limit. Do not bypass throttling, reuse an existing server or
point the test database at production. The `Web / Real API and PostgreSQL`
required CI check provisions disposable PostgreSQL, applies the initial Prisma
baseline and seeds exercise taxonomy. On GitHub Actions, four matrix jobs run
disjoint groups of spec files in parallel. Each job has its **own runner and
disposable PostgreSQL**, while API and Web servers are still restarted between
spec files to retain the original per-IP rate limits. The stable required gate
passes only when **all four** shards pass; failed shards retain distinct trace
artifacts. No existing database is reset.

Local runs are unsharded by default. To run just one CI shard for debugging, set
both environment variables before the same command, for example:

```bash
WEB_E2E_SHARD_INDEX=1 WEB_E2E_SHARD_COUNT=4 pnpm --filter @ovranto/athlete test:e2e:integration
```

Invalid shard values and empty shard assignments fail rather than silently
skipping tests. Run `pnpm --filter @ovranto/athlete test` to verify the shard contract.

## Browser server-state queries (TanStack Query)

The root client provider creates one in-memory QueryClient per browser app instance.
It is never shared between server requests and never persisted in browser storage.
The first migrated feature is the workout summary list, whose query key includes the
status filter and page number; requests use the generated OpenAPI client and abort
signals. A 401 clears query state, redirects to /login, and hides private content.

Queries are considered stale immediately, so navigating back to the workout list
revalidates after existing create and edit routes. The exercise catalog also uses
TanStack Query: each list key includes search, exercise type, muscle group, equipment
and page. Search input is debounced by 250 ms; request cancellation prevents stale
results from replacing newer filters. Successful exercise creation, editing and
archiving invalidate the exercise-list cache so returning to the catalog reflects
server changes. Individual exercise details now use an ID-scoped query, and
successful edits update the detail cache immediately. Archiving invalidates the
detail without refetching an archived record during navigation.

The muscle-group and equipment catalogues share one cancellable TanStack Query
with a five-minute stale time. Catalog, creation and editing screens reuse the
same taxonomy data instead of triggering duplicate API calls on each mount.
Request errors retain safe retry messages; a 401 clears session-specific query
state and redirects to login. Exercise details remain private and unpersisted.

The trainer training-program list also uses TanStack Query with separate keys for
status and page. Each request carries an AbortSignal and is scoped to the
authenticated trainer by the API. Program creation and draft editing now
use typed TanStack Query mutation hooks; only successful writes invalidate
the entire trainer-program list namespace, so cached entries refresh on
navigation. Individual program details use a program-ID query key and a
cancellable typed request. A successful draft edit updates only the matching
version in the detail cache from the server response, and marks the separate
version/workouts query stale without overwriting its nested data. Both
mutations centralize safe errors and 401 cache clearing/login redirects;
failed saves keep the form and its edits available for correction.
HTTP 401 clears the browser query cache and redirects to /login, while
404/403 errors do not reveal another trainer's private programs.

The athlete assignment summary list also uses TanStack Query with its own
status- and page-scoped keys, separate from the trainer's program library.
Requests are cancellable and always use `view: 'summary'` to limit the data
returned for each assigned program. Only the authenticated athlete's
assignments are available from the API. Filtering and pagination use separate
cache entries; stale results are revalidated on revisit. On HTTP 401, the
query cache is cleared and private results are hidden before redirecting
to /login.

An active athlete can expand a program to fetch its published schedule on
demand. Only matching active assignments, relationships and version days
are actionable. Planning creates a separate personal workout with the v1
from-program operation. The athlete explicitly opens it, starts it, records
sets and confirms completion. This does not complete the entire assignment.

The assignment detail page verifies the athlete capability on each server request.
The account-scoped query checks the athlete, assignment, version and nested
day, exercise and set references before displaying a schedule. It exposes
no contact fields. Select a populated week and expand days to review the
published prescription. History is per assignment. The API supplies no
day ID on these history items, so never infer a day from titles or dates.
In-progress links reopen existing workouts by ID. The planning action creates
a new workout and is only available for active assignments and relationships.
Historical records remain read-only in this view when access to planning ends.

A pending creation stores a random idempotency key in session storage scoped
by athlete, assignment and day. A manual retry in the same tab reuses the key
after a lost response, including across reloads. No automatic replay occurs.
If the tab was closed or storage cleared, check existing workouts before
planning again. A confirmed workout can be opened from its day card.
Trainer progress shows the authorized aggregate after refresh, without
exposing the athlete's set results. See the [browser journey](e2e/integration/trainer-web-program-assignment.spec.ts).

Each training-program version's workouts also use a typed TanStack Query with a
key scoped to both program and version IDs. The fetch is abortable, while
successful draft workout creation, editing and deletion write the server's full
updated version into that key immediately. The same callback updates this
version cache after exercise, set and set-order edits, so nested changes stay
in sync without duplicating local copies. HTTP 401 clears the session-specific
query cache and hides the affected workout list before redirecting; 403/404
retain the existing generic permission message.

On successful login or sign-out, the browser query cache is cleared to avoid
cross-account data exposure. When moving workout write actions to mutations,
invalidate the workout list query keys on successful server responses.

Run `pnpm --filter @ovranto/athlete test` and `pnpm --filter @ovranto/athlete test:e2e`.

## Production API origin guard

The Next.js rewrite now fails closed in production when neither compatible origin variable is configured.
Set it to the private, trusted API HTTP(S) origin for both **build and runtime**.
CI uses a loopback fixture origin only during build; it is never a deployment value.
Development without the variable retains the `http://localhost:3001` default.

## Shared OVRANTO theme

Athlete Web imports `@ovranto/design-tokens/ovranto.css`, the same canonical palette as Trainer, Admin and Landing. Use semantic utilities instead of duplicating surface, text or primary values in `globals.css`. System follows the OS preference; explicit Light/Dark choices are persisted in the host-only `ovranto-theme` cookie. The server root layout applies the initial class before hydration. See the [shared design tokens guide](../../packages/design-tokens/README.md).

## DEP03 — Docker pilot

From the repository root:

```bash
docker build -f apps/athlete/Dockerfile -t ovranto-athlete:pilot .
node apps/athlete/scripts/docker-smoke.mjs ovranto-athlete:pilot
```

Optional standalone build preserves ordinary local Next dev/start. The image
uses a non-root runtime and the fixed internal API alias `http://api:3000`
at both build and startup. A different runtime upstream fails closed to
prevent a compiled rewrite and SSR session check from disagreeing. Use an
isolated network per environment; never connect staging to production API.
The image is not a production release. The smoke uses a synthetic HTTP fixture
on a disposable network, verifies transport of cookies and origin, SSR and
compiled assets. It does not prove real NestJS CSRF enforcement, browser
cookie behavior over HTTPS or actual staging authorization; existing real API
E2E and #351 remain required. No live DNS, credentials or deployment.
See the [full-stack plan](../../docs/operations/full-stack-deployment-plan.md).
