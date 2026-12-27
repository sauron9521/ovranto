# OVRANTO Mobile

Expo SDK 58 + React Native + Expo Router + TypeScript, as an isolated pnpm workspace.

## Get started

From the monorepo root:

```bash
pnpm install --frozen-lockfile
pnpm --filter @ovranto/mobile start
```

Use the Expo CLI terminal to launch Android or iOS. On Windows, Android Studio or a physical
Android device is supported; for iOS native simulators use macOS/Xcode or EAS Build.

```bash
pnpm --filter @ovranto/mobile android
pnpm --filter @ovranto/mobile web
```

Expo Go availability varies by SDK and store release. If Expo Go does not support SDK 58
on your device, use a development build.

## Quality checks

```bash
pnpm --filter @ovranto/mobile lint
pnpm --filter @ovranto/mobile typecheck
pnpm --filter @ovranto/mobile test
pnpm --filter @ovranto/mobile build
```

The `build` script exports both Expo web and **iOS JavaScript bundles** for CI. It does
not produce an iOS/Android binary or exercise an iOS simulator. Native binaries require a separate EAS build; see the [native staging smoke guide](docs/native-staging-smoke.md) and [release channels](docs/release-channels.md).

Web export stores Metro's temporary bundles in `apps/mobile/.cache/expo-tmp/`
on the workspace drive. This avoids filling the Windows system temp drive when
the repository lives on another disk. The directory is ignored by Git and may
be removed when no export is running.

## Structure

- `src/app`: Expo Router routes and navigation.
- `src/screens`: screen components (FSD-friendly).
- `src/shared/ui`: platform-specific UI components.
- `src/shared/config`: visual tokens and shared configuration.

No additional Metro monorepo overrides are needed with modern Expo SDKs.
`ios/` and `android/` are excluded for Continuous Native Generation.

## Current application scope

| Area      | Implemented routes / functionality                                                                                        |
| --------- | ------------------------------------------------------------------------------------------------------------------------- |
| Account   | Sign-in, session recovery, home, profile and profile editing                                                              |
| Workouts  | Paginated list, multi-exercise creation, detail, planned title editing, start/complete/cancel and in-progress set results |
| Programs  | Paginated active assignments, assignment detail and workout creation from a program                                       |
| Exercises | Read-only searchable catalogue with taxonomy filters                                                                      |
| Progress  | Summary and per-exercise statistics                                                                                       |
| Trainer   | Trainer-athlete relationship screen, gated by live capability                                                             |

The protected Privacy Center deletion-intake screen also invalidates its own
focused confirmation scope when AppState stops being active, independently of
Auth cache cleanup. It clears the password and confirmation, aborts pending
GET/POST work and ignores late responses. Returning to foreground never reopens
the old confirmation or replays a POST; reopening the verified screen starts a
fresh GET to reconcile a possibly committed receipt. This is client-side
defense in depth, not deletion fulfillment or device acceptance.

These are implemented UI slices, not native release acceptance. Device-level interruption/recovery, staging smoke and release approval remain separate gates. See [offline-first design](docs/offline-first-design.md) and [push notification design](docs/push-notification-design.md) for planned capabilities; design documents do not imply delivery.

## Live account capabilities (Mobile + Trainer)

Expo uses the **same account identity** as Athlete Web and Trainer Web, but
authenticates natively with short-lived Bearer access tokens plus a rotating
refresh token in SecureStore. The legacy `account.role` is display metadata,
**not** an authorization grant.

- Before unlocking private native navigation on sign-in, session restore and
  manual recovery, verify both `GET /users/me` and
  `GET /users/me/capabilities` against the Nest API. Accept only strict
  `{ athlete: boolean, trainer: boolean, admin: boolean }` payloads.
- A verified `ATHLETE` with approved TrainerProfile retains **both** athlete
  workouts/progress and trainer-athletes access; a revoked profile loses trainer
  navigation/queries without losing athlete access. ADMIN does not inherit
  either consumer product.
- On background/inactive, hide capability-gated navigation and clear private
  query caches; re-fetch live grants on foreground. A failed verification
  cannot reuse a stale grant or reopen a privileged screen.
