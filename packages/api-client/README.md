# Shared API client

`@ovranto/api-client` is a small, platform-independent, **fully typed** HTTP client for
the NestJS API. Both Next.js and Expo import the same client and types.

- `openapi-fetch` handles HTTP with a configurable `fetch`, `baseUrl` and
  credentials; this package never reads or stores secrets or session tokens.
- `openapi-typescript` generates request and response types from the **actual**
  NestJS Swagger contract. No hand-written DTO duplication.
- `src/generated/schema.d.ts` is intentionally committed, so consumers can
  typecheck and build immediately after `pnpm install`.
- `apps/api/openapi/openapi.json` is the corresponding committed OpenAPI snapshot.

## Usage

```ts
import { createGymApiClient } from '@ovranto/api-client';

const api = createGymApiClient({
  baseUrl: 'http://localhost:3001',
  credentials: 'include', // Browser-only session cookies, with CORS enabled on API
});

const { data, error } = await api.GET('/health/live');
```

The typed client does not automatically use browser cookies, access tokens,
local storage or any secret. For Expo native devices, configure a reachable
API URL (`localhost` refers to the device itself). Token storage and
refresh-session strategies are deferred to the authentication integration PR.

## Regenerate after an API contract change

From the monorepo root, after generating the Prisma client and configuring
a **non-production** API environment:

```sh
pnpm --filter @ovranto/api db:generate
pnpm api:contract:generate
pnpm api:contract:check
```

The exporter uses `apps/api/src/infra/openapi/export-openapi.ts`; no running
public API server is required. CI regenerates the OpenAPI file and TypeScript
types in its isolated PostgreSQL job and checks for uncommitted differences.

Do not edit generated snapshots manually or include credentials in OpenAPI
descriptions.

## Authentication adapters

`createBrowserSessionClient({ baseUrl, onAuthFailure? })` opts into browser
HttpOnly session cookies via `credentials: 'include'`. The API must allow the
Web origin through credentialed CORS, and the server's CSRF requirements must
still be satisfied. Do **not** reuse the browser singleton for Next.js SSR:
server-side requests do not automatically forward the user's cookies.

`createBearerTokenClient({ baseUrl, getAccessToken, onAuthFailure? })`
fetches a short-lived bearer token from the caller for every request. It
does not read storage, refresh credentials, follow redirects, or send cookies.
Access tokens are never sent to a different origin than `baseUrl`.

`onAuthFailure` receives `'unauthenticated'` for HTTP 401 or `'forbidden'`
for HTTP 403. The original response remains available through `openapi-fetch`.
No automatic retry or logout is performed; UI-level behavior belongs to
the consuming app.

Use `POST /auth/login` and `POST /auth/sign-out` for browser sessions;
the native token flow uses `POST /auth/token` and
`POST /auth/token/refresh`. The OpenAPI contract now types browser login as `{ mfaRequired: boolean }` and
native issue/refresh as `{ accessToken, refreshToken, expiresIn }`.
The token-refresh lifecycle and secure storage will be handled separately.

## Received template runtime contract

The explicit `@ovranto/api-client/received-template` subpath owns the
identical Athlete Web and Mobile response projection for received workout
templates. It uses the existing Zod version and the generated operation
type. This is client-side response validation, not authorization: the API
still decides current receipt access and ownership. The package never
fetches, stores or retries an application intent through this subpath.
Both apps retain their local named re-exports and their own session,
transport and UI logic. Trainer's issued receipt loader also reuses the
parsed-page identity consistency check: one owner per template UUID,
one participant pair per relationship UUID, distinct trainer and athlete,
and at most one unrevoked receipt per template/relationship pair. Identity
collisions are compared case-insensitively within the current page.
Multiple revoked receipts and subsequent regrants remain valid. This
mirrors existing database references and partial uniqueness; it does not
verify cross-page history or imply that an unrevoked receipt grants access.
See
[ADR-006](../../docs/architecture/adr-006-shared-package-boundaries.md).

## Prescription form fields

The explicit `@ovranto/api-client/prescription-fields` subpath shares the
existing Athlete template and Trainer program/template form limits, empty
field defaults, and decimal input conversion. It preserves the original
nullable numeric request payload, comma/dot input handling and note
validation. It is a pure client-side projection; the API still validates
every request and owns persistence and authorization. API response
validation, exercise ownership, editor state and save/recovery flows
remain separate.

## Browser template lifecycle transport

The explicit `@ovranto/api-client/template-lifecycle` subpath owns the
versioned same-origin clone, move, archive and reorder request construction,
stable failure classification and changed-order permutation check shared by
Athlete and Trainer. The caller validates its source snapshot and reconciles
the returned unknown payload; the transport never treats a response as a
confirmed save. No fallback, retry, token storage or native transport is
introduced. The API remains authoritative for access, revisions and writes.
