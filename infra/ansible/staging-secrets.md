# INF09a.4 — private staging inputs and environment isolation

This is an offline synthetic environment contract for the local staging
rehearsal, not a live secret store, provisioning tool or deployment approval.
It reuses the existing [staging environment example](../proxy/staging.env.example),
Node's dotenv parser and Docker Compose. No additional secret-management
dependency is introduced at this stage.

## Private input boundary

The read-only validator expects an absolute canonical caller-owned private
directory (0700) with a caller-owned regular file named `.env.staging`
(0600, one hard link, bounded size). Directory symlinks and final-file
symlinks are rejected. The file is opened without following the final
symlink; its type, owner, permissions, link count and size are checked on
the open descriptor. This is not a race-proof privileged loader: a
trusted, non-mutating directory tree and separate host review are required.
The CLI outputs only fixed success/failure messages, never values or
parser exceptions.

Only literal ASCII assignments, blank lines and comment lines are allowed.
Duplicate or unknown names, quotes, interpolation and shell syntax are
rejected. The canonical example fixes the five loopback ports, staging
origins/issuer, trusted proxy setting and test recipient; none can be
overridden. The five private inputs are mandatory. Four independent
32-byte hex secrets supply PostgreSQL, Redis, JWT and SMTP authentication.
The fixture uses the explicit internal PostgreSQL database/user
`ovranto_staging`, internal Redis and a synthetic SMTPS Mailpit endpoint
with the test-only sender and recipient `fixture@example.test`. No live
SMTP or production endpoint is permitted. Format checks do not prove
randomness or that a value is unused elsewhere.

Do not use actual staging or production credentials with this fixture.
The random test files are created outside the repository, never committed,
logged or uploaded, and removed on completion. The filename is ignored by
Git and excluded from Docker build contexts, but ignore patterns are not a
security boundary.

## Verification

```sh
pnpm exec vitest run --config vitest.config.mts scripts/staging-env-preflight.test.mjs
node scripts/staging-env-fixture.mjs
```

The first command checks malformed and duplicate dotenv, production URLs,
weak or reused synthetic secrets, unexpected settings, private modes,
links and redacted failures. The second generates its own test values,
renders the actual existing production-base/full-stack Compose model with
a minimal subprocess environment and random project name, and checks exact
API values, migration-only database access, absence of private inputs in
the four web services, five loopback bindings and project-local avatar
volume. Rendered JSON is captured in memory and never printed.
The workflow supplies deliberately conflicting synthetic ambient values to
check that inherited application and Compose settings do not override the
fixture. It only calls Compose config; no daemon, registry, network
connection or application startup is needed.

## Later host activation

Proposed operational baseline is separate private input directories and
independent secret material per environment, outside source checkouts.
A root-owned production/staging deployment loader, access/recovery policy,
encrypted backup of keys, rotation/revocation, secure delivery and
independent identity review require a later approved design. Consider
Ansible Vault or a dedicated secret store before live activation; neither
is configured here. Never source a dotenv file in a privileged shell or
print real Compose config/inspect output into CI. Docker administrator
access is privileged and may expose container environment variables.

INF09b still needs an actual staging-only Compose configuration with
authenticated stateful services, explicit notification-email/retention
off policy, verified SMTPS trust, digest-only images and scoped secrets.
MFA encryption keyrings, super-admin grants, metrics tokens, backup and
registry credentials need their own contracts and rotation/access review;
they are not accepted by this fixture. Actual service connectivity,
production-secret non-reuse and isolation of external storage and backups
are not established by this test. No real credentials, server order,
provider change or deployment is authorized. Production and Beta remain
NO_GO.

## VPS02 — persistent private input and storage readiness

The dedicated VPS reuses the HST03 six-file private input contract and
existing persistent home model under #351. Keep the reviewed code at
/opt/ovranto/staging-home and private inputs at
/etc/ovranto/staging-home/inputs, with root-owned ancestors and 0700 private
directories. The read-only VPS check validates ownership, canonical paths,
permissions, independent candidate credentials, Redis ACL and SMTPS trust
through the existing validators. It prints only a fixed outcome.

    node scripts/staging-vps-storage.mjs check-inputs

Run this only from the reviewed, root-controlled installed tree, never from a
user-writable checkout. It does not create or rotate inputs. No secret values
belong in Git, CI output or chat. The existing input format remains synthetic
staging only; actual input provisioning is a separate operator action.
Mailpit remains restricted to the synthetic recipient; its HTTP API is not
published. Review certificate renewal before the 14-day acceptance margin.

The integrated model retains three project-local named volumes:

| Volume        | Service  | Container target         |
| ------------- | -------- | ------------------------ |
| staging-db    | postgres | /var/lib/postgresql/data |
| staging-redis | redis    | /data                    |
| avatars       | api      | /app/uploads/avatars     |

Validate exact writable mounts and refuse external, renamed, shared or
redirected volumes. Mailpit remains disposable. Do not precreate the
persistent volumes: the signed first-install gate requires an empty host.
The installer will create them after independent recovery and release
verification and owner approval. Never use down --volumes for routine
operations. A separate encrypted off-host recovery and rotation policy,
including the bootstrap superuser and SMTP key, remains required. This is
not a backup, live credential provisioning, deployment or Beta approval.
