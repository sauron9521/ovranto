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
