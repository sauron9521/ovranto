# OVRANTO Admin — protected read-only operator workspace

The Next.js Admin app uses port 3003 locally. Browser requests to
`/backend/*` are rewritten by Next.js to the server-configured NestJS API.
Admin uses a dedicated admin-purpose cookie and session verification, independent of ordinary browser login. Host-only cookie isolation requires distinct hostnames; different localhost ports alone are not a cookie isolation boundary.

## Local configuration

1. Set `OVRANTO_API_INTERNAL_URL=http://localhost:3001` in `apps/admin/.env.local`. Legacy `GYM_API_INTERNAL_URL` remains accepted; both values must resolve to the same trusted origin when set.
   This is a server-only value; never use `NEXT_PUBLIC_*` for it.
2. Set `ADMIN_APP_URL=http://localhost:3003` in the **API** environment,
   then restart the Admin and API processes. Production requires HTTPS.
3. Open `http://localhost:3003/sign-in` and sign in with an existing
   administrator account. The client posts to `POST /auth/admin-login` and verifies `GET /v1/auth/admin-session`; the Admin home page verifies the dedicated session **again on the server**. Pending MFA is denied rather than treated as authorized.

## Current routes

| Route                   | Scope                                                   |
| ----------------------- | ------------------------------------------------------- |
| `/sign-in`              | Dedicated Admin authentication                          |
| `/`                     | Protected overview with readiness and dashboard metrics |
| `/users`                | Allowlisted operator account directory                  |
| `/users/[id]`           | Allowlisted read-only account detail                    |
| `/notifications`        | Permission-scoped Admin notifications                   |
| `/trainer-applications` | Allowlisted pending trainer applications                |

Backend moderation APIs and internal account-status primitives do not imply corresponding Admin UI functionality. See [Admin permissions](../../docs/api/admin-permissions.md) for server-side authorization and the manual staging checks below before release.

## OVRANTO read-only workspace shell (#387)

The authenticated home uses the approved OVRANTO Light/Dark semantic tokens and
Manrope with a compact desktop sidebar, accessible mobile navigation and a
manual System/Light/Dark preference stored in the existing `ovranto-theme` cookie.
Ukrainian and English copy is sourced from `@ovranto/i18n`.

Use **Sign out** on any protected workspace page to end the current Admin
browser session and return to `/sign-in`. The existing versioned Admin sign-out
endpoint preserves ordinary product sessions and sessions in other browsers.
If the server reports a missing or expired Admin session, the protected page
offers a link to the dedicated sign-in form. An already open notifications
page also offers the link if a request returns 401.
Permission and service errors retain their own messages.

**Overview** and **Users** link to real routes; the latter is a server-rendered,
read-only account directory restricted to explicitly allowlisted Super Admin
operators. Ordinary ADMIN sessions see no records. Roles, Exercise catalog,
Audit and Settings stay non-interactive placeholders until server-side
permissions and corresponding APIs are implemented. After server-side session verification, Overview
reads `GET /v1/admin/dashboard/metrics` with the dedicated API permission `admin.metrics.read`.
The localized report shows registrations, workouts and distinct workout participants. Refresh
requests a new uncached snapshot. A metrics 401 triggers an independent session recheck.
If the same Admin session remains valid, only the console shell is rendered with an explicit
metrics-session rejection and no counts. Otherwise the console is denied. A 403 shows the
permission message and an unavailable or invalid response offers a retry. Overview also shows
live API readiness. The Users route renders only
PII-minimized account rows for explicitly authorized operators. No synthetic
KPIs, privileged mutations or unrelated account fields are rendered. Unauthorized
requests never fetch readiness or privileged data. A successful build does not
make this Admin console ready for production.

## Admin Users directory UI (#387, follow-up to #592)

The `/users` route verifies the Admin session on the Next.js server **before**
requesting `GET /v1/admin/users` from a fixed, server-only NestJS origin. The API
independently requires `admin.accounts.read` (persisted ADMIN role **and** explicit
`SUPERADMIN_USER_IDS` allowlist); ordinary ADMIN sessions receive 403. No session
cookie, raw API response or upstream address is sent to browser JavaScript.

Email search (2–100 chars), role and account status filters, an inclusive UTC
registration date range and 20-row pagination use standard GET forms and
server-side API queries. Either date bound can be omitted. The API's fixed
newest-first order is shown explicitly. Counts come from backend `meta.total`.
The directory remains read-only.
`force-dynamic`, uncached upstream fetch and no-store response headers protect
against shared HTML caching. The response is checked against an exact PII-minimal
schema before rendering. 401/403/invalid/unavailable all fail closed with
**zero** account rows and disabled controls. The directory links to a separate read-only `/users/[id]` account detail
route. That page uses a second server-only, explicitly allowlisted API read
with a validated UUID, seven-field response whitelist, no-store headers,
localization, and 401/403/404 error states. Both `ACTIVE` and `SUSPENDED` statuses are read from persisted API
state (never inferred in the UI). No account mutation,
role assignment or durable audit history is enabled. Production operational rollout
still needs independent staging/security checks.

## Trainer application queue (#581)

The overview and notifications link to `/trainer-applications`. The server
verifies the Admin session and reads `GET /v1/admin/trainer-applications`.
The API independently requires current operator permissions. The queue shows
the oldest pending applications, up to the API's limit of 50. At that limit,
the displayed count is a lower bound. Viewing the queue and marking a
notification as read leave application decisions untouched.

## Mandatory manual staging checks before deploying an operational console

- Verify host-only, Secure, HttpOnly and SameSite cookie behavior through
  the actual admin hostname and HTTPS reverse proxy.
- Ensure a Web host session does not automatically authorize the Admin host.
- Exercise correct/incorrect credentials, ATHLETE/TRAINER denial, pending MFA,
  expired sessions, logout, and blocked CSRF from untrusted Origins.
- Verify session and credential values are never logged or exposed to HTML.
- Validate cookie scope, secure backend routing and browser E2E with a
  disposable staging account. Do not deploy privileged workflows before then.

**Read-only operator UI only:** the existing Super Admin read permission does not
authorize account mutations, role assignment, moderation CRUD, durable audit
history or a production Admin release.

## DEP05 — Docker pilot

From the repository root:

```bash
docker build -f apps/admin/Dockerfile -t ovranto-admin:pilot .
node apps/admin/scripts/docker-smoke.mjs ovranto-admin:pilot
```

Optional standalone build preserves normal local dev/start. The non-root
container uses the fixed internal API alias `http://api:3000` at build and
runtime; startup rejects conflicting configuration. Separate environments
and distinct HTTPS hostnames remain mandatory. The disposable HTTP fixture
tests admin-purpose cookie and Origin forwarding, pending MFA/session denial,
operator directory access and revocation, private response headers and assets.
It does not validate real MFA completion, API authorization, browser HTTPS
cookie isolation or CSRF enforcement. Existing Admin browser/real API E2E,
#290 and #351 remain required. No security feature activation, production
release, DNS or GHCR promotion. See the
[full-stack plan](../../docs/operations/full-stack-deployment-plan.md).

## Inbox feedback (#331)

The inbox uses shared `AsyncFeedback` for list availability and read-confirmation
errors. Permission-denied views, the persistent unread-count live region, focus
recovery and the existing Refresh action remain owned by the inbox. A failed
read is reconciled through an authorized GET and is never automatically replayed.

The public Website screens reviewed for this slice contain no equivalent
interactive request-state flow, so no Website component migration was needed.
