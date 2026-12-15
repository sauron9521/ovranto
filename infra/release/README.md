# INF08 — Immutable pilot preflight

Reuse the [full-stack release chain](../../docs/operations/release-ghcr.md)
rather than creating another release or promotion workflow.

## Local evidence

From the repository root with Docker and Node 24:

```sh
bash infra/release/verify-archive.sh
```

Six synthetic images derive from the existing pinned Node base. A random
fixture SHA and a synthetic repository identity distinguish them from
real releases. The temporary build context contains only the base image
and USER declaration; no application files, secrets or credentials.
No application build, registry push or signing occurs. The base OS check
uses short-lived isolated containers. Docker may pull the pinned bases if
absent.

The rehearsal creates the actual manifest using the existing release CLI,
saves and hashes all six images, and checks their exact config IDs,
component/source/profile labels, nonroot user and platform. It flips a
byte without changing archive length and requires verification failure.
It restores the original byte, removes only its own six random tags,
reloads the archive, and verifies each image. Finally it substitutes a
different fixture component under the admin tag and requires rejection,
then reloads the original archive and verifies all identities again.
The temporary archive and fixture tags are cleaned up on exit; Docker
may retain shared image layers/build cache.

The local test passed in 11.82 seconds with the pinned base already
available. Full-scope tooling CI runs the rehearsal. This is not a real
application build or cryptographic signing result.

## Manual pilot sequence (not automatically dispatched)

1. After this change is merged, select the exact reviewed main commit
   and confirm its latest push CI completed successfully. In GitHub
   Actions open **Full-stack pilot release candidate**, select main and
   enter the full 40-character reviewed SHA into `source_sha`.
   The workflow checks that the supplied SHA, actual GitHub SHA and
   checked-out commit match before any build. If main advances, stop
   and review the newer commit/CI rather than substituting a SHA blindly.
2. Verify the successful package and independent verify jobs. Record
   source SHA, candidate run ID and archive/manifest attestation evidence.
   The artifact expires after seven days.
3. Only with explicit publication authorization, dispatch
   **Publish verified full-stack pilot to GHCR** with the same source
   SHA, candidate run ID and the existing publish confirmation.
   Check six SPDX inventories, six critical vulnerability scans, all
   twelve OCI attestations and the complete signed receipt.
4. Run **Manual signed full-stack staging rehearsal** with the exact
   builder/publisher identities and its explicit confirmation. This is
   a disposable test and does not authorize a VPS deployment.

Before real staging, require recorded evidence of all three successful
runs, verified artifact identities, immutable digests and the approved
environment and recovery gates. If any step fails or an artifact expires,
do not bypass the gate or reuse a partial publication. No automatic
publish, cloud provisioning, DNS or deployment is authorized here.

Production and Beta remain NO_GO.

## Debian base identity correction

The first pilot publication (run 46135389732) stopped at the runtime Grype
critical threshold. Its preserved report identified Alpine zlib 1.3.2-r1
(CVE-2026-4738). The old digest labelled as trixie-slim actually selected
Alpine 3.24.4. A readable tag does not override a digest. The new pinned
reference resolves to Debian 13 (trixie), glibc and Node 24.22.3. The
base, built images and independently loaded images must pass the actual
OS/ABI check. The archive fixture also positively identifies the previous
Alpine image and rejects it as an application base. The intentional Alpine
monitoring-shadow fixture remains unchanged.

The earlier candidate is ineligible under the new base-image contract.
After merge and successful exact-main CI, build a new candidate and obtain
a new run ID; do not retry the old publisher with the old candidate.
All six security scans and attestations still must pass before publication.
Changing the base is not proof that the new images are vulnerability-free.

## PKG01 — package inventory (read only)

Under #323 and NM10, run **Package inventory (read only)** manually from
`main`. It enumerates the 16 reviewed OVRANTO container packages (canonical
and historical API-only/full-stack names), excluding the separate
`gym-api-nestjs` repository. It uses the built-in Actions token with read
permissions, not a new PAT. The user package API may deny access to nonpublic
or unshared packages; missing access is reported as unavailable, not empty.

