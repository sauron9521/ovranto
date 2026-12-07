# @ovranto/i18n

Shared message catalogs for OVRANTO. Current locales: `uk` (default) and `en`.

- Keep translation strings under `src/messages/{locale}.json` with matching nested keys.
- Next.js apps consume `getMessages(locale)` via `next-intl`.
- Expo consumes `getFlatMessages(locale)` via `react-intl`.
- `resolveRequestLocale(explicitLocale, acceptLanguage)` is the shared server-side locale
  negotiator: a supported explicit cookie/preference wins, otherwise use the highest
  supported `Accept-Language` quality weight, then fall back to `uk`. Web and Admin
  keep their application import paths as compatibility re-exports.
- API error codes remain language-neutral; translate them in clients, never parse localized server text.
- For user-generated exercise names and database content, use dedicated translation tables instead of UI catalogs.

Translation keys are exported as TypeScript `TranslationKey` dotted leaf IDs; use the type in
consumers that accept shared catalog keys to catch misspellings at compile time.
`pnpm --filter @ovranto/i18n check` parses ICU messages and checks that both locales contain
non-empty keys with the same argument names and formatting kinds (plural categories may differ).
The same validation runs automatically under `pnpm --filter @ovranto/i18n test`.
For request-locale changes also run `pnpm --filter @ovranto/athlete test` and
`pnpm --filter @ovranto/admin test`.

This package intentionally introduces no runtime framework dependencies. Application-specific adapters, preferences, and translated routes are separate reviewable PRs.

For Next.js request boundaries, `getMessagesAsync(locale)` from `@ovranto/i18n/async` imports only the selected language. Expo's `getFlatMessages(locale)` is memoized and frozen per locale. Avoid sending unused namespaces to `NextIntlClientProvider` as catalogs grow.

Use `@ovranto/i18n/locales` and `@ovranto/i18n/request-locale` in server request configuration to avoid eagerly loading both dictionaries through the main entrypoint.

## Trainer workspace catalog (CLA07)

The Trainer workspace labels live in the shared `trainer.workspace` namespace
alongside the existing `trainer.notifications` namespace. New screens should
use next-intl translations directly. The temporary app-local object-shaped
`getTrainerCopy` adapter reads the same catalog, not a second dictionary.
Migrate existing consumers in bounded feature slices; preserve exact copy,
locale negotiation, access and mutation behavior. The existing full-catalog
delivery is unchanged; namespace-specific payload optimization is separate.