- Revocation, resource ownership and IDOR checks are **always** enforced by
  NestJS; these Expo UI guards are defense-in-depth, not an API security policy.
- Real API regression: `apps/athlete/e2e/integration/mobile-token-capabilities.spec.ts`
  uses the **actual Expo bearer client and MobileTokenSession** with an
  in-memory SecureStore stand-in against disposable Nest/PostgreSQL and compares
  grants with the Web cookie identity. It checks approval/revocation, ADMIN,
  refresh rotation, independent browser logout and token revocation.
- **Not an emulator/device verification:** this integration spec cannot exercise
  actual iOS Keychain / Android Keystore, app lifecycle UI, or physical device
  transport. Manual/staging Maestro checks continue to cover those native
  behaviors. Never run the PostgreSQL integration spec against production DB.

## Native authentication and refresh-token rotation

- On iOS/Android, of the authentication credentials, only the opaque **refresh token** persists in Expo SecureStore
  (iOS Keychain / encrypted Android Keystore). Access tokens stay in memory.
- On startup, the app reads the stored token and requests one rotation via
  `POST /v1/auth/token/refresh`. Only verified `GET /users/me` and current `GET /users/me/capabilities` responses
  unlock protected navigation; a full-screen loading overlay hides sign-in
  during the attempt.
- When an access token approaches expiry, concurrent API requests share one
  refresh operation. The app can post once to the legacy URI only after an
  explicit missing-route 404 for the versioned POST and while the session is
  current. Transport errors, rate limits and server errors end the attempt.
  NestJS invalidates the token family if a spent token is reused.
- Rejected refresh tokens (401/403) clear the local session and all private
  TanStack Query caches. Network/5xx failures do not erase possibly valid
  stored credentials; they leave protected screens locked until revalidation.
- Logout clears tokens in memory and query caches immediately, deletes the
  stored credential, and best-effort revokes it via `/v1/auth/token/revoke`.
  Sign-in and revocation can use the legacy URI after an explicit missing-route
  response. The app sends bearer requests without Web cookies.
- On Expo Web, the token store is deliberately **memory-only**; no bearer
  credentials are written to browser storage.
- If a rotated refresh token cannot be stored, the local session is invalidated
  and the successor is revoked on a best-effort basis.
- iOS Keychain data can survive reinstalling the same app; use explicit logout
  and server revocation where appropriate.

The SDK 58 `expo-secure-store` native config plugin is enabled; Android Auto
Backup excludes SecureStore data automatically. A compatible development build
or Expo Go runtime is required on physical devices. JS-bundle CI does not
exercise actual iOS Keychain or Android Keystore behavior. Use HTTPS for
non-local API endpoints.

For a physical device, copy `apps/mobile/.env.example` to `apps/mobile/.env.local`
and set `EXPO_PUBLIC_API_URL` to the development computer's reachable LAN IP
(e.g. `http://192.168.1.20:3001`, replacing it with your real address). The
Android emulator typically uses `http://10.0.2.2:3001`, rather than
`localhost`. Never put a secret in an `EXPO_PUBLIC_*` variable.

### Login troubleshooting (native and Expo Web)

The Next.js app uses a same-origin `/backend` rewrite and cookie sessions,
while Expo talks directly to the API using `POST /v1/auth/token`. A working
Next.js login therefore does **not** prove that Expo can reach the API.

1. For Expo Web at `http://localhost:8081`, add that exact origin to the
   **actual** `apps/api/.env` `CORS_ORIGINS` list and restart NestJS.
   The API applies the same explicit list to the built-in CSRF origin check,
   while retaining the narrower web-only cookie session trust policy.
   If Expo Web is served from a LAN address, explicitly add that origin too.
2. For a real phone on Wi-Fi, use your computer's LAN IP in
   `apps/mobile/.env.local`, not `localhost` or `10.0.2.2`.
   Make sure the API listens on the LAN interface and Windows Firewall permits
   inbound connections to the dev API on port 3001.
3. Restart Expo with `pnpm --filter @ovranto/mobile exec expo start --clear`
   after changing `EXPO_PUBLIC_API_URL`. Check that
   `http://<your-LAN-IP>:3001/health/live` loads from the phone's browser.
