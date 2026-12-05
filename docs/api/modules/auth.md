# Authentication module

**Source:** [`apps/api/src/core/authentication/`](../../../apps/api/src/core/authentication/)

**Controller directories:** `src/interfaces/{public,shared,admin}/authentication/controllers/`

## Responsibilities

Registration, credential sign-in, session and token lifecycle, email verification and resend, password recovery, account-related throttling and no-store HTTP responses. The implementation integrates `@nestjs/authentication` and application-specific services/stores.

## HTTP surface

| Method | Path                              | Purpose                               |
| ------ | --------------------------------- | ------------------------------------- |
| POST   | `/auth/register`                  | Register and create a sign-in session |
| POST   | `/auth/login`                     | Authenticate with credentials         |
| POST   | `/auth/email/verify`              | Verify email token                    |
| POST   | `/auth/email/verification`        | Request verification resend           |
| POST   | `/auth/password-reset/forgot`     | Request recovery                      |
| POST   | `/auth/password-reset/reset`      | Complete password reset               |
| GET    | `/auth/sessions`                  | List active sessions                  |
| DELETE | `/auth/sessions/:id`              | Revoke a session                      |
| POST   | `/auth/sign-out`                  | Sign out                              |
| POST   | `/auth/sign-out-everywhere`       | Revoke all sessions                   |
| POST   | `/auth/token`                     | Issue token                           |
| POST   | `/auth/token/refresh`             | Refresh token                         |
| POST   | `/auth/token/revoke`              | Revoke token                          |
| POST   | `/auth/admin-login`               | Start an Admin session                |
| GET    | `/auth/admin-session`             | Verify the current Admin session      |
| POST   | `/auth/admin-sign-out`            | End the current Admin session         |
| POST   | `/auth/admin-sessions/revoke-all` | Revoke the caller's Admin sessions    |

Each listed operation also supports a `/v1` prefix through the same handler,
with the same authentication, throttling, and response policy.
See the [URI versioning inventory](../uri-versioning-inventory.md#authentication-and-session-writes).

Exact request/response bodies, authentication requirements and status codes are defined by controllers and generated OpenAPI; do not infer them from this overview.

## Validation and security

Auth HTTP controllers validate bodies through Nest 12's `@Body({ schema })` and strict Zod schemas in `src/core/authentication/dto/auth.schemas.ts`. OpenAPI request bodies are now generated from the same strict Zod schemas as runtime validation; the frontend client is regenerated from that contract. The historical `auth.dto.ts` path retains the `SignInDto` TypeScript alias used by the credentials service test and preserves the frozen API migration inventory. Production bootstrap uses only `StandardSchemaValidationPipe`. All HTTP test hosts and production API now use `StandardSchemaValidationPipe`. The direct `class-validator` and `class-transformer` API dependencies have been removed; NestJS may still declare them as optional peer dependencies and the lockfile may retain transitive resolutions. The request contract and generated OpenAPI remain Zod-based.

Auth services, providers and mailers import the canonical `UsersAuthFacade`
from `#core/accounts/public-api` (SA02b / #919). The same entrypoint exposes
`UserResponse` and `UserWithCredentialsPayload` as type-only contracts.
AccountsModule retains sole provider ownership; the pair-specific AST guard
rejects deep paths and broad UsersService imports, and checks the named
facade's owning module import and export. Credential payloads are internal
contracts, not HTTP responses: the explicit Auth mapper continues to strip
private fields. No repository or select is exported for Auth. The
facade delegates the same persisted credential checks, JWT account
invalidation fence, soft-delete and active-status filtering, mail locale
resolution, password updates and verification. No token, cookie, MFA,
rate-limit or API route behavior is changed by this dependency refactor.

Preserve email normalization behavior, password constraints, throttling, session invalidation and redaction/no-store semantics. Never include tokens, passwords or email addresses in logs.

## Verification

- Unit: `src/core/authentication/test/`
- HTTP e2e: `test/e2e/auth/` (registration/login, token issuance, account recovery and resend throttling); shared security and rate-limit HTTP suites are grouped under `test/e2e/common/`
- Database integration: `test/integration/auth/` (registration, tokens, email verification, password recovery, sessions, throttling and persistence contracts); cross-module principal isolation is grouped under `test/integration/common/`

See [testing guide](../testing.md) and regenerate the frontend API client after changing contract-visible DTOs.
