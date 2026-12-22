# Notifications — event taxonomy, ownership and contract

- **Status:** Accepted target contract; MFA lifecycle producer and transactional publication implemented; remaining producers and delivery pending.
- **Parent:** [#563](https://github.com/sauron9521/gym-platform/issues/563); contract slice [#564](https://github.com/sauron9521/gym-platform/issues/564)
- **Architecture:** [notifications.md](notifications.md) · **Delivery:** [notification-delivery.md](notification-delivery.md)

## Event envelope (conceptual, versioned)

Producers publish an event **only after a successfully committed business-state transition**, by inserting its record in the **same database transaction**. The envelope is not a public user-controlled mutation DTO:

```json
{
  "eventId": "96c8ab2a-3b2c-4a61-8d4c-835d78b07e43",
  "eventKey": "program-assignment:sample-uuid:assigned:v1",
  "type": "program.assigned",
  "schemaVersion": 1,
  "occurredAt": "2026-11-21T18:00:00.000Z",
  "actorUserId": "d1d2e777-7a2e-4183-a68f-6dd6e125b6a1",
  "aggregate": {
    "kind": "TrainingProgramAssignment",
    "id": "21b68dd6-a42b-4237-a8f3-303af6c2291d"
  },
  "context": {
    "athleteId": "219ad88b-15dd-42c0-ac74-6370b5c4ace5"
  }
}
```

The sample IDs are placeholders. Producers should prefer IDs and a minimum non-sensitive routing context, **not snapshots** of names, emails, messages, workout logs, health data, pricing/payment details, credentials or a full resource. The recipient resolver re-reads current authoritative domain state. `eventKey` must be deterministic for the same legitimate transition (and different for a new legitimate revision/state transition); do not use time alone or infer uniqueness from a request retry.

When a domain transition is atomic under an existing repository transaction, add outbox insertion to **that same transaction** (never emit from an after-commit best-effort handler without durable reconciliation). A failed/rolled-back update generates **no event**. Do not publish duplicate events when an idempotent operation returns an already persisted result.

## Initial event-to-recipient policy matrix

Legend: `I` = durable In-App; `P` = opt-in Mobile Push; `E` = optional transactional email subject to settings; `L` = Mobile Local Reminder scheduled on device, not a generic server fanout. All external channels are disabled if consent/device eligibility is absent; sensitive account-recovery messages continue through existing auth flow.

| Event type                                    | Domain source                                                         | Recipient resolver                                           | Category / scope | MVP vs later                                                                                         |
| --------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------- | ---------------------------------------------------------------------------------------------------- |
| `trainer.invitation.created`                  | TrainerAthlete                                                        | Invited participant (not actor)                              | TRAINER / USER   | I; P optional later                                                                                  |
| `trainer.invitation.accepted`                 | TrainerAthlete                                                        | Initiating participant                                       | TRAINER / USER   | I; P later                                                                                           |
| `trainer.invitation.declined` / `cancelled`   | TrainerAthlete                                                        | Initiating/other eligible participant if policy allows       | TRAINER / USER   | I                                                                                                    |
| `trainer.relationship.terminated`             | TrainerAthlete                                                        | Other participant(s) with safe redacted status               | TRAINER / USER   | I; P later                                                                                           |
| `program.assigned`                            | TrainingProgramAssignment                                             | Assigned athlete                                             | PROGRAM / USER   | I; P later                                                                                           |
| `program.assignment.cancelled` / `terminated` | TrainingProgramAssignment                                             | Affected athlete                                             | PROGRAM / USER   | I                                                                                                    |
| `program.assignment.completed`                | TrainingProgramAssignment                                             | Assigned athlete (completion receipt)                        | PROGRAM / USER   | I                                                                                                    |
| `workout.reminder.due`                        | Schedule/Workout                                                      | Workout athlete with PLANNED future schedule                 | WORKOUT / USER   | **L** from mobile schedule; server-side reminders only if explicitly designed with per-device dedupe |
| `account.security.changed`                    | Auth/User                                                             | Affected account holder                                      | ACCOUNT / USER   | I; urgent security E policy                                                                          |
| `trainer.application.reviewed`                | Trainer onboarding                                                    | Applicant (only after review committed)                      | ACCOUNT / USER   | I; optional E                                                                                        |
| `trainer.application.revoked`                 | Trainer onboarding                                                    | Applicant                                                    | ACCOUNT / USER   | I                                                                                                    |
| `admin.trainer.review.required`               | Trainer onboarding                                                    | Current permitted moderators/operators                       | ACCOUNT / ADMIN  | I; optional E later                                                                                  |
| `admin.billing.approval.requested`            | Billing [#542](https://github.com/sauron9521/gym-platform/issues/542) | Current authorized Super Admin(s), filtered on read/delivery | ADMIN / ADMIN    | I via [#543](https://github.com/sauron9521/gym-platform/issues/543)                                  |
| `admin.billing.approval.resolved`             | Billing                                                               | Proposal owner, subject to current access                    | ADMIN / ADMIN    | I via #543                                                                                           |
| Marketing/news                                | Future campaign module                                                | Only explicit, revocable marketing opt-in                    | MARKETING / USER | **Deferred; no producer now**                                                                        |

These are logical types. E11 [#342](https://github.com/sauron9521/gym-platform/issues/342) owns Mobile local scheduling; [#343](https://github.com/sauron9521/gym-platform/issues/343) owns Expo delivery implementation and device token lifecycle. Some future notification types may not require an Inbox row (e.g. purely local repeated reminders); this must be explicit in the event registry to avoid Inbox spam.

## Scope, actor and recipient rules

- `actorUserId` is for audit/correlation, **not** the trusted recipient. The resolver uses persisted aggregate relationships and current capabilities. Never trust a client-provided `recipientId`, `scope` or arbitrary deep link.
- Resolve whether the account is active and eligible. Admin notifications additionally need current role, verified granular permission/superadmin conditions and scope on **every read**; revocation hides details immediately, even for previously delivered notifications.
- In dual-capability accounts (ATHLETE+TRAINER), avoid sending the same event twice merely because two products can render it. One logical user record may be read in multiple authorized clients.
- Derive `resourceType` / `resourceId` and semantic navigation target on the API; client must still call protected resource GET. No plain, user-controlled external URLs or embedded HTML.
- Template keys and localized labels (uk/en) are separate from event routing data. Rendering must escape text and avoid leaking protected content through a stale push preview.
- Timestamp comparisons use UTC instants; locale + existing Profile IANA timezone affect **presentation and future scheduling**, not event ID or order.

## N07: relationship producers (#570)

Invitation creation, acceptance, decline, cancellation and termination
publish a strict v1 event in the existing source transaction. The key
is `trainer-relationship:<relationshipId>:<eventType>:v1`. The payload
contains only the TrainerAthlete aggregate UUID; actor and occurrence
time are derived from the persisted transition. No emails, end reasons,
participant names or caller-selected recipients are copied. Failed or
conflicting transitions cannot publish; termination retains its
existing assignment/access/copy transaction.

Dispatch verifies the event key, source state, actor and timestamp.
Invitation creation/cancellation target the non-initiator, acceptance
and decline target the initiator, and termination targets the participant
other than the ending actor. An obsolete state completes without fanout.
For pending/active notices both parties must remain active and the
trainer must have current capability. For terminal notices the recipient
must remain eligible, including current trainer capability for a
trainer-side recipient. The athlete may receive a generic terminal notice
after trainer revocation. A nullable source FK lets all Inbox reads,
counts and read mutations use the same current relationship policy;
source deletion cascades. Old invitation/acceptance notices are hidden
when the state advances. No source ID, contact detail, action URL or
direct resource navigation is returned; future clients can open their
authorized relationship list. No historical backfill or external sends
are enabled.

## N08: assignment producers (#571)

Creation, cancellation, completion and relationship-driven termination
publish `program.assigned`, `program.assignment.cancelled`,
`program.assignment.completed` and `program.assignment.terminated`
respectively inside the source transaction. The event key is
`program-assignment:<assignmentId>:<eventType>:v1`; payload is the
aggregate UUID alone. Bulk relationship termination publishes only the
assignments actually changed, and copy failures roll back the entire
transition and its events. First workout start is not a new assignment.

Only the athlete receives these notices. Completion and athlete-initiated
termination are explicit self-receipts, not a trainer activity feed.
Dispatcher matches current assignment status, authoritative actor/time,
relationship participants and program owner; stale events skip. Active
assignment visibility requires current trainer approval and active
collaboration. Terminal notices remain in the athlete's own history.
A source FK and the same eligibility predicate protect every Inbox
operation, including counts and read mutations. Cancellation/termination/
completion suppress the old assignment notice. There is no program
external delivery planner yet, so no program push or email can be
queued. Future channel work must recheck this policy before every send.

The authenticated Inbox returns a typed target only for PROGRAM notices:
`{ kind: 'PROGRAM_ASSIGNMENT', id: <assignment UUID> }`.
It never returns program title, workout details, raw event payload or
a caller-controlled URL. Destination mapping for the future client Inbox:

| Client         | Existing destination                                                           |
| -------------- | ------------------------------------------------------------------------------ |
| Athlete Mobile | `/programs/[id]` with assignment UUID                                          |
| Athlete Web    | `/athlete/programs` (authorized list; individual detail route not implemented) |
| Trainer Web    | No delivery for this athlete-only event; own client workflow remains separate  |

Resource GET `/training-programs/assignments/{assignmentId}` remains
authoritative; receiving a notice never grants access. UI navigation,
exact Web assignment-detail deep link, and external delivery supersession
tests remain follow-ups, not completed #571 acceptance criteria.

## Replay, conflicts and ordering

- Atomic producer event insertion uses unique `eventKey`; consumer creates one logical `Notification` per (`eventId`, `recipientId`, `scope`) even after restart/replay.
- Order for Inbox pagination is (`createdAt` DESC, `id` DESC); clients must not assume network delivery order reflects domain event order.
- A later cancel/terminate/revoke transition invalidates a previously planned **external** action or link. Revalidate at dispatch and on target GET rather than sending a stale private body.
- Permanent provider failure does not trigger a new source-domain mutation. Missing optional email/push does not roll back program/approval records.
- Retain an opaque event ID/correlation ID for audit, safe traces and debug; event payload data must be bounded/versioned and not usable for privilege escalation.

## Producer-specific tests / handoff

| Owning issue                                                  | Required checks                                                                                                                                     |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#570](https://github.com/sauron9521/gym-platform/issues/570) | invite by either party, duplicate request, accept/decline, relationship revoked while outbox pending, rollback, denied foreign recipient            |
| [#571](https://github.com/sauron9521/gym-platform/issues/571) | assignment committed/rejected, duplicate idempotency, cancellation, wrong athlete, revoked trainer, no full workout leak                            |
| [#572](https://github.com/sauron9521/gym-platform/issues/572) | verify existing auth mail not duplicated, correct account owner, moderator eligibility and role revocation, missing permission denial               |
| [#543](https://github.com/sauron9521/gym-platform/issues/543) | submitted proposal/revision only, privileged recipients, proposer outcome, revoked role and provider mismatch, approval never implied by read/click |

## Transactional publisher (#568)

The existing OutboxEvent table and indexes from migration
`20261125120000_notification_outbox` are reused. The notification module's
public API exposes `publishOutboxEvent(tx, input)` for trusted server-side
producers. No new migration is required, and reverting this publisher does
not remove previously persisted events.

### Migration and rollback acceptance

The initial `20261125120000_notification_outbox` migration creates the unique
`event_key` index for deduplication, the `(status, available_at)` and
`(status, lease_until)` indexes for dispatch, and the actor index. The additive
`20261127110000_notification_retention` migration adds the inbox/email
retirement markers and the `(status, processed_at)` retention index. Retain
the unique key and retirement markers when retiring delivery data.

For an application rollback, disable the affected producer/worker through its
existing controls where applicable, preserve the outbox rows and schema,
and verify the previous runtime is compatible with the deployed schema and
event versions before switching. If compatibility cannot be established,
stop the rollout and use a reviewed forward fix. Do not drop the table,
delete event keys, or run a down migration to undo publication. A restored
runtime must not republish a committed business mutation.

The PostgreSQL publisher integration suite covers concurrent deduplication,
transaction rollback and conflicting immutable data. These checks do not
replace an isolated restore rehearsal or release approval.

The strict versioned Zod union currently accepts only
`account.security.changed` v1 with an MFA audit UUID, account UUID, matching
actor, finite timestamp and an allowlisted lifecycle action. Unknown fields,
versions and actions are rejected before persistence. No email, token, proof,
secret, free-form context or arbitrary recipient is permitted. Other event
types must add an explicit schema and deterministic key before use.

The publisher derives the existing `mfa-lifecycle:<audit-id>:v1` key and
uses PostgreSQL conflict-safe insertion. An identical replay returns
`existing`, without changing status, attempt count or timestamps; a key
collision with different immutable event data rejects the transaction.
`inserted` and `existing` describe transaction-local results only, not
commit or delivery. Callers must propagate publication errors and use the
same transaction as their domain mutation. The existing MFA producer uses
this contract without changing its audit or authorization semantics.

Inbox persistence and reads (#566/#567) are implemented. The #569 in-app
dispatcher is implemented behind a default-off configuration flag and
resolves supported MFA, relationship, assignment and applicant review events; external sends and operator replay
remain disabled. New event sources and retention remain separately owned. The event key deduplicates publication
of an already identified transition, not the domain operation itself.

## N09a: applicant review outcome notifications (#572)

The existing authorized moderation transaction publishes one aggregate-only
`trainer.application.reviewed` event on approval or rejection and one
`trainer.application.revoked` event on revocation. The key is
`trainer-application:<applicationId>:<type>:v1`. Denied transitions,
conflicts and identical decision retries do not publish. Publication failure
rolls back application and trainer capability writes.

The dispatcher verifies persisted actor, transition time and source state
and selects only the active non-admin applicant. A source FK protects
all USER Inbox operations; revoked approvals become invisible. No reviewer
identity, notes, reason, source ID or arbitrary URL is exposed. The
optional-email admission policy uses the same source FK and committed
review time for consent and expiry; revocation before admission cancels
the queued email. The planner is not wired to production and sends no
messages. Existing Auth MFA events and canonical verification/reset SMTP
flows are unchanged, including the narrow action-required quiet-hours
exception.

Separate ADMIN-scope pending review fanout and current-permission Inbox
access are implemented in N09b below. No privilege expansion or new security
email path is introduced. #572 stays open until remaining verification.

## N09b: pending-review Admin Inbox (#572)

New trainer applications publish `admin.trainer.review.required` in
the creation transaction, with the existing aggregate-only v1 contract
and key `trainer-application:<applicationId>:admin.trainer.review.required:v1`.
Editing the pending note does not publish a new event. The dispatcher
validates the source owner and creation time, rechecks pending status and
applicant eligibility, and fans out atomically to currently active,
non-deleted ADMIN accounts in the validated operator allowlist with
`admin.accounts.manage`. Invalid or empty allowlists fail closed.
The allowlist is bounded by the existing 20-ID configuration policy.
Replay preserves read state; conflicts dead-letter before inserting
additional records. No retroactive backfill for newly authorized operators.

The stored category is ACCOUNT (existing enum); ADMIN is the independent
security scope. USER preferences do not apply to these records. The
separate admin-cookie-only REST API rechecks current operator permission,
database role/status, recipient identity, source eligibility and expiry
on every list/count/detail/read operation. Ordinary browser cookies,
bearer-only requests and foreign Admin origins are rejected. Decided or
ineligible applications disappear, and foreign notification IDs return
404 to authorized operators. Permission loss denies all Inbox operations.
The safe projection contains no applicant ID, notes, review reason,
resource ID or action link. Read mutations never approve or reject.
The existing authorized trainer-review queue is the navigation destination
and remains the source of truth. No Admin email/push or new privilege grants.

## N12: Trainer workspace navigation (#575)

An accepted ACTIVE relationship now exposes a typed
`TRAINER_RELATIONSHIP` target only to the recipient who owns that
relationship as trainer. Other relationship events retain their
generic projection, including historical termination notices.
Program assignment targets remain athlete-owned. The Trainer
client rechecks notification detail and scoped client progress
before navigation; the destination checks current authorization
independently. The optional trainer audience header restricts access
to existing USER Inbox operations, never to a different recipient.
