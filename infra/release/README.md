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

## SEC03 — minimal Prisma migration image

The former migration target deployed the entire API workspace, including
application code, compiled output, seed/admin maintenance scripts and
development tooling. A separate private
[`@ovranto/prisma-migrate` workspace](../../tooling/prisma-migrate/README.md)
now builds only the frozen production Prisma CLI dependency graph,
independently of the Nest build. The final image copies its dependency tree,
manifest and deploy-only config together with the original API schemas and
migration SQL. The one-shot command, config path and nonroot user remain
unchanged. CI checks that API sources, seed, Nest, Vitest, TypeScript and
oxlint are absent and checks actual Prisma and Effect versions.

Prisma CLI, Client and engine stay at the reviewed 7.10.1 baseline. A
narrow root override of `@prisma/config@7.10.1>effect` to 3.22.1 targets
GHSA-7589-6fvf-x4pw; the upstream exact dependency is 3.20.0. The override
is temporary until a compatible upstream release resolves it. It also
affects the API development CLI, so generation and schema validation
must pass. It does not upgrade the engine or waive remaining Unknown
scanner findings. The lockfile retains all other dependency identities.

Local source-built migration image sizes (Docker inspect, not registry
transfer sizes): previous 1,205,981,403 bytes; new 687,322,493 bytes,
a 43.0% decrease. The new final dependency tree is approximately 243 MiB.
The CLI still ships its own transitive tooling; do not remove arbitrary
engine or Studio files without reviewing the upstream CLI contract.
Fresh schema deployment, repeated deploy, status/diff and old-to-new
migration-history checks use disposable PostgreSQL, not existing staging.

Both source-built migration images were scanned with Grype 0.110.0,
using the same database built 2026-12-14T06:33:18Z and zero ignored
matches. Critical stayed 0; High decreased 58 to 57, Medium stayed 52,
Low decreased 13 to 12, Negligible stayed 53, and Unknown decreased
5 to 0. The Effect advisory disappeared after the override; the
minimatch advisory disappeared with the development dependency tree.
All five Go stdlib matches pointed to the removed
`@oxlint-tsgolint/linux-x64/tsgolint` executable, not Prisma's engine.
The actual Prisma schema-engine binary SHA-256 is unchanged:
`7116e00278a793ee13db6f0a732c1aaec10f795a37bc02e3a7df3b06b2f1311f`.
All 32 migrations applied, a second deploy had no pending migrations,
schema diff was empty, old and new status agreed, and migration-name
and checksum histories matched across fresh and old-to-new databases.
These are local unsigned source-image results, not acceptance of a
new signed release.

No migration file, API runtime command, production deployment,
historical receipt or release authorization changes. Fresh scan of the
new signed release and residual security review remain mandatory.

## SEC04 — residual High review (2026-12-15)

The [residual review register](residual-high-review.json) records all 57
High Grype matches (17 distinct CVEs; seven Debian source packages) from
two local unsigned source-built images, SEC02 API Runtime and SEC03
Prisma Migrate. Their exact scan hashes, config image IDs, scanner
version 0.110.0 and database build 2026-12-14T06:33:18Z are recorded.
The High multisets match exactly, with no ignored findings. Both scans
have 174 total matches, zero Critical and zero Unknown. The register
is not a new signed release receipt, risk acceptance or VEX document.

Each CVE was reviewed against its Debian Security Tracker page on
2026-12-15. Trixie is listed vulnerable in all 17 cases; the source
package status does not establish exploitability of every binary
package. Grype labels 56 matches wont-fix and one not-fixed. Debian
no-DSA and postponed dispositions are not equivalent to fixed or
not affected. The two ACL advisories anticipate a point release with
ABI changes. A fresh authenticated APT index in a disposable migration
container offered no newer candidate for util-linux, libacl1, libc6,
libstdc++6, libsqlite3-0, ncurses-bin or perl-base; no packages were
installed. Do not mix testing/unstable packages or force-remove
essential Debian libraries to improve a scan count.

| Source package | High matches | CVEs | Review                                           |
| -------------- | -----------: | ---: | ------------------------------------------------ |
| util-linux     |           36 |    4 | Privileged mount/namespace prerequisites limited |
| gcc-14         |            6 |    2 | Native reachability unresolved                   |
| glibc          |            4 |    2 | Native reachability unresolved                   |
| sqlite3        |            3 |    3 | Data path unresolved                             |
| ncurses        |            3 |    1 | CLI prerequisite limited                         |
| perl           |            3 |    3 | Affected module load failed in local images      |
| acl            |            2 |    2 | Privileged path/ACL prerequisites limited        |

