# API03 URI versioning inventory

VC01 baseline reviewed at [`f213c5f`](https://github.com/sauron9521/ovranto/commit/f213c5fd50f7d2d0defd681f5636373925bfe52d).
The approved [API03 strategy](../product-strategy/api-design-contract-management-strategy-v1.md#api03--versioning--backward-compatibility)
calls for a versioned product API and version-neutral operational routes.
The [ABI08 baseline](../architecture/adr-010-abi08-final-acceptance.md)
is in main. The inventory below defines the compatibility checks for the
first URI-versioned route proposal.

## VC01 baseline inventory

Counts describe the canonical OpenAPI artifact at the VC01 baseline. Paths are
counted once and operations are counted by HTTP method.

| OpenAPI path families                                                                                   |  Paths | Operations | API03 classification                                          |
| ------------------------------------------------------------------------------------------------------- | -----: | ---------: | ------------------------------------------------------------- |
| `/auth`, `/users`, `/admin`, `/trainer-applications`                                                    |     38 |         44 | Product and account routes, including isolated Admin sessions |
| `/notifications`, `/trainer-athletes`, `/trainer-dashboard`                                             |     13 |         14 | Product routes                                                |
| `/exercises`, `/training-programs`, `/workouts`, `/workout-analytics`, `/body-measurements`, `/avatars` |     42 |         57 | Product routes                                                |
| `/health/live`, `/health/ready`                                                                         |      2 |          2 | Version-neutral operational probes                            |
| **Total**                                                                                               | **95** |    **117** | **115 product operations and two health probes**              |

The Swagger UI at `/api/docs` and JSON at `/api/openapi.json` are
conditional tooling routes outside these counts. OpenAPI
`info.version: 1.0.0` describes the document. Product paths at the VC01 baseline were unversioned.
Route families describe URL structure and can contain several HTTP audiences.

## Consumers and compatibility checks

| Surface                        | Current dependency                                                                                                                            | Evidence needed for rollout                                                                                                                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Athlete, Trainer and Admin Web | Next.js forwards `/backend/:path*` upstream. Browser callers include typed clients and direct request paths.                                  | Exercise both URI forms through Web. Verify session cookies, CSRF enforcement, sign-in/sign-out, and Admin isolation. Include server-side callers that contact the upstream API directly.                         |
| Mobile                         | The client uses `EXPO_PUBLIC_API_URL` and the shared bearer client. Installed builds can keep calling existing paths after an API deployment. | Verify token issuance, refresh and revocation with an unchanged client and with the migrated client. Include an in-flight workout and resumed reconciliation.                                                     |
| OpenAPI and shared API client  | Nest Swagger emits the canonical contract and its operation IDs. Generated types expose both URI forms for product GETs.                      | Prove deterministic generation and stable IDs for existing entries. If both URI forms are represented, require a distinct operation ID for each documented operation and verify generated consumer compatibility. |
| Health, metrics and tooling    | Deployment probes use version-neutral health endpoints. The staging edge restricts metrics. Swagger tooling has its own configured routes.    | Keep existing probe URLs and responses, metrics restrictions and tooling access. Test both direct and proxied routing.                                                                                            |
| Mutations and public links     | Clients carry existing idempotency keys. Email, avatar and other URL producers can embed API-dependent paths.                                 | Inventory URL producers before switching consumers. Where a mutation is served through both forms, confirm consistent authorization and a single logical write for one idempotency key.                           |

## Product GET coverage

The canonical OpenAPI contract contains 44 product GET pairs. The
[contract test](../../scripts/persisted-api-contracts.test.mjs) checks the
response schemas, parameters and authentication metadata of each pair,
with distinct operation IDs. It also checks that both health probes stay
version-neutral. Swagger and metrics do not participate in product GET coverage.

Public avatar delivery supports both `/avatars/:key` and `/v1/avatars/:key`.
Upload and profile responses continue to emit the existing managed URL,
and persisted URLs and storage keys keep their existing values. Athlete Web
accepts both managed URL forms through its same-origin proxy and validates
the key and extension before rendering. External profile URLs still use
the existing profile compatibility policy without being rendered as managed images.

This coverage counts server operations. Some clients still use the existing
URLs. Released-client adoption, staging acceptance, and legacy retirement
remain separate API03 decisions.

## Account preference writes

Locale, workout preferences, workout preference initialization and notification
settings accept both URI forms through their existing handlers. OpenAPI retains
the original operation IDs and adds a distinct `_v1` entry for each write.
Existing clients can use either URI form.

The PostgreSQL tests exercise authentication, validation and account isolation
across both URI forms. They also verify that initialization fills only missing
workout preferences across concurrent devices and that repeating a notification
consent grant through the other URI preserves the original consent timestamp.
This does not introduce a retry policy for preference updates.

## Inbox read-state writes

The user and Admin inboxes accept both URI forms for marking one notification
or all visible notifications read. Each pair shares its existing handler,
authorization and visibility rules. OpenAPI identifies the new operations
with the `_v1` suffix. Athlete Web, Trainer Web, Admin Web and Expo prefer
`/v1` for both writes. The client tries the legacy URI once only when the
API reports that the exact versioned method and URI are missing. Item writes
match the serialized notification ID. Both forms retain the expected-owner
header and Trainer audience header where applicable. Expo also checks its
verified account scope and connectivity before using the legacy URI.

PostgreSQL tests exercise concurrent single-item writes across URI forms and
verify that a repeat bulk write preserves existing read timestamps. Each
bulk write can also mark newly visible notifications. User audience checks,
Admin session and permission checks, and the expected-owner header apply
to both forms.

## Workout creation

Manual and program-derived workout creation accept both URI forms through the
existing handlers. Both forms share the athlete-scoped `Idempotency-Key`
and the existing request fingerprint. Repeating a keyed request through
the other URI returns the same workout, while a different payload or creation
mode with the same key returns `409`. OpenAPI keeps the header optional.
Athlete Web and Expo send creation requests to `/v1` with their existing
retry and reconciliation behavior.

The PostgreSQL tests send concurrent requests to separate API instances and
verify that both forms return the same workout and persist one row for the key.

## Workout lifecycle writes

Editing a planned workout, starting it, updating a set, completing it and
cancelling it support both URI forms. Together with creation and the GET
routes, this gives every workout operation a `/v1` URI. The two forms share
their existing handlers and per-handler rate limits, including the higher
budget for set updates. Athlete Web and Expo send lifecycle writes to `/v1`.

HTTP tests cover owner isolation and state transitions. PostgreSQL tests cover
completion racing with a set change and a set update racing with cancellation
across URI forms. Client read-back reconciliation still checks the canonical
workout state after an ambiguous set update. Set-level conditional writes remain tracked in
[#344](https://github.com/sauron9521/ovranto/issues/344).

## Body measurement writes

Creating, editing and deleting a body measurement support both URI forms.
Together with history, detail and statistics, all six measurement operations
have `/v1` counterparts. Both forms retain owner-scoped cookie and bearer access,
including existing access to a trainer's own measurements. They use the same
validation, write logic and private response policy.

The PostgreSQL tests verify that concurrent edits cannot clear the last metric
and that concurrent deletions remove an owned row once. A successful create
still inserts a new measurement for each request. Clients keep their existing
write URLs and retry behavior.

## Exercise writes

Exercise creation, editing and archiving, and granting or revoking trainer
access support both URI forms. All ten exercise operations have `/v1`
counterparts. Shared catalog writes retain their existing ownership and
capability checks. The athlete grant handlers still require an active
relationship and selected-trainer visibility when granting access.

PostgreSQL tests cover foreign and missing IDs, archived exercises and
trainer visibility across URI forms. Re-granting through the other form
uses the same relationship grant record. Repeating a revoke preserves its
timestamp. Athlete Web uses `/v1` for exercise creation, editing and archiving.

## Training program writes

All 19 training program writes support both URI forms: program creation and
archive, draft creation and edits, nested workout, exercise and set edits,
publication, assignment, cancellation and completion. With the seven reads,
all 26 training program operations have `/v1` counterparts.

Both forms share the existing handlers, owner and participant checks,
rate limits and PostgreSQL constraints. Drafts can be edited and reordered.
Published versions stay immutable. Assignment commands still enforce the
trainer or athlete side and the existing state transitions. The Athlete Web
editor and Trainer Web assignment flow send their writes to `/v1`.

## Trainer–athlete relationship writes

Creating, accepting, declining and cancelling invitations, and terminating
active relationships, support both URI forms. All seven relationship operations
have `/v1` counterparts. Both forms preserve initiator and recipient checks,
live capability checks, response redaction and the existing errors for
duplicate invitations and invalid transitions.

PostgreSQL tests cover mixed-URI transitions and races, including termination
of assignments, revocation of exercise access and creation of private exercise
copies. The existing transaction commits those effects together. Athlete Web
sends invitation and relationship writes to `/v1`.

## Trainer application and review writes

Submitting and editing an application, and approving, rejecting or revoking
it, support both URI forms. All seven trainer onboarding operations have
`/v1` counterparts. Applicant writes remain scoped to the authenticated
account. Moderation writes keep the Admin session, origin and current
permission checks.

The PostgreSQL suites exercise a single pending application across mixed-URI
submissions. They also verify that competing decisions commit one result and
one event, and that matching retries through the other URI preserve the
recorded review or revocation timestamp. Clients keep their existing write
URLs and retry behavior.

## Profile, avatar and account deletion request writes

Both URI forms support profile edits, avatar upload and removal, and
submission of an account deletion request. All operations under `/users/me`
have `/v1` counterparts. Avatar uploads continue to return the current
API-relative `/avatars/{key}` form, which both public read routes can serve.

The request intake routes share the existing password confirmation,
enrolled-account restriction, per-account quota and receipt upsert. Clients
can retrieve the same owner receipt through either URI. The receipt records
intake. Account deletion execution remains a separate workflow.

## Authentication and session writes

All 17 documented authentication operations are available under both URI
forms. The 15 writes cover registration, sign-in, email verification and
resend, password reset, bearer token issuance, rotation and revocation,
ordinary session revocation and sign-out, and Admin sign-in and sign-out
(including revoking all Admin sessions). The API accepts legacy requests and
existing email links continue to open the same pages.

Each pair shares the handler, validation, cookie or bearer policy, origin
checks, and existing rate limit keys. Auth responses set
`Cache-Control: no-store` on both forms, including errors raised before the
controller runs.
Admin session revocation still requires a live Admin-purpose cookie. The
Admin sign-out route also accepts a pending MFA cookie for ending the challenge.

PostgreSQL tests cover concurrent use of a reset token, verification token,
and refresh token across URI forms. Redis tests cover shared account-level
recovery and resend quotas and their behavior when the connection drops.
The canonical contract test checks all 115 documented product operations
for matching `/v1` operations. Health probes stay version-neutral.

## Browser authentication rollout

Athlete, Trainer and Admin Web prefer `/v1/auth` for the authentication
writes they issue through the same-origin proxy. This covers browser sign-in,
sign-out and pending MFA cleanup as well as Athlete registration, email
verification and password recovery.

A client issues one legacy POST only when the versioned request returns 404
with the exact Nest missing-route message for that POST. A resource 404,
validation or authorization error, rate limit, server error or transport
failure ends the attempt. The proxy and session cookie scopes still apply
to both URI forms. Existing links retain their URLs.

## Mobile token rollout

Expo prefers `/v1/auth/token`, `/v1/auth/token/refresh` and
`/v1/auth/token/revoke` for issuance, rotation and revocation. The client
uses the legacy route once after the exact missing-route 404 for that POST.
If logout invalidates a pending rotation before that response arrives, the
client skips the legacy request. If a pending rotation already succeeded,
the session discards and revokes the late successor.

The tests cover both URI forms, missing-route detection, lost refresh
responses and logout during a pending rotation. Native device and staging
verification remain pending.

## Account preference client rollout

Athlete Web and Expo prefer `/v1` for account locale, workout preferences and
notification settings. Expo also uses `/v1` for its one-time workout preferences
initialization. An exact missing-route 404 for the same HTTP method and path can
trigger one legacy request. Transport failures and rejected writes keep the
existing reconciliation behavior. Athlete Web rechecks the cookie owner before
a legacy workout preference or locale write. Scoped Expo clients retain their
session guard, and notification settings keep the expected-owner header.

## Profile client rollout

Athlete Web and Expo prefer `PATCH /v1/users/me` for profile changes.
Athlete Web also uses the versioned avatar upload and delete endpoints.
An exact missing-route 404 may trigger one legacy write. Browser clients
verify the cookie owner before that write. Expo scopes the mutation and its
cache acknowledgement to the same verified account session.

Each upload constructs browser-managed multipart data. Avatar URLs continue
to use the API-relative form returned by the server, and Athlete Web
re-reads the profile after a confirmed mutation.

## Remaining client calls moved to v1

Athlete Web and Expo use `/v1` for workout creation, edits, lifecycle commands,
set updates and, on Expo, creation from an assigned program or a reviewed
offline draft. Workout creation keeps the same idempotency key and body.
A lost or ambiguous set response still triggers read-back reconciliation.

Athlete Web uses `/v1` for exercise writes, invitations and relationship
commands, and the trainer program editor. Trainer Web sends one versioned
assignment POST for each confirmation. The newly migrated mutations send
one versioned request per action. Deploy the API with both URI forms before
releasing these clients. Existing callers' compatibility helpers and issued
links retain their existing behavior.

Athlete Web's calendar and next planned workout use the versioned GET with
a legacy read only on an explicit missing-route response. The fallback
keeps the same query filters, paging and abort signal. Admin Web's current
session, user directory, user detail and inbox already prefer `/v1`.

Client builds on staging, released-client adoption and retiring legacy
routes are tracked separately under [#1000](https://github.com/sauron9521/ovranto/issues/1000).

## First implementation slice

For VC02, review one read-only pilot routed through the same Nest handler
under its existing URI and a proposed `/v1` URI. Verify status,
response body, applicable authorization and throttling on both paths,
and 404 for an unsupported major. Verify the existing health routes
alongside the pilot. Keep generated contract and consumer migration in
reviewed steps before widening the route set. Removing legacy paths
requires the separate API03 deprecation decision and supported-client
evidence tracked under [#1000](https://github.com/sauron9521/ovranto/issues/1000).

## Muscle group pilot

[API #1311](https://github.com/sauron9521/ovranto/pull/1311) serves the legacy
and `/v1/exercises/muscle-groups` routes through one handler. The
[Athlete Web #1312](https://github.com/sauron9521/ovranto/pull/1312) and
[Mobile #1313](https://github.com/sauron9521/ovranto/pull/1313) clients prefer
`/v1` and use the legacy route after a `404` while the query is still active.

The HTTP throttling test uses the real exercise controller and Nest throttler
with an in-memory store. It checks that requests to both routes consume the
same per-client budget and that the equipment route has a separate budget.
Staging and native-device rollout evidence remain pending.
