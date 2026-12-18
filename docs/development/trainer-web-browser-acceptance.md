# Trainer Web browser acceptance

Run the complete Trainer Web real-API browser suite from the repository root.

```sh
pnpm --filter @ovranto/athlete test:e2e:integration --trainer
```

Use the existing real-API integration prerequisites, including a disposable
`*_test` PostgreSQL database, identical `DATABASE_URL` and
`TEST_DATABASE_URL`, generated Prisma client, built API and Playwright
Chromium. See the Web integration workflow for environment setup. Never point
these tests at staging or production data.

The selector runs every `trainer-web-*.spec.ts` separately through the existing
runner. Each spec gets fresh Playwright-managed servers to preserve the
authentication rate-limit boundary. Required journey specs are checked before
execution. Run without CI shard variables. The default integration command
and its CI sharding remain unchanged.

## Acceptance coverage

- Authentication, live trainer approval, origin and cookie protection
- Program library, ownership and draft creation
- Draft content, structural changes, revision conflicts and recovery
- Preview, validation, publication and immutable versions
- Assignment of the exact published version to an active client
- Template library, lifecycle and sharing

Review the per-spec output and CI artifacts for failures. Browser success
provides scoped evidence for #365 and #366. Deployment and owner acceptance
remain separate prerequisites for the legacy route cleanup in #367.