4. The sign-in error now distinguishes token issuance (API/CORS/network),
   protected storage (SecureStore), and profile verification (`/users/me`).
   On Expo Web, inspect DevTools Network for `POST /v1/auth/token`; a blocked
   preflight suggests CORS, while a `403` on POST may indicate CSRF.

Never disable CSRF or configure wildcard CORS for a development workaround.
Do not post login responses, bearer/refresh tokens or passwords in issue logs.

## UI foundation (gluestack-ui v5)

Mobile UI components live under `src/shared/ui/gluestack` and are copied into the
app instead of being shared with the Next.js workspace. The stack uses gluestack-ui
v5, UniWind and Tailwind CSS v4; styling tokens are defined in `global.css`.
`metro.config.js` wires UniWind only into the mobile Metro bundler. The root
layout wraps Expo Router with the UI provider without removing auth route guards.

To add a component, run this from `apps/mobile` in a Unix shell or WSL
(the gluestack CLI still has limited native Windows support):

```bash
pnpm dlx gluestack-ui@latest add input --use-pnpm -y
```

Commit the generated component and the updated `pnpm-lock.yaml`. Keep the
`@/*` alias rooted at `src`; re-check `src/app/_layout.tsx` after running
`init` because the generator does not handle Expo Router guarded routes.

The app retains the Gluestack UI provider for overlay, toast and theme support.
Screens use their current React Native UI implementations. Unused generated Box,
Button and Text primitives are not kept as scaffolding; add a component when a
feature actually needs it.

## Mobile TanStack Query v5

The mobile app wraps authentication and navigation in `MobileQueryProvider`,
creating one isolated QueryClient. Defaults: 30 seconds stale time, 5 minutes
cache garbage collection and one retry for reads (none for mutations).
Android/iOS app focus events use React Native `AppState`; the web build uses
normal browser focus handling.

The profile uses the shared typed API via `useAccountQuery`, scoped to a user ID.
Successful login seeds the account cache from the verified `GET /users/me` call.
Logout clears tokens and **all query cache data** synchronously before remote
token revocation, avoiding cross-user data leaks. A genuine 401 signs the user
out; transient network errors and HTTP 5xx do not discard their credentials.

Future features should use feature-owned query hooks and query keys; do not
persist private query data in AsyncStorage or localStorage. Token refresh and network awareness are implemented separately as described in this guide; do not introduce automatic write replay.

### Workout set reconciliation on resume (#324)

The workout-details query is account- and workout-scoped. Returning to its
Expo Router screen triggers an **active read-only GET**, even if the cached
snapshot is younger than the default 30-second stale window. On Android/iOS,
`AppState` foreground and network-reconnect events also revalidate this query
unconditionally; background/offline/inactive-account focus does not issue a
private request. Other workouts are not invalidated.

During canonical refresh, the native details screen announces that the set
state is being checked and blocks set edits and workout completion until the
server response arrives. A failed refresh cannot silently advertise stale
confirmed data. A newer server snapshot also supersedes a locally acknowledged
PATCH response, including when the server reports the previous PENDING state.
A GET only counts as a successful canonical read when every set has a valid
nonnegative revision and belongs to its containing exercise; malformed data
does not release a pending write guard.
Successful PATCH responses cancel overlapping GETs before updating the local
cache; an account check prevents reinstating private cache after sign-out.

**No PATCH is automatically retried or replayed** on screen focus, app resume,
or network reconnection. A lost write response must be reconciled with GET;
any subsequent write still requires explicit user action. This is _not_ an
offline write queue or a device-level E2E acceptance claim.

### Ambiguous workout-set writes: lost PATCH response (#324 follow-up)

Set writes require a verified athlete and an active workout containing the
requested set at its expected revision. The scoped client checks the session
during token retrieval. A response from a previous session cannot sign out a
replacement session, update its cache or initiate reconciliation, even if the
same account signs in again. Success requires matching set and exercise IDs,
the requested status, exactly one revision increment and the submitted metric
values (including explicit nulls). Decimal strings are compared numerically;
omitted fields remain server-owned, except that a skipped set must have all six
actual performance fields cleared as required by the API. A mismatched receipt
uses the same GET-only verification as a lost response.