The report records package version IDs, digests, tags and timestamps. It
independently verifies the exact signed commissioning rollback evidence
(run 49089908465) and marks the twelve source/rollback image references.
Missing/expired evidence or an incomplete inventory fails the run while
retaining the available report. This is a dated snapshot, not an exhaustive
protected-release register. Untagged manifests and signature/referrer-like
tags remain on hold; metadata cannot establish their OCI dependency graph.
Age and legacy labels mean review only, never eligibility for deletion.

Before a later cleanup proposal, verify live consumers, all retained release
receipts, OCI index/child/referrer reachability and independent evidence
preservation. There is no DELETE request, apply flag, schedule or package
write permission. No change to the signed installer, staging or Beta gates.

## PKG02a — conservative release protection registry

The reviewed PKG01 report from run 49093659925 (artifact 16667279470)
contains 252 versions. The downloaded ZIP matched the GitHub artifact
SHA-256. Its 36 release-tagged roots form five full-stack and three
API-only release groups. Record every exact root in
[package-protection.json](package-protection.json), including both
historical namespaces and the cross-era rollback pair. The registry
is a conservative hold list from observed metadata, not a new
signature verification or live consumer inventory.

The existing inventory workflow compares the exact registered digests
and release tags with current metadata, detects missing roots, moved
tags and newly observed release tags, and preserves the union of
registered roots and independently verified commissioning refs.
A mismatch blocks successful inventory acceptance. The 12 signed
commissioning refs retain their distinct verification classification.
A later release requires review and a registry update; age alone
does not authorize dropping a root.

PKG02b must independently retrieve and verify OCI manifests, index
children, subject/referrer edges and signature/SBOM reachability.
All remaining versions remain unresolved. No deletion, new workflow
permissions, deployment or live host changes are authorized.

## PKG02b — enumerated OCI manifest graph

The same manual inventory workflow now reads the enumerated manifests
by immutable digest with a pull-scoped registry token. Each raw response
must match its SHA-256 and supported manifest media type. Reads are
bounded, same-host and redirect-free. The graph records index children,
OCI subjects, Docker reference annotations and digest-tag associations.
It conservatively holds connected components containing registered
release roots, including incoming subject links and shared indices.

The additional `package-manifest-graph.json` report distinguishes
connected versions, unexplained versions, unread manifests and missing
edge targets. Missing or unread targets fail the graph check; an
unexplained version is not a deletion candidate. This is not an OCI
referrers API enumeration or verification of layer/config blobs,
attestation signatures or live consumers. Those independent gates
remain open. Package permissions remain read-only and no image is
deleted or retagged.

## PKG03 — release retention review

The read-only workflow computes connected version groups per registered
release. Retain at least the newest five full-stack releases across both
namespaces, including ties at the boundary, and observe a minimum age of
30 days for future retirement proposals. The signed commissioning pair
remains protected regardless of age or ordering. Every registered root
and its graph closure remains on HOLD.

Legacy namespaces and API-only releases are flagged for retirement review,
not deletion. Retiring them requires separate owner approval, verification
of live consumers, release workflow retirement where applicable, independent
evidence retention and complete OCI/referrer and blob checks. Shared
dependencies must be considered across all retained groups. The report
`package-retention-review.json` never authorizes deletion and cannot
override the protection registry. No changes to release publication or
staging gates.

## PKG04a — blocked retirement dry-run

Generate `package-retirement-dry-run.json` from the three same-run
reports. Recompute the retention decision rather than accepting an
edited report, record the exact input hashes, and list package names,
version IDs, immutable digests, tags and other release dependencies
for each retirement-review group. Deduplicate the summary across
shared graph closures. All rows are HOLD, including review groups.

The accepted PKG03 run 49112317492 reported eight groups, 252 held
versions and five retirement-review groups. These review flags do
not override the five-release window, minimum age, signed commissioning
pair, or historical NM10 holds. Legacy cross-era and API-only publication
retirement require separate review. No report is an executable deletion
list. Owner approval, independent evidence readback, live consumers,
OCI referrers/blobs and registry changes remain explicit blockers.
No deletion endpoint, apply flag, credential expansion or schedule.

## SEC01 — final image package-manager removal

