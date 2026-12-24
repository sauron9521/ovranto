# CLA14 — Feature flag inventory and OpenFeature evaluation

**Baseline:** [main b9089d13](https://github.com/sauron9521/ovranto/commit/b9089d132ec6aee71c85f9800e63ed03c7ad5f20), 2026-12-07, after CLA13 #1510 and Admin #1509.

**Decision:** retain existing operational gates; recommend a separately reviewed, server-side, noncritical OpenFeature pilot. The [owner-approved release strategy, section 6](../product-strategy/release-feature-management-v1.md) selects OpenFeature as the standard and Cloudflare Flagship as a conditional provider. This evaluation advances FF01 in #1001, not FF02–FF06 acceptance, provider purchase or activation. No direct OpenFeature/Flagship package was found in the reviewed manifests/lockfile.

## Current control inventory

Defaults below are source behavior, not observed deployment configuration. This is a scoped inventory of feature-like controls in API configuration and web publication/build code, not every environment variable.

| Control / owner                                                  | Type and source default                                      | Classification / lifecycle                                                     |
| ---------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| ENABLE_OPENAPI / API bootstrap                                   | Boolean false                                                | Operational exposure gate; retain local config                                 |
| HTTP_METRICS_ENABLED / API operations                            | Boolean false                                                | Protected scrape gate, requires token; retain                                  |
| NOTIFICATION_DISPATCH_ENABLED / Notifications                    | Boolean false                                                | Durable processing activation; retain                                          |
| NOTIFICATION_EMAIL_ENABLED / Notifications                       | Boolean false                                                | Requires dispatch and SMTP; retain independent consent and eligibility checks  |
| NOTIFICATION_RETENTION_MODE / Notifications                      | Enum off, preview, apply; off                                | Destructive maintenance authorization; retain                                  |
| ADMIN_MEMBERSHIP_SHADOW_MODE / Authentication                    | Enum off, compare; off                                       | Diagnostic migration gate; retire only after authority-transition acceptance   |
| LANDING_ENABLE_I18N_ROUTES / Website                             | Exact true enables localized publication; otherwise disabled | Route, proxy, dictionary and SEO contract; retain build/deployment consistency |
| LANDING_ALLOW_INDEXING / Website                                 | Exact true plus valid site origin                            | Public indexing safety; retain                                                 |
| OVRANTO___STANDALONE and legacy GYM___STANDALONE / four web apps | Build configuration, conflicting aliases rejected            | Artifact topology, not runtime exposure                                        |

Website Dockerfile explicitly enables locale routes and disables indexing; do not conflate those image settings with defaults. API schema rejects invalid booleans and incompatible email/metrics settings. SUPERADMIN_USER_IDS, verified principal, membership authority, RBAC, account capability derivation, trusted origins, secrets, rate-limit policies and storage settings are not remotely managed product flags. Account capabilities derive from current authoritative DB state. Preserve [Admin transition](../api/admin-capability-transition.md), authorization, consent, version compatibility and active workout/sync safety independently.

## Provider review (2026-12-07)

- [OpenFeature Node SDK](https://openfeature.dev/docs/reference/sdks/server/javascript/) provides provider-independent typed evaluations and an in-memory provider. [NestJS integration](https://openfeature.dev/docs/reference/sdks/server/javascript/nestjs/) documents a module and request context factory. Start with the server SDK and minimal Nest composition; avoid an additional integration package unless lifecycle/DI benefit is demonstrated. Exact pins, Nest 12/Node 24/ESM compatibility, license/security and dependency integrity still require verification.
- [Cloudflare Flagship](https://developers.cloudflare.com/flagship/) is currently labeled Beta. It documents typed variants, targeting and stable percentage buckets. [Server SDK](https://developers.cloudflare.com/flagship/sdk/server-provider/) supports Node HTTP and in-process evaluation from downloaded definitions; Workers binding is not available to our ordinary Nest process. The service's documented local refresh is lazy, default 30 seconds; failed refresh can retain old definitions and report STALE. Default HTTP timeout is 5 seconds with one retry. Neither is an acceptable automatic production policy.
- Prefer a staging comparison of local evaluation over per-request remote evaluation. Use separate environment/app-scoped read credentials for definitions; [token permissions](https://developers.cloudflare.com/flagship/api-tokens/) distinguish read/evaluation from write. Never embed provider credentials in browser/mobile bundles. In-process evaluation does not supply Flagship evaluation analytics. Establish a bounded freshness policy and verify actual refresh/propagation before relying on a kill switch.
- [Provider limits](https://developers.cloudflare.com/flagship/reference/limits/) document 5,000 flags/app (soft limit), 64-character flag keys and 32 KiB context size. Keep OVRANTO's pilot far smaller. [Percentage targeting](https://developers.cloudflare.com/flagship/targeting/percentage-rollouts/) documents consistent bucketing; verify across replicas, sessions and missing targeting keys. Official pages reviewed do not establish account eligibility, final pricing/SLA or production suitability. No account access, token creation, paid plan or provider configuration was attempted.

An in-memory provider is appropriate for deterministic offline contract tests, not a distributed control plane. If Flagship fails the price, availability, privacy or recovery review, return to owner before selecting an alternative; do not build a second production flag engine.

## Proposed registry and evaluation contract (not implementation)

For FF02 propose exactly one Boolean release flag, `release-preview-panel`, for a synthetic staging-only optional read-only UI panel, disabled by default. This name is illustrative and not a registered production key. No live feature is gated by this PR.

- Registry entry: stable typed key, owner (release management), purpose, allowed environments/audience, default false, fallback false, review/expiry date set at pilot approval, cleanup issue #1001. Keep local operational gates in their owning schemas.
- Evaluate server-side after authentication with invocation-scoped context. Use server-derived role/approved cohort, opaque stable subject if needed, bounded app/platform/version treated as untrusted presentation metadata; no token, raw email, IP, health/workout data or arbitrary client context. No global per-user SDK context; prevent leakage across concurrent requests. Avoid provider logs/hooks that emit context. Do not silently substitute a random targeting key when missing.
- Effective capability for presentation is authorization AND eligibility AND release flag. An enabled flag cannot grant access; mutations independently authorize in their owning domain. Do not expose raw rules or provider config to clients. No forced blocking of in-progress workouts or unsynced drafts on flag changes.
- For this optional pilot: false on missing/wrong-type/uninitialized/error/expired configuration. Propose testing a maximum 60-second age from last verified definition refresh; if freshness cannot be established using supported provider behavior, fail closed rather than claim freshness from a successful evaluation. Keep 60 seconds as an experiment target, not an SLO. No last-known-good true for permission decisions. Verify disable propagation including idle replica, network outage and stale provider.
- Distinct Dev/Staging/Prod configuration; no cross-environment fallback. No write credentials in evaluator. Admin mutation belongs to FF04 with scoped RBAC, step-up MFA, concurrency checks, actor/reason/audit, partial-failure reconciliation and owner GO. No remote switches for security, billing, consent or protected infrastructure gates.

## FF01 follow-up — isolated SDK evidence, 2026-12-24

This supplements the historical inventory above. No OVRANTO dependency,
runtime configuration, flag, or deployment was changed.

| Package                   | Version | License       | Compatibility evidence                                                          |
| ------------------------- | ------- | ------------- | ------------------------------------------------------------------------------- |
| `@openfeature/server-sdk` | 1.23.0  | Apache-2.0    | Node >=20; peer `@openfeature/core` ^1.12.0                                     |
| `@openfeature/core`       | 1.12.0  | Apache-2.0    | Resolved peer for the server SDK                                                |
| `@cloudflare/flagship`    | 0.7.1   | Apache-2.0    | Optional server SDK peer ^1.20.2; web SDK not needed for this server-only probe |
| `lru-cache`               | 11.6.6  | BlueOak-1.0.0 | Transitive dependency; Node 20 or >=22                                          |

An isolated npm install with lifecycle scripts disabled and Node 24.24.0
resolved the versions above. `npm audit --json` reported zero findings in
that temporary tree at the time of the check. This is a point-in-time
registry result and does not replace the repository's frozen pnpm audit.

The Node probe imported the Cloudflare server entrypoint and exercised the
OpenFeature typed in-memory provider. Concurrent synthetic contexts returned
separate values; missing and wrong-type flags returned the false default.
It did not instantiate a live Cloudflare provider, exercise Nest DI, verify
remote refresh or outage behavior, or measure two replicas. No credentials,
account, pricing agreement or provider activation were used.

Reproduce in a disposable directory with the following pinned install, then
save the probe as `probe.mjs` in that directory and run `node probe.mjs`.

```sh
mkdir -p /tmp/ovranto-ff01
npm install --prefix /tmp/ovranto-ff01 --ignore-scripts --no-fund --no-audit \
  @openfeature/server-sdk@1.23.0 @openfeature/core@1.12.0 @cloudflare/flagship@0.7.1
cd /tmp/ovranto-ff01
npm audit --json
```

```js
import assert from 'node:assert/strict';
import { OpenFeature, TypedInMemoryProvider } from '@openfeature/server-sdk';
import { FlagshipServerProvider } from '@cloudflare/flagship/server';

assert.equal(typeof FlagshipServerProvider, 'function');
OpenFeature.setLogger({ debug() {}, info() {}, warn() {}, error() {} });
await OpenFeature.setProviderAndWait(
  new TypedInMemoryProvider({
    'release-preview-panel': {
      variants: { on: true, off: false },
      defaultVariant: 'off',
      disabled: false,
      contextEvaluator: (ctx) => (ctx?.targetingKey === 'synthetic-a' ? 'on' : 'off'),
    },
    'wrong-type': { variants: { value: 'text' }, defaultVariant: 'value', disabled: false },
  }),
);
const client = OpenFeature.getClient();
const values = await Promise.all([
  client.getBooleanValue('release-preview-panel', false, { targetingKey: 'synthetic-a' }),
  client.getBooleanValue('release-preview-panel', false, { targetingKey: 'synthetic-b' }),
  client.getBooleanValue('release-preview-panel', false),
  client.getBooleanValue('missing', false),
  client.getBooleanValue('wrong-type', false),
]);
assert.deepEqual(values, [true, false, false, false, false]);
await OpenFeature.close();
console.log('FF01 local SDK probe passed');
```

### Remaining decision

The [OpenFeature Node SDK](https://openfeature.dev/docs/reference/sdks/server/javascript/)
and [Flagship server SDK](https://developers.cloudflare.com/flagship/sdk/server-provider/)
document the server interfaces. Cloudflare still labels Flagship Beta in
its [overview](https://developers.cloudflare.com/flagship/). The documented
HTTP and local-evaluation modes require a separately authorized staging
account to verify actual availability, cost, freshness, propagation and
failure behavior. Keep existing operational gates unchanged. FF02 and any
provider purchase or live activation remain subject to owner review.

## FF02 local pilot — 2026-12-24

The API now contains an isolated, provider-neutral `ReleaseFlags` evaluator
for the staging-only `release-preview-panel` presentation flag. It is not
registered in the live application or exposed by a route. The pilot expires
at 2027-02-01T00:00:00Z unless reviewed. Authorization, consent and operational
gates remain independent.

The caller supplies a server-derived opaque targeting key and audience.
Production, invalid context, expiry, provider errors, stale results and a
250 ms evaluation timeout all return false. The timeout bounds the caller's
wait and does not cancel the underlying provider request.

The tests use OpenFeature's in-memory provider to cover audience modes,
concurrent context isolation, two independent Node processes with stable
synthetic percentage cohorts, and failure defaults. The fixture's hashing
is test-only. It does not establish Cloudflare cohort or propagation behavior.
No remote provider, credentials, UI or live feature is enabled.

Live staging availability, cost, privacy, provider freshness and outage
behavior remain unverified. Before any runtime registration, review the
expiry and timeout and obtain the owner decision for the provider.

## FF03 internal capability projection — 2026-12-24

`ReleaseCapabilities` returns only the `releasePreviewPanel` presentation hint.
The caller must supply an authenticated account ID. A server-owned authorizer
resolves current eligibility and the minimal targeting context for that account
on every call. Denial, invalid identity, and authorization or evaluation
failures return false. The flag cannot grant API permissions.

This is an internal contract. No HTTP route, account capability response,
client metadata, provider registration, or authorization policy is changed.
A future adapter must bind the authorizer to the existing authenticated
principal and reviewed domain policy. Do not accept roles, audience or
targeting keys from a client as authority. Review the privacy of any opaque
targeting identifier before sending it to a live provider. Active workouts,
unsynced drafts and all mutations remain governed by their existing policies.

## Acceptance and handoff

The FF01 follow-up and FF02 pilot above record isolated SDK checks.
Live provider availability, pricing, privacy and operational behavior still
need an authorized staging evaluation and owner decision. FF02 may proceed
only as a separate approved implementation with a local provider fixture
first, then a separately authorized staging account/app. Prove typed defaults, malformed/unknown flags, invalid configuration, cold start, outage/recovery, stable cohort membership, two independent replicas, concurrent context isolation, expired snapshots and bounded propagation. Measure evaluation p95/p99, API latency/errors, refresh failures, CPU/RSS, requests and costs; no unbounded labels or personal data. Verify no authorization bypass or silent feature enablement. Define rollback to local safe default without a database migration.

Local baseline checks: frozen offline install, generated Prisma Client, 68 API tests (environment validation, account capabilities, Admin membership shadow) and 85 Website contract/component tests passed. Initial API run preceded Prisma generation; rerun after generation passed. These are existing regression suites, not OpenFeature runtime tests. No dependency installation for the provider, no live account/staging evaluation, no browser E2E or production rollout.

#1001 remains open. Preserve existing #1000/#1002/#923/#352 responsibilities. No issue closure, new epic, authorization change or Beta approval. Recommend a bounded FF02 pilot only after completing the FF01 evidence and owner provider decision.