HTTP 404 or 409 leaves writes blocked on the current screen until a newer detail
GET succeeds. A missing or inaccessible set/workout can mean the cached state
is stale; the response does not confirm that the resource can still be edited. The explicit verification button remains available after a failed
read. HTTP 429 pauses the row using Retry-After seconds or an HTTP date
(default 60 seconds, capped at one day). Expiry only enables a manual action.

A rejected HTTP 404/409/429 and an offline **preflight** are definitive failures:
no automatic GET reconciliation is needed for a request that the server rejected
or that the client never sent. Once a PATCH has been attempted, however, a
transport exception, HTTP 408/5xx, or HTTP 200 without a usable response body
**cannot prove the write was rejected**. These outcomes use an explicit
`WorkoutSetOutcomeUnknownError` rather than a generic "not saved" message.

For an unknown result, the mutation hook **never replays PATCH**. It invalidates
only the active account's current workout GET, checks the verified session
cache, and requests a read-only server snapshot if online and the workout
screen is mounted. Unsuccessful GET, offline or sign-out do **not** count as
verification. The pending GET remains eligible for an explicit screen-focus
or network-reconnect refetch from the previous reconciliation slice.

While the outcome is unverified, the row blocks both complete and skip actions
and announces why resubmission is unsafe. The UI releases that block only
after a **new successful canonical GET** for this account and workout. This is
tracked with a separate account-scoped `workoutDetailRead` counter, incremented
only by successful, non-aborted GET reads. The minimum required revision is
captured **after** the first failed verification (not at PATCH submission), so
a GET that raced with a lost response cannot accidentally release the lock;
a sibling set's PATCH cache update
cannot fake verification. After GET, the server-provided set status is shown;
any later change still requires an **explicit user press**. No private state
is persisted for replay or sent to analytics, and device-level interruption
acceptance remains separate from component tests.

## Windows + pnpm Expo Router entry

The mobile package uses its own `apps/mobile/index.js` entry file, which imports
`expo-router/entry`. Do not replace `main: "index.js"` with
`main: "expo-router/entry"`: resolving the package entry directly can cause
Metro to look for `./apps/mobile/node_modules/expo-router/entry` from the
**monorepo root** on Windows. Keep Expo Router's plugin and `src/app` routes.

If an existing local Metro server still uses a stale path, stop it and from
the repository root run:

```powershell
pnpm install --frozen-lockfile
pnpm --filter @ovranto/mobile exec expo start --clear
```

To confirm the local pnpm installation exposes Expo Router:

```powershell
pnpm --filter @ovranto/mobile exec node -p "require.resolve('expo-router/entry')"
```

The `pnpm --filter @ovranto/mobile build:ios` command bundles **iOS JavaScript**
without Xcode, so CI detects native Metro entry failures as well as web errors.
It is not a substitute for device/simulator testing or an EAS build.

## Windows Metro development / isolated pnpm candidate

Historically, native Metro integrations failed under isolated pnpm symlinks
on Windows (including HMR resolution and SHA-1 file-map errors). The accepted
fallback was `nodeLinker: hoisted`. This proposed migration uses
`nodeLinker: isolated` for the entire monorepo to preserve per-app React peers.
It is not accepted until the owner reviews the targeted Windows Metro result,
full CI and production build evidence. Do not suppress Expo Doctor findings.

When changing linker, stop Metro and reinstall from a clean checkout with
`pnpm install --frozen-lockfile`; do not reuse an old node_modules layout.
Rollback means reverting the linker change and reinstalling from the previous
reviewed lockfile in a clean checkout. Do not delete user or native app data.

The existing required Linux Metro check remains unchanged. The separate
`Mobile / Linker compatibility (targeted)` workflow exercises real Windows
Metro with `dev=true`, the installed React singleton, SDK dependency checks
and Expo Doctor for linker-related changes. It does not restore Windows jobs
to ordinary CI or certify native binaries, devices or release readiness.

## OVRANTO design tokens

The existing native StyleSheet adapter in `src/shared/config/theme.ts` consumes `ovrantoNativePalette.dark` from `@ovranto/design-tokens/ovranto-native`. UniWind's `global.css` defines both OVRANTO Light and Dark semantic palettes. This does not mean all native screens already support switching between Light, Dark and System: the current StyleSheet adapter remains dark. Keep native channel mappings synchronized with the [shared design tokens guide](../../packages/design-tokens/README.md).