Read-only, nonroot, network-disabled inspection of both local images
with all capabilities dropped and no-new-privileges confirmed UID
1000, zero effective capabilities, NoNewPrivs 1, C/C.utf8/POSIX
locales, unconfigured fstab, nsenter/mount/infocmp present and
getfacl/setfacl/gcc not found on PATH. The affected Perl modules
CPAN::Meta::YAML, Pod::Text and Archive::Tar failed to load.
Node links libstdc++, libgcc and libc; Prisma schema engine links
libc, libgcc and OpenSSL. This is not full symbol-level or static
reachability analysis. PostgreSQL-only application design is not a
proof that native or embedded SQLite is unreachable. No exploit
reproduction, production access or live VPS inspection occurred.

Current source Compose sets cap_drop ALL and no-new-privileges for
the six application roles. API and migrate have read-only root
filesystems; frontend root filesystems are not explicitly read-only.
API/frontends have resource limits; the migrate baseline lacks
explicit CPU/memory/PID limits. These are source-config observations,
not live-host assertions. Do not weaken the controls. Review a
bounded migration resource budget and frontend read-only compatibility
as separate changes, with functional smoke; no changes to deployment
configuration in this review.

Run the local comparison on independently verified Grype reports:

```sh
node scripts/residual-high-review.mjs compare /path/to/image.grype.json
```

The optional historical mode verifies the exact recorded local report:

```sh
node scripts/residual-high-review.mjs verify-local runtime /path/to/local-runtime.grype.json
node scripts/residual-high-review.mjs verify-local migrate /path/to/local-migrate.grype.json
```

BASELINE_MATCH_REVIEW_ONLY means the High multiset and scanner/DB
identity match the reference and there are no Unknown findings. It
does not attest provenance, establish safety, compare all lower
severity rows or grant any admission authority. REVIEW_REQUIRED
(exit 2) means drift in the High multiset, scanner/DB or Unknown
findings. Invalid, Critical or ignored evidence is refused (exit 1).
The historical mode additionally verifies the report hash, image ID
and severity counts. This tool does not change publication policy,
scanner severity, ignore rules or attestation verification.

SEC05 is a separate exact-source owner-approved build/publication
cycle. Obtain fresh scans for all six full-stack roles and the
isolated AUTHZ Candidate, independently verify signatures/receipts,
review every new or changed finding and update this dated register
as necessary. Recheck Debian updates, image contents and the actual
private rehearsal controls. Even an unchanged baseline requires
explicit owner residual-risk review before isolated rehearsal;
production/Beta require independent gates. No blanket suppression,
risk acceptance, deployment or cutover is granted by this PR.

## SEC05.1 — independent verification of the signed SEC05 publication

