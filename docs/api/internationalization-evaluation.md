# I18N02 — NestJS internationalization evaluation

Status: conditional candidate; **no dependency adoption or runtime activation**.
Refs #319 (shared-package adoption), #308 (localized catalog), #296/#332
(Admin), #1610 (reference data), #578 (notifications). Reviewed main
`552df6564830f475313567ad2d7f4f4dfddedf0b` on 2026-12-10.
Preserve SP06, API05, ADR-006/007/010 and the existing release gates.

## Evidence and compatibility

Official [NestJS internationalization documentation](https://docs.nestjs.com/application/i18n)
describes a request-local context based on AsyncLocalStorage, resolvers before
and optionally after guards, customizable loaders/formatters, and configurable
response headers. Read-only public npm registry metadata for
[`@nestjs/i18n@1.0.0`](https://www.npmjs.com/package/@nestjs/i18n/v/1.0.0)
was inspected on 2026-12-10. This is the official scoped package, not the
unscoped community package `nestjs-i18n`.

| Surface                 | Registry metadata / current repository                                | Assessment                                      |
| ----------------------- | --------------------------------------------------------------------- | ----------------------------------------------- |
| Nest core/common        | Peer ^12.1.0; API declares ^12.6.3                                    | Compatible range                                |
| Node                    | Minimum 20.19.0; project Node 24                                      | Compatible range                                |
| ESM                     | type module, import and types exports; API NodeNext                   | Candidate; test compiled runtime                |
| RxJS / reflect-metadata | ^7.1.0 / ^0.1.13 or ^0.2.0; API ^7.8.1 / ^0.2.2                       | Compatible ranges                               |
| Validation              | class-validator and Standard Schema optional peers; API uses Zod      | Keep existing validation pipeline               |
| ICU                     | Native syntax differs from shared ICU; pluggable formatter documented | Require ICU parity proof                        |
| Dependency review       | MIT; package repository nestjs/i18n; pinned integrity available       | Review provenance, security and lockfile in PoC |

Compatibility of declared ranges is not an executed integration test. No
package was downloaded or installed for this evaluation. In particular, the
shared package exports TypeScript source; `request-locale.ts` contains an
extensionless relative import. Native Node ESM resolution of the packaged
artifact must be tested explicitly, not inferred from Next/Expo/Vitest.
If the public subpath fails, propose a separately coordinated portable
export/build fix with consumer tests; no deep imports or duplicate parser.

## Existing architecture inventory

- `packages/i18n`: canonical UK/EN UI messages, typed keys, ICU parity,
  public `locales` and `request-locale` exports. Web uses next-intl and
  Mobile uses react-intl. The API does not yet depend on this package.
- `resolveRequestLocale`: supported explicit preference, then weighted
  Accept-Language (bounded to 20 entries, region normalization, stable ties,
  rejects zero/out-of-range weights), then UK. Do not fork this algorithm.
- Accounts already persist nullable `preferredLocale`; current email and
  notification recipient lookup maps EN to EN and other values to UK.
  Do not persist inferred header values or add locale claims to sessions.
- `http-composition.ts`: shared HTTP imports, global ApiExceptionFilter,
  throttling, roles, permissions and existing request-context/no-store
  middleware. Separate WorkerModule has no HTTP composition.
  Database timing already uses its own AsyncLocalStorage store.
- Public exercises expose canonical names today. The existing localized
  catalog mapper accepts UK/EN and returns canonical values for custom
  content and missing translation fields. #1612 supplies seed data, not
  localized response/search behavior.

## Conditional decision

Evaluate the official package as a thin API-boundary adapter. Prefer the
smallest approach that proves equivalent behavior: compare official module
with an app-local native AsyncLocalStorage adapter using the same public
locale resolver. If official integration needs duplicate dictionaries,
overrides auth/exception semantics, or adds unjustified complexity, use
the smaller native adapter instead. Final adoption requires owner approval
after the isolated PoC. No new shared framework or global state store.

Separate three kinds of content:

1. UI catalogs remain canonical in `@ovranto/i18n`; API error codes and
   safe error shape remain stable, translated by clients.
2. Curated exercise/taxonomy translations remain in PostgreSQL, selected by
   an explicit typed locale at the read boundary; fallback is per field
   to canonical data. Never feed user content into a message formatter.
3. Server-owned email/notification templates and versioned legal texts keep
   their own ownership. Only use a formatter for reviewed message keys,
   not dynamic user-authored content or bulk DB catalog loading.

## I18N03 — locale context PoC and acceptance

Create a small isolated test host first, not a root AppModule migration.
Inspect the exact locked artifact and review pnpm supply-chain policy and
optional peers. If approved, install only the API-owned pinned dependency
and any independently justified workspace dependency/formatter. Coordinate
manifest and lockfile claims first. Test Nest bootstrap in the actual Node
24 ESM build and runtime image, using published package exports. Compare
official adapter against native baseline with the same resolver.

Proposed public contract: a typed `Locale` exposed at the HTTP boundary,
with explicit locale arguments passed to feature use cases where required.
Keep framework imports out of domain/repository contracts. No singleton
mutable locale. Do not enable query or arbitrary custom-header overrides.
Use the existing trusted explicit preference when available; in an early
middleware without authenticated identity, use the header/default.
After successful auth, resolve again from the authoritative authenticated
preference when available; determine supported lifecycle hooks in the PoC.
Anonymous/failed auth must not query an arbitrary account or reveal identity.
Avoid extra per-request DB access; if a lookup is needed, review the
query budget and ownership first. Treat explicit client locale negotiation
and saved preference semantics as a reviewed contract, not independent
competing resolver chains.

| Gate                  | Required evidence                                                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G01 Package           | Exact version, peers, provenance, lockfile, no unsolicited dependencies                                                                                                    |
| G02 Runtime           | Typecheck, ESM build, native Node entrypoint and production-image bootstrap                                                                                                |
| G03 Negotiation       | Explicit UK/EN precedence; invalid preference; weighted, regional, malformed, q=0, unsupported and empty header; ties and bounded header                                   |
| G04 Auth lifecycle    | Before/after auth, guest and denied requests; cookie/bearer/admin boundaries unchanged                                                                                     |
| G05 Context isolation | Parallel UK/EN requests synchronized by barriers, awaits/rejections, overlapping ALS timing, no cross-request locale                                                       |
| G06 Worker            | No HTTP context inherited by background handlers; explicit recipient locale and safe default; independent composition                                                      |
| G07 ICU               | Interpolation, UK one/few/many/other and EN one/other, select, missing keys, escaping, bounded cache, identical shared key semantics                                       |
| G08 Contracts         | Unchanged status, code, requestId, error payload, OpenAPI, validation and no-store; no global localized-error filter                                                       |
| G09 Headers/cache     | Default responseHeaders disabled in PoC; no locale headers on nonlocalized routes; when localized, accurate Content-Language and merged Vary for actual negotiation inputs |
| G10 Performance       | Compare no-op baseline vs adapter with repeated controlled requests, latency and query count; no claimed improvement without measurements                                  |

Tests must verify actual behavior, not just type compatibility. Explicit
locale selection and fallback parity are required with or without the
Nest package. Document source of locale after guards, missing preference,
and worker context before proposing activation. Do not change global auth,
exception handling, CORS or cache behavior merely to integrate the library.

For ICU, the documented custom formatter can use IntlMessageFormat, but
the shared UI includes rich-text/formatting concerns. Prove the subset
needed by server-owned plain text and ensure HTML templates escape
arguments in their actual context. Never create a second UI dictionary or
rewrite ICU strings into a different grammar.

## Subsequent independent PRs

| Step   | Scope and gate                                                                                                                 |
| ------ | ------------------------------------------------------------------------------------------------------------------------------ |
| I18N03 | Locale PoC, choose adapter, separate reviewed runtime activation                                                               |
| I18N04 | #308: localized global exercise list/detail and taxonomy; fallback, original custom names, stable IDs                          |
| I18N05 | #308: localized matching, deterministic locale ordering before pagination, consistent count; SQL evidence before index changes |
| I18N06 | Athlete/Trainer/Mobile negotiate supported locale and isolate query/cache keys; invalidation on change, cross-account safety   |
| I18N07 | #296: authorized Admin read/edit per locale, conflict/audit metadata and step-up gates                                         |
| I18N08 | #332: content language separate from UI language, missing/partial status, preview, unsaved changes, access revocation          |
| I18N09 | Catalog completeness/editorial review, isolated real DB and client E2E acceptance                                              |
| I18N10 | #578: server-owned templates and explicit worker recipient locale, independent acceptance                                      |

No history snapshot rewriting, schema changes, new languages, AI
translation, release approval or production rollout. Seed fixture
acceptance is in [catalog localization seed](catalog-localization-seed.md).