## Expo Web / React 19 theme initialization

The generated gluestack-ui v5 web provider originally rendered an executable
`<script>` tag inside its React component, which React 19 warns is not executed
on client-rendered pages. The web provider now applies theme classes in a
client layout effect, including immediately reading the OS theme on mount and
subscribing to its changes. This keeps the theme synchronized without rendering
a script element. Native iOS and Android provider logic is unchanged.

## React Hook Form + Zod 4 (sign-in)

The mobile app uses the same dependency versions as the Next.js web workspace:
`react-hook-form@7.92.0`, `@hookform/resolvers@7.0.5` and `zod@4.6.7`.
For React Native `TextInput`, use React Hook Form `Controller` (not DOM-style
`register`) together with `zodResolver` and a feature-owned Zod schema.
The sign-in schema lives in `src/features/auth/lib/login-flow.ts` and is also
used by the imperative auth service so input rules cannot drift.

Login shows **field-level** email/password errors and a separate **server**
error for HTTP/connection failures. Submitting or pressing the password keyboard
action validates first; subsequent edits clear stale server errors. Email is
trimmed but **passwords are never trimmed or persisted**. While the request runs,
the fields/button are disabled and a synchronous guard prevents duplicate API
requests. The existing verification-before-navigation and token handling remain
unchanged. Follow the same pattern for future React Native forms.

## Workouts list foundation

The protected `Тренування` tab fetches workouts through the generated
typed API client, scoped by account ID in TanStack Query. Pages load in batches
of 20 with FlatList infinite scrolling; status filters and pull-to-refresh use
separate query keys per account and selected status. Initial, empty, failed-page
and retry states are displayed, and 401 clears the local session. The athlete
creation action remains available alongside the list. The older manual refresh
button is also retained for accessibility and Maestro smoke tests.

### Export completed workouts

Under **Workouts → Completed**, choose **Export CSV** or **Export JSON**
for the signed-in athlete’s entire completed history, including workouts
beyond the visible list. Select a trusted destination. Expo Web downloads
the file. Native builds use the same share sheet and temporary file cleanup
as the measurement journal below.

Schema version 1 records export time and completion times in UTC. JSON
contains a `workouts` array ordered by completion time, newest first. Each
entry follows the single-workout export's `workout` fields. Exact decimals
are strings. Null completion dates sort last. CSV includes a UTF-8 BOM,
one-based workout and exercise positions, and one row per completed set
with kg, seconds and meters in the column names. Missing metrics are blank
and formula-like text gets a leading apostrophe. A workout with no recorded
sets still has a row. Both formats exclude notes, identifiers, targets,
pending and skipped sets.

The app requests fresh full workout pages of 20 outside the query cache,
checks ownership and pagination, and prepares the file in memory. You can
cancel before sharing. Leaving the filter or screen cancels preparation.
The API does not provide a snapshot across pages. Avoid concurrent edits
and refresh the list before retrying an inconsistent export.

## Export one completed workout

Open a completed workout and select **Export results** to preview the English
or Ukrainian summary. Review names and results before copying or sharing.
TXT contains the preview. JSON also includes schema version 1 and structured
results with exact decimal strings and nullable completion time. Neither file
includes IDs, notes or planned targets. Leaving the screen closes the preview.

Native file actions open the system share sheet. Expo web downloads files
directly. Rebuild the native app with `expo-clipboard` before testing copy
on iOS and Android. Verify clipboard, text sharing and file handoff on devices.

## Workout detail and lifecycle

The authenticated workouts list now opens an individual workout route.
A typed, user-scoped TanStack Query loads its details. Users can edit a planned workout title, start a planned workout, explicitly confirm cancellation of a planned or active workout, and complete an active workout when its sets permit completion. In-progress set results support explicit updates; uncertain outcomes require canonical read-only reconciliation. API conflicts remain authoritative. Live native/device testing is still required.