The separate [SEC05 admission record](authz-candidate-admission-sec05.json)
pins source `3d8dcd8ba56e379eba56938ba9740cb42f3cd95c`, release
[49475354744](https://github.com/sauron9521/ovranto/actions/runs/49475354744),
publisher [49476218400](https://github.com/sauron9521/ovranto/actions/runs/49476218400)
and candidate [49497687045](https://github.com/sauron9521/ovranto/actions/runs/49497687045)
attempt 1. The candidate artifact ID is 16858976749. Its ZIP SHA-256,
receipt hash and paired immutable image references were independently
compared with the downloaded artifact. The original historical admission
record remains unchanged.

The six publication reports used Grype 0.110.0 and DB build
2026-12-14T06:33:18Z; the candidate used DB build 2026-12-15T06:25:18Z.
All seven have the same 57 High matches as SEC04, with no Critical or
ignored matches. The candidate adds Unknown CVE-2026-151128 and
CVE-2026-151129 against perl-base. These are not waivers or proof of
an affected/unaffected binary. Reconcile the same DB snapshot across
all seven and check the actual Module::Load installation.

Run the manual
[SEC05 independent publication review](https://github.com/sauron9521/ovranto/actions/workflows/verify-sec05-publication.yml)
on main after this change merges and CI passes. No workflow inputs are
needed: only the exact committed SEC05 record can be used. The
`--sec05` mode of the admission verifier independently checks the
candidate receipt, original full-stack receipt and manifest, and
provenance/SPDX attestations of **all seven** immutable references.
Only then does the read-only-permission workflow pull those images.
It downloads the pinned Grype version, refreshes a private database
once, disables automatic updates and checks the database bytes after
every scan. Each scan is tied to the pulled image's config ID and
shared scanner/database metadata. The workflow retains raw reports,
image identities, database hash, bounded module inspection logs and
a summary even on failure. It does not upload new OCI images.

The Perl check runs only a shell, with no network, nonroot identity,
read-only filesystem, all capabilities dropped, no-new-privileges and
resource limits. It records the installed Perl packages, Module::Load
paths on default Perl @INC and searches /usr, /app and /opt; it never
loads Module::Load. Missing paths are scoped observations, not an
exhaustive reachability claim or VEX. Unreadable trees or incomplete
checks fail closed. No application process or migration is started.

The final summary distinguishes evidence collection from a security
decision. New/missing High rows, any Unknown, changed database or
present Module::Load evidence require review; Critical, ignored,
mixed database or mismatched image evidence refuse the summary.
No status grants deployment, cutover or residual-risk acceptance.
The actual Contabo controls and separate owner approval remain gates.

### SEC05.1 identity correction

Independent run [49509416297](https://github.com/sauron9521/ovranto/actions/runs/49509416297)
passed the signature, pull, seven scans, database hash checks and
bounded Perl inspections. Its summary refused an invalid assumption:
Docker inspect reported the publication digest as its image ID, while
Grype's Docker representation reported a separate config hash. The
[reviewed scanner identities](sec05-scan-identities.json) pin all
seven exact references, Docker IDs, scanner config hashes and scanner
manifest hashes from artifact 16863643216 (ZIP SHA-256 checked).
The scanner manifest digests also match the original publication
reports from the full-stack security artifact and candidate receipt
archive. These are scanner representations, not claims that a local
manifest digest is the signed registry digest.

The comparator now requires the reviewed reference, Docker ID (or
the exact reviewed config ID), matching scanner user input and
repository digest, amd64/Linux platform, exact scanner config and
manifest digests, and recomputes both hashes from their embedded
bytes. The manifest must bind that config. Unknown identity or
representation drift fails closed; a future representation change
requires a new reviewed record, not a wildcard. Existing independent
signature verification and all Critical/ignored/mixed database gates
are unchanged. No deployment or risk acceptance follows.

The preserved first-run reports show 57 High, 52 Medium, 12 Low,
53 Negligible, two Unknown and zero Critical/ignored matches per
image. All seven bounded inspections reported no installed
perl-modules package and no Module::Load in default @INC or the
searched paths. These are observations from the failed-summary run,
not a completed automated verdict; repeat the workflow after the
identity correction merges and required CI passes.

### SEC05.2 — completed independent evidence collection

Successful verification run
[49559626674](https://github.com/sauron9521/ovranto/actions/runs/49559626674)
(attempt 1, verifier commit `69acccc76f0e9c1c59c7cadfc5c586cb2f38fa28`)
independently verified the signed SEC05 publication from
`3d8dcd8ba56e379eba56938ba9740cb42f3cd95c`. The
[dated evidence record](sec05-independent-evidence.json) pins the
successful run, artifact ZIP, summary, admission, database and seven
report hashes. The artifact ZIP was downloaded and its SHA-256 matched
GitHub metadata. Raw report counts and ignored matches were checked
against the summary. The earlier failed run is preserved as historical
diagnostic evidence; this successful run supersedes its incomplete verdict.

Every image has 176 findings: 0 Critical, 57 High, 52 Medium,
12 Low, 53 Negligible, 2 Unknown, and zero ignored matches.
All High tuples match SEC04 exactly. A multiset comparison of
CVE/package/version/namespace/fix-state/severity against the original
publication reports found only the two new Unknown rows in the six
full-stack reports and no differences in the candidate report.
The seven rescans used the same Grype 0.110.0 database build
2026-12-15T06:25:18Z. The automated summary correctly remains
EVIDENCE_COLLECTED_REVIEW_REQUIRED because the database changed and
Unknown findings remain.

The two new findings are
[CVE-2026-151128](https://security-tracker.debian.org/tracker/CVE-2026-151128)
and
[CVE-2026-151129](https://security-tracker.debian.org/tracker/CVE-2026-151129).
The [CPAN security disclosure](https://www.openwall.com/lists/oss-security/2026/12/14/16)
identifies Module::Load versions before 0.40 as affected (the latter
CVE has a lower version bound of 0.22). Debian's
[package file list](https://packages.debian.org/trixie/all/perl-modules-5.40/filelist)
places Module/Load.pm in perl-modules-5.40. The scanner reports both
against perl-base 5.40.1-6+deb13u1 as not-fixed. All seven inspection
logs match byte-for-byte: UID 1000, zero effective capabilities,
no-new-privileges, perl-modules absent, Module::Load absent from default
Perl @INC and the searched /usr, /app and /opt trees. The module was
not loaded or executed.

The bounded evidence supports a source-package-level match without
an observed affected module. It is not exhaustive filesystem or
symbol reachability proof, an upstream fix, VEX, a scanner exclusion
or a risk waiver. Debian tracker detail pages could not be reopened
during the final review; the report preserves scanner fix-state
rather than claiming a new vendor disposition. Recheck vendor
status and current scans before any execution decision. Preserve
all 57 High findings and both Unknown rows.

Next gate: explicit owner review of the residual risk for a separately
bounded synthetic AUTHZ rehearsal on Contabo. Read-only live host
preflight and an exact isolation/resource/rollback plan remain
required. No deployment, cutover, residual-risk acceptance, Beta
approval or issue closure follows from this evidence record.