The signed full-stack publisher run
[49409474289](https://github.com/sauron9521/ovranto/actions/runs/49409474289)
and AUTHZ candidate publisher
[49415794180](https://github.com/sauron9521/ovranto/actions/runs/49415794180)
for source `b82c819a83f1ebbe7cd1095bd2e0920841624ea6` show 28 High
findings in the inherited global npm tree (tar 7.5.22: 22; undici
6.28.0: 4; brace-expansion 5.0.9: 2). SPDX source paths and inspection
of the exact signed candidate filesystem locate those package manifests
under `/usr/local/lib/node_modules/npm/node_modules/`, not the deployed
API dependency tree. This does not determine Node's embedded undici
vulnerability status or prove exploitability.

All five application Dockerfiles (six final targets including API
migrate) now run the same explicitly allowlisted, read-only build-context
helper to strip npm/npx, Corepack, pnpm/pnpx and Yarn/yarnpkg paths from
the final official Node Debian base filesystem. Builders retain their
existing package tooling and frozen install. Application dependency
trees, Node binary/alias, Node entrypoint, Prisma CLI, CMD, health checks,
non-root users and the pinned Debian/Node base digest are unchanged.
The helper fails closed if the listed global tools or directories remain.
Only the helper enters the default-deny Docker contexts; no extra
infrastructure files are copied. The helper is not persisted in images.

Verify a newly built final image without network, privileged access or
writes to its root filesystem:

```sh
bash infra/release/verify-runtime-package-managers.sh "$IMAGE"
```

The full-stack builder runs this check on all six new images, then the
independent archive verification job repeats it after loading the exact
archive. Existing historical publisher/receipt/rollback verification
contracts are not retroactively changed. A new AUTHZ candidate derived
from the new runtime inherits the removed paths. No existing signed
digest is mutated. File removal creates OCI whiteouts: earlier inherited
layers still contain bytes, so this is removal from the merged runnable
filesystem, not a claim of layer-byte elimination or smaller downloads.

Local contract checks cover all six stages, the exact helper and
context allowlists, retained build tooling, independent archive check
and unchanged historical publisher. The API Docker contracts and all
five context-allowlist fixture builds pass. Fresh release builds,
SBOM/Grype scans and security review must verify the reduction on
the actual new images; do not subtract findings from a scanner report
or mark a CVE fixed from the filesystem check alone. Base OS security
refresh, migration-only dependency/engine review and individual residual
High findings are separate follow-ups. Rebuild/sign/publish only with
the next exact-source owner approval; staging deployment and cutover
remain HOLD.

## SEC02 — reviewed Node and Debian security refresh

The Docker Hub official Node 24/trixie-slim index observed on
2026-12-15 is
`sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7`
(linux/amd64 child
`sha256:ab7098609c8cae66ca95e00e2c3b535cf5993d3e0755da2ff62a7c08b1e24183`).
The selected image uses Node 24.24.0, embedded OpenSSL 3.5.10 and
Debian 13. Its system OpenSSL packages already contain
`3.5.10-1~deb13u1` but its glibc packages still contain
`2.41-12+deb13u5`. The signed Debian security repository supplied
`libc6` and `libc-bin` version `2.41-12+deb13u6` on the review date.
These versions address the previously identified 18 fixable OpenSSL
and four fixable glibc High matches according to the preserved
December 14 Grype report; actual scan reduction is not yet established.

All six final application stages use the new immutable Node base
and a narrowly allowlisted build-context helper to upgrade exactly
the two glibc packages from authenticated Debian indexes. No broad
upgrade, unsigned package source, downgrade or live container patch.
The helper requires exact Node, embedded/system OpenSSL and glibc
versions, then removes APT list/cache state before SEC01 cleanup.
Both new full-stack and API-only release builds and archive reloads verify the versions in
network-disabled, read-only, nonroot containers. Version-pinned
Debian packages still depend on repository availability; removal
or replacement in the signed index must fail the build, not silently
select another version. This is not a byte-pinned Debian snapshot.
The independent monitoring/reverse-proxy fixture pins are not part
of this application-image refresh.

The release manifest validator accepts only the two reviewed Debian
base identities for historical signed receipts, while new release
builder and archive verification require the current base. Existing
Alpine rejection, repository/run identity, artifact hashes, image
IDs, signatures and rollback requirements are unchanged. This keeps
the prior signed AUTHZ receipt independently verifiable without
republishing or mutating its images. New publication requires separate
exact-source approval. Migration tooling, residual vulnerabilities,
fresh scans and staging acceptance remain open.