Starting, completing, renaming and cancelling a workout require the current
verified session and workout snapshot. Losing focus, connectivity or the
reviewed snapshot invalidates an open completion or cancellation confirmation.
Start and completion accept only a matching workout and athlete with the
expected status (IN_PROGRESS or COMPLETED). These writes are never queued or replayed. On the
open screen, HTTP 429 pauses the affected action until Retry-After expires
(seconds or HTTP date, default 60 seconds, maximum one day). A conflict, lost
response, server failure or mismatched receipt blocks further writes until a
newer successful detail GET for this athlete and workout. Check workout status
performs only a read. Focus and reconnect can also refresh the detail.

For the athlete's own completed workout, the comparison card counts completed
and skipped sets separately. Each total uses only completed sets with both
values for that metric. The fraction is the included count over all completed
sets. Strength volume uses paired weight and repetitions on strength exercises.
Per-set differences are actual minus planned, including RPE and RIR. A positive
difference only describes direction. Rest has a single field, so it has no
difference. Missing data stays missing. The comparison reads the existing
detail response and makes no requests or writes.

## Vitest contract and React Native component tests

Mobile uses Vitest 5 for both suites. `test:contracts` runs the Node-only
contract tests through `vitest.contracts.config.mts`; `test:unit` runs the
React Native component tests through `vitest.config.mts` and `vitest-native`
(`engine: 'native'`) with React Native Testing Library 14. Running `pnpm test`
executes **both** suites; Turborepo CI invokes this script for Mobile.

```bash
pnpm --filter @ovranto/mobile test:contracts
pnpm --filter @ovranto/mobile test:unit
pnpm --filter @ovranto/mobile test
```

The first component tests render `WorkoutDetailsScreen` through the real
React Native JavaScript renderer (native platform modules are mocked) and
exercise the status button with user events. This is not an emulator/device
or EAS smoke test. Existing Maestro native flows remain operator-driven.
Keep this pilot isolated to Mobile until CI and local Windows development
confirm the beta plugin works reliably with Expo SDK 58 / React Native 0.88.

## Retry profile verification after an offline launch

When refresh-token rotation succeeded but `GET /users/me` failed due to a transient
network/server outage, the sign-in screen offers a manual **Відновити сесію**
action. It reuses only the still-fresh in-memory access token for verification.
It never replays the already-consumed refresh token; expired or invalid sessions
require a normal sign-in. Protected navigation remains locked until a successful
verified profile response.

## Create workout

The protected `/workouts/new` route requires current athlete capability. The
exercise picker lists accessible exercises. Each new blank set starts with ten
reps. Clear the reps field to plan a timed or distance-only set. Enter at
least one of reps, seconds or metres. Optional targets include weight in
kilograms, rest in seconds, RPE and RIR. Decimal inputs accept a comma or
a point. Blank targets are omitted from the request and zeroes are preserved.

Use +1, +2 or +3 to insert independent copies immediately after a set, up to
100 sets per exercise. Arrows reorder exercises or sets within an exercise.
Save the draft explicitly to keep the edited order and values. Copying and
moving are local edits and are unavailable during submission or read-only review.

**Repeat workout** on a completed workout opens the same editor. Only the
source ID travels through navigation. The editor reads a successful detail
snapshot from the signed-in athlete's cache once. On a cold start, reopen the
workout in history first. It copies the title, exercise order and planned
sets (including skipped sets), types, rest and targets. Results, notes,
scheduling and program links stay with the original. Fill any missing targets
before submitting. The server still checks exercise availability. An existing
draft must be handled separately before saving a repeated plan.

The bearer client sends `POST /v1/workouts` under a synchronous submit lock.
Manual retries of the same canonical request reuse its idempotency key. Only
verified success invalidates the workout list. Repeated workouts open their
new detail screen on success. Blank-form creation returns to the previous screen. The app does not automatically retry a write.

Manual creation (including Repeat workout) stays editable offline, with no
queued POST on reconnect. Before dispatch, local draft saving remains available
where supported. After dispatch, the ordinary form cannot become a separate
draft. A lost response, invalid receipt or server failure may mean the workout
already exists. Check the list before changing input or leaving the screen.
An unchanged manual retry on the same screen reuses the current key. A changed
payload or a new form is a new attempt. For HTTP 429 the open form blocks
submission until Retry-After expires (seconds or HTTP date, capped at one day,
60 seconds by default). Expiry never sends a request. Reviewed drafts retain
their separate explicit confirmation and durable retry policy.

