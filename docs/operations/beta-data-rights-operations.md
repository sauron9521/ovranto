# Beta data-rights operations — protected manual fallback candidate

**Status: proposed operational procedure, NO_GO for real participant processing
until approved and rehearsed.** Reuses [S03](../product-strategy/s03-privacy-data-ownership-v1.md),
[S04 L1](../product-strategy/s04-legal-compliance-v1.md),
[DG01–DG12](../product-strategy/data-governance-standard-v1.md), and
[#297](https://github.com/sauron9521/ovranto/issues/297),
[#352](https://github.com/sauron9521/ovranto/issues/352),
[#948](https://github.com/sauron9521/ovranto/issues/948).
This is not a legal opinion, a production operator authorization, a deletion
executor, or a claim that a protected full-account export already exists.

## Prerequisites and responsibilities

Before inviting any real Beta participants:

1. The owner names the eligible operator and confirms its authorized contact
   channel, identity-verification procedure, category retention and exceptions,
   response-time obligations, vendor handling and escalation with qualified
   legal review under S04 L1. No statutory deadline or retention interval is
   inferred here. Publish verified UA/EN contact and privacy information.
2. Identify the case owner, authorized data custodian and a reviewer for export
   disclosure or destructive work. Where the same person holds multiple roles,
   document that limitation and obtain the required independent acceptance
   before allowing actual execution; never grant blanket database access to support.
3. Establish a restricted case register, access logs, encrypted temporary artifact
   storage, secure delivery channel and incident reporting. Verify least privilege
   and access removal. Ordinary support, trainers, and participants cannot read
   another participant's case or export.
4. Review the exact candidate source, schema, storage and processors. Rehearse the
   procedure using synthetic accounts and isolated stores. Record redacted evidence
   privately against P1/L1/G1 in the [Beta matrix](../beta-readiness-gates.md).
   Green CI, an intake receipt, or a written SOP alone cannot change PENDING.

## Intake and case registry

The existing [account deletion intake API](../api/modules/account-deletion-requests.md)
produces a REQUESTED receipt for an eligible current account. It does not erase
anything or revoke sessions. A receipt identifies a case; it does not authorize
execution. Deduplicate by receipt ID and verified subject, preserving original
request time. For access, correction, complete export, deletion where self-service
is unavailable (including enrolled MFA under #948), or an appeal, use the
approved protected contact route once established. Do not bypass the existing
MFA restriction or accept a password, TOTP, recovery code, token, or document
image by email or chat.

Record the minimum necessary in the restricted registry (proposed fields, not
a database schema):

| Field                                                                          | Purpose                                                        |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Case ID, optional receipt ID, received time (UTC), request type                | Correlation, deduplication and scope                           |
| Verified subject reference, verification result and date                       | Identity binding; no retained credential material              |
| Owner, authorized custodian, reviewer, current phase                           | Accountability and access                                      |
| Applicable approved policy version, scope, deadline and exception decision     | Decision basis and obligations                                 |
| Source/candidate SHA, data-source inventory, evidence references               | Reproducibility without copying private data into the registry |
| Delivery/acknowledgment, completion or refusal reason, appeal/escalation route | Outcome and traceability                                       |
| Recovery reconciliation reference and unresolved blockers                      | Prevent false completion after restore                         |

Keep case identifiers out of public Issues, CI logs and release evidence. Use
synthetic identifiers in shared examples. Never store raw exports, secrets,
sensitive workout payloads or personal documents in GitHub.

## Protected processing sequence

These are operational checkpoints, not new public API statuses. The existing
API status remains REQUESTED until a reviewed lifecycle implementation exists.

- **Received → verified:** acknowledge the request through the verified channel;
  failed or ambiguous identity evidence stops processing. Confirm scope with the
  subject without disclosing another person's records.
- **Verified → scoped:** inventory source data, derived copies and processors.
  Escalate disputed identity, trainer intellectual property, licensed historical
  program versions, retention or legal exceptions. Determine a permitted outcome
  under the approved category policy, not from a blanket deletion assumption.
- **Scoped → authorized:** reviewer checks scope, identity and proposed action.
  Access/correction/export must be bound to the subject. Deletion and session
  revocation require an approved execution design and separate operator approval.
  No ad-hoc production SQL, destructive scripts, broad database dumps, or
  password/MFA workarounds are authorized by this runbook.
- **Authorized → fulfilled or blocked:** use approved tools only. On partial
  failure, keep the case open, quarantine artifacts where appropriate, preserve
  minimal evidence and resume only after reviewing the remaining steps.
  Do not mark completion from a successful intake or an HTTP response alone.
- **Outcome → communicated:** verify correct delivery or actual state change,
  communicate scope and approved exceptions to the verified subject, and provide
  the approved escalation path. Record evidence and expiry under the retention
  schedule. No public status beyond REQUESTED is implemented by this document.

## Scope and disposition checklist

Reconcile each category before declaring an export complete or deletion fulfilled.
Actual schema and object stores must be inventoried on the selected candidate;
this list is not a blanket permission to disclose or erase records.

| Category                                                    | Export / correction scope                                                                             | Deletion / revocation review                                                                                          |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Account, profile, settings, measurements, own workout facts | Verified subject's data; no password hashes, secrets, auth tokens or unrelated accounts               | Approved retention, credential/session invalidation and stale-client writes                                           |
| Trainer links, assignments and historical program versions  | Subject-owned facts and permitted historical read-only versions; no foreign private library or roster | Terminate scoped access; preserve others' legitimate ownership and approved historical read rights                    |
| Avatars/private media, notifications and outbox             | Authorized references and payloads only; remove unnecessary delivery identifiers                      | Reconcile DB references, media objects, pending delivery and processors; prevent old messages from re-granting access |
| Exports, caches, aggregates, analytics, offline drafts      | Verify derivations and disclosure scope; no cross-account or raw credential material                  | Invalidate copies, reject stale offline replay; assess retained aggregates and processor obligations                  |
| Backups and recovery history                                | Never deliver a raw shared backup as an account export                                                | Review retention and protected deletion/revocation reconciliation before reopening recovered service                  |

### Full export fallback

See the [synthetic subject export candidate](beta-subject-export-candidate.md) for
limited collection evidence, including its in-memory synthetic-only
authenticated-encryption and one-instance release rehearsal. It is not
approved for real participant data, complete export fulfillment or protected
delivery. Case authorization, separate recipient verification and durable
key custody, expiry/replay/revocation and delivery evidence remain required.

Existing workout and measurement exports are scoped product features, not a
complete statutory account export. Before using the fallback, obtain an approved
case-specific collection method and test it on two synthetic subjects with
distinct private records. Record the versioned JSON/CSV scope and any approved
omissions; verify row counts against authorized source records; test parsing and
safe spreadsheet handling. Independently inspect the result for foreign records
and secrets. Encrypt the artifact, restrict it to the verified recipient,
validate delivery and expiry under approved policy, and remove transient copies
as required. If protected collection or delivery cannot be demonstrated, keep
the case and P1 open; do not label a partial export as complete.

## Recovery anti-resurrection stop condition

Use the [backup and restore runbook](backup-restore-operations.md) and the
[private media rehearsal](../../infra/recovery/restic/README.md) in an isolated
target only. The release reviewer must confirm that the approved minimal
deletion/revocation evidence survives outside the restored point and can be
reconciled before serving any users. Do not store raw erased content in that
evidence. A protected reconciliation design, audit access and retention remain
subject to security/legal review.

On synthetic data, create an owner and a distinct foreign account with records,
media and scoped trainer access. Produce an identified pre-revocation backup;
apply the approved synthetic deletion/revocation fixture, then restore the older
snapshot into an isolated, disconnected environment. Reapply the independent
protected evidence, verify affected credentials and relationship scopes cannot
be reused, check media and derived copies, and reject stale offline writes.
Verify the unrelated account and approved historical access remain intact.
Missing evidence, partial media reconciliation, non-deterministic identifiers or
a surviving revoked credential are stop conditions. No traffic switch or actual
production restore is authorized. Record separate elapsed recovery time against
the existing S06 objectives, not invented performance targets.

## Tabletop acceptance — synthetic cases

| Scenario                                                                      | Required result                                                                             |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Normal authenticated intake, duplicate or uncertain response                  | One receipt; read reconciliation only; no account deletion claim                            |
| Stale session, foreign account, enrolled factor or failed verification        | Deny or route to approved protected recovery/fallback; no credential bypass                 |
| Full export requested; foreign record or secret detected                      | Stop delivery; correct scope, re-review and record incident if required                     |
| Correction or deletion has unresolved shared ownership or retention exception | Keep case blocked until reviewed; do not cascade foreign records                            |
| Derivative/media cleanup interrupted                                          | Remain incomplete; record exact remaining category and resume only through approved process |
| Old DB/media restored after synthetic revocation                              | Keep service isolated until anti-resurrection checks pass and foreign data is intact        |
| Recipient cannot be verified, artifact delivery fails, or appeal received     | Stop disclosure; retain case for protected re-verification/escalation                       |

Record the actual operator, candidate SHA, environment, date, per-scenario
observations, evidence reference, unresolved defects, legal/security review and
owner acceptance in the restricted register. This document supplies no such
observations. #297, #948 and #352 remain open; L1 and P1 remain PENDING.