Drafts with warm-up, drop or AMRAP sets require schema version 4 to prevent
older readers from converting them to working sets. Working sets with
extended targets retain version 3. Reps and weight alone retain version 1
for review and version 2 for pending or acknowledged submissions. Before
downgrading, resolve any pending draft on a compatible build. Reopening a
pending submission shows the saved values read-only. An explicit, confirmed
retry must use the original key and request body.

## Assigned training programs

The athlete-only **Програми** tab reads active training-program assignment summaries from GET /training-programs/assignments in pages of 20, using the server pagination metadata. The details route reads
GET /training-programs/assignments/{assignmentId}, including program workouts.
For an active assignment the athlete can create a workout through typed
POST /workouts/from-program and then open the created workout.

Manual retries for the same assignment/workout reuse a stable Idempotency-Key
until the server confirms success. On iOS/Android the key is reserved in
device-only SecureStore before any POST, at an address hashed from the API
base URL, verified owner ID, assignment ID and program workout ID. No workout
contents, raw identifiers or credentials are stored in this reservation. An
unresolved opaque reservation is intentionally retained across logout and
restart, isolated by that address, so returning to the same verified account
can recover a lost response. Storage read/write errors or malformed stored
keys stop the write; there is no plaintext fallback or silent key rotation.

The server retains the idempotency key on the workout row (no standalone
TTL); the app does not invent a time-based expiry or automatically replace an
unresolved key. Acknowledgement requires a matching owner, creator, assignment
and program workout. The acknowledged key is removed best effort; if cleanup
fails, a later explicit retry can return the same workout. This is not a
server-wide exactly-once guarantee after storage loss, backend data deletion,
or process termination after acknowledged cleanup. Expo Web retains keys in
memory only, including across screen remounts but not page reloads.

A synchronous button lock plus a process-wide per-intent lock blocks duplicate
taps. TanStack mutations never retry automatically; only another explicit press
can retry. The verified-account cache epoch and session-scoped API guard late
responses across backgrounding, sign-out and account changes. A successful
creation invalidates all cached workout-list filters for the current account.
The native SecureStore interruption, backup/reinstall, account-switch and
lost-response behavior still needs physical-device acceptance under #347.

The infinite-query list supports loading further pages and retrying failed page reads. The tab and details are gated by current athlete capability, including eligible dual-capability accounts. Real-device navigation and
network-failure behavior still need physical-device testing.

## Exercise library (search and pagination)

An authenticated user can open the **Каталог вправ** from the home screen.
The protected `/exercises` route uses typed `GET /v1/exercises` with 20-item
pagination, 300 ms debounced name search and independent muscle-group and
equipment slug filters. TanStack infinite-query keys include the signed-in
account and active filters, so old search results do not appear under another
user's session. A `404` from the versioned list route falls back to
`GET /exercises` while the query is active. Duplicate results across pages are hidden by exercise ID.

`GET /v1/exercises/muscle-groups` and `GET /v1/exercises/equipment` populate filter
choices, with per-resource error/retry states. If a versioned route returns
`404`, its active query tries the corresponding unversioned route. A 401 response on any catalog
request clears the session; other transient read errors can be retried. Failed
next-page loads require manual retry to avoid repeated requests from FlatList
scroll events. Pull-to-refresh is supported. No editing or creation is exposed
by this first read-only library screen.

## Body measurement journal

Open **Body measurements** from Profile with an active athlete grant.
The protected `/profile/measurements` route reads the signed-in owner's
history in pages of ten. Choose weight, body fat, chest, waist, hips, arm
or thigh and a 7, 30 or 90 day range. The graph uses the last reading
per UTC day. Expand daily values to see exact dates and numbers. Changes
use the API's rolling baseline and percentage points for body fat. A
missing comparison is shown as a dash. The latest reading can be older
than the selected range.

Enter local time as `YYYY-MM-DD HH:MM` and at least one metric. Both
decimal separators are accepted. An edit sends only changed fields.
Clear an existing field to remove it. Deletion requires confirmation.
Profile weight and journal weight are independent.

The journal uses the existing versioned body measurement routes. Reads
are scoped to the account and writes require an online, current session.
The app does not persist drafts or queue writes. After an uncertain write,
review the refreshed history before entering another change. A stale
response cannot end a newer session. HTTP 403 hides the journal without
signing out.

Home shows the 30-day weight trend and three most recent entries for
athletes. The summary cache excludes notes. Open the journal for all metrics.

Choose CSV or JSON in a nonempty journal to export the full history,
including private notes and UTC timestamps. Select a trusted destination.
CSV uses a UTF-8 BOM and prefixes formula-like text with an apostrophe.
JSON preserves the original notes and null values. The app reads pages of
100 into memory and lets you cancel during preparation. Retry if the count
changes or a page is inconsistent. Avoid editing during export because
the API cannot guarantee a single snapshot across pages.

Expo Web downloads the file. Android and iOS open the system share sheet
and require a native build with `expo-sharing`. Temporary cache files are
removed on a best-effort basis. Android allows a minute for the receiving
app to open the file. A later export retries cleanup of older files.

## Editing the athlete or trainer profile

The authenticated `/profile/edit` route offers display name, first and last
name, height and weight. React Hook Form and Zod validate measurements against
the PATCH /users/me API contract (50–300 cm; 1–600 kg with up to two decimal
places). Comma decimal input is converted before the request. Empty optional
fields are sent as null to clear them.

The editor hydrates the last verified GET /users/me response without
overwriting unsaved typing during refetch. The form blocks duplicate taps,
remains open on any PATCH failure, and navigates back only after server success.
The successful response immediately updates the account-scoped TanStack cache
and the profile query is invalidated for eventual refresh. Email, role and
security settings are intentionally not editable here.

## Workout progress dashboard (athlete only)

The protected `/progress` route reads the generated typed
`GET /v1/workout-analytics/summary` endpoint and displays completed training
statistics for 7, 30 or 90 days. Each period has a separate account-scoped
TanStack Query cache. The API is athlete-only, so non-athlete users cannot
open this route or launch analytics requests. HTTP 401 clears the verified
session; HTTP 403 reports insufficient permissions without logging out.

The dashboard shows workout count, active days, completed sets, total strength
volume and a lightweight daily volume chart. Zero-volume days have zero-height
bars and an all-zero range displays an explicit empty-volume message. Offline
or server errors offer a manual retry; no other chart library is required.
The exercise picker opens `/progress/exercises/[id]` for read-only per-exercise statistics and chart/personal-best highlights over the selected period. The summary, exercise history and previous-set hints try the
unversioned URI only when an active v1 request returns `404`. Device smoke verification remains a separate requirement.

Workout list, calendar and local reminder snapshot reads prefer `GET /v1/workouts`.
Only an active/current `404` allows a retry via the original URI with identical
query parameters. Calendar and reminder scope checks remain in place before and
after the fallback. Workout details prefer `GET /v1/workouts/{id}` and use the
same session-scoped client and canonical read proof for either URI. All
mutations retain their existing URIs.

## Native network awareness and safe offline behavior

- Expo SDK 58 `expo-network@~58.0.5` reports device connectivity and
  integrates with the TanStack Query `onlineManager` on iOS and Android.
  Expo Web keeps its browser-native connectivity integration.
- A small offline banner warns when connectivity is unavailable.
  Reads pause through TanStack Query while offline and may resume on reconnect.
- **Mutations fail fast** offline (`networkMode: 'always'` plus an online guard).
  They are not automatically replayed after reconnect, avoiding duplicate
  set logging and workout creation.
- `expo-haptics@~58.0.8` gives native success feedback after saving a set;
  haptic errors never fail the mutation or affect Web.
- Private TanStack Query caches remain in memory only; neither tokens nor
  unverified workout writes are persisted in browser/AsyncStorage.
- This is a connectivity **foundation**, not a durable offline write queue.
  Durable drafts require conflict/version handling and explicit confirmation
  before replaying recorded workout changes.

These native modules may require updating development builds; JavaScript CI
does not verify the Android native APK or physical iOS vibration behavior.
