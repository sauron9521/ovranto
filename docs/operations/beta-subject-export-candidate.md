# Beta subject export — synthetic collection candidate

**NO_GO for real data or delivery.** This extends the [protected data-rights
procedure](beta-data-rights-operations.md) under #297/#352 and DG07. It is a
rehearsal of a bounded collection method, not full-account export fulfillment,
a new public API or an authorization decision. The method lives exclusively in
API test support, outside the production build. No operator CLI or attachment
delivery, persistent artifact, data migration, retention activation or MFA bypass
is provided.

## Collection and protection

The [candidate](../../apps/api/test/support/subject-export-candidate.ts) accepts
only a synthetic fixture's paired ID and reserved test email, an active
non-deleted ATHLETE and an identical loopback `TEST_DATABASE_URL` /
`DATABASE_URL` ending in `_test` in test mode. It creates its own client, checks
the connected database, and uses a PostgreSQL read-only repeatable-read
transaction. It never serves or logs the result. This fixture fence is not
an identity-verification or authorization mechanism for real users.

Explicit positive field selection and owner predicates apply at every query.
Nested workout facts are filtered through the athlete-owned parent, not by
creator or trainer. Foreign program/relationship links stop collection rather
than disclose associated records. A deterministic order, 1,000-row per
collection ceiling, statement and transaction deadlines, and 2 MB serialized
size ceiling fail closed, with no partial result on errors. Decimal values
serialize as strings, dates as ISO strings, and optional values as null.
The versioned JSON (internal version 2) labels itself incomplete and includes
model dispositions and section counts for independent reconciliation. This is an internal test
artifact format, not a frozen public export contract. No CSV is emitted.

## Candidate projection

The ordinary synthetic ATHLETE account can also have an active, inactive or
revoked additive TrainerProfile. Its own onboarding and library metadata may
be rehearsed without using the facet as a grant to someone else's records.
The existing identity/role fence remains unchanged (legacy TRAINER and ADMIN
roles are not eligible); trainer-side relationship/roster and assigned athlete
records are never collected from trainer access. The 49-model inventory now
has 19 limited projections; it is not a completeness measure. The new administrative
membership audit is classified as pending protected inventory, not projected
into ordinary subject exports; access, retention and disclosure need review.

| Source models                                              | Included limited data                                                                                          | Omitted pending separate review                                                                                                           |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| User, Profile                                              | Subject identity, profile demographics, current preferences, timestamps                                        | Credential columns, auth invalidation metadata, avatar URL/key and media; trainer facet handled separately                                |
| BodyMeasurement                                            | Subject measurement facts and timestamps                                                                       | Free-text notes                                                                                                                           |
| Workout, WorkoutExercise, WorkoutSet                       | Subject workout status, time, ancestry within subject, historical exercise name/type, set results and revision | Workout titles, notes, plan prescriptions, source library, creator identity and write idempotency keys                                    |
| TrainerAthleteRelationship, TrainingProgramAssignment      | Subject-scoped relationship and assignment lifecycle facts and local link                                      | Counterparty identity, end reasons, program versions/content and trainer library; historical read permission is not a portability license |
| NotificationSettings, NotificationPreference, Notification | Subject preferences, USER-scope inbox metadata                                                                 | Delivery/destination keys, event IDs, raw payloads, resource references, ADMIN inbox                                                      |
| AccountDeletionRequest                                     | Subject's intake receipt ID and request time                                                                   | No execution or approval state inferred                                                                                                   |
| TrainerProfile, TrainerApplication                         | Own facet and application lifecycle status, IDs, dates                                                         | Bio, applicant note, reviewer/revoker/approver identity and reasons; no capability granted                                                |
| Exercise                                                   | Own custom exercise ID, type, source, visibility, archive state and timestamps                                 | Name, descriptions, instructions, copied-from ID, global catalog, other owners' shared or assigned exercises                              |
| TemplateFolder, WorkoutTemplate                            | Owner-only ID, folder link, order, archive state and timestamps                                                | Names, titles, notes, exercises, prescriptions, shares and application history                                                            |
| TrainingProgram, TrainingProgramVersion                    | Owner-only ID, internal version number, lifecycle status, link and timestamps                                  | Version titles, descriptions, durations, prescriptions, athlete roster and foreign assigned content                                       |

The code's exhaustive model disposition map is checked against the generated
Prisma model registry. A projected model still has omitted fields; a
nonprojected model remains pending or excluded from **this rehearsal**, not
necessarily outside the subject's eventual rights. Ownership, not available
read access, selects library metadata. Archived records and versions remain
in scope even after the subject's trainer facet is revoked. No titles, free
text, copy ancestry, share/assignment grants or nested author prescriptions
are included. Template folder and program/version links must resolve within
the collected owner-only sections; a missing link fails closed. Content
rights for private exercises/templates and historical program versions,
media, additional trainer role data, third-party processor data, diagnostics,
offline drafts, derived data, shared backups and security/audit evidence
require further category and disclosure decisions. Credential/token material and raw shared backups must
never be disclosed.

## Rehearsal and remaining approval

The integration test creates two synthetic athletes and distinct trainer,
program, measurement, workout/set, consent, receipt and notification records;
it validates parsed output, source counts, foreign-data and credential
exclusion, denial of mismatched subject and inconsistent links, and overflow
failure. Distinct active and revoked trainer facets, own custom exercises
(including a copy of a foreign source), archived templates and programs
exercise the expanded metadata. A pending applicant without any trainer facet
or library remains an ordinary account. An active cross-subject relationship with
a shared template, assigned exercise and assigned program demonstrates that
read/access grants do not expand a subject export into the trainer's roster,
or the athlete's export into foreign library records. An overflowing owned
folder section also stops collection. The test is local/CI only, with no exported artifact stored.

## Protected artifact rehearsal (synthetic only)

The [delivery rehearsal](../../apps/api/test/support/subject-export-delivery.ts)
uses the existing test-only collector; arbitrary caller plaintext is not
accepted. A strictly scoped synthetic case fixture binds the paired subject
and recipient, distinct reviewer/custodian identifiers and a digest of an
independently generated fixture proof. These fields stand in for approved
case/identity decisions; they do **not** authenticate a real person, check a
staff role or grant access. No genuine credential or MFA factor is used.

The in-memory version 1 ciphertext envelope uses Node's AES-256-GCM with a
fresh random 256-bit key, 96-bit nonce and 128-bit authentication tag for each
seal. Case/artifact IDs, issue/expiry times, scope, subject/recipient and
fixture authorization context are bound as authenticated additional data
(AAD). The separately held key, submitted proof, subject email, plaintext
and private fixture context are absent from the serialized envelope. A
canonical, bounded encoding and authenticated decryption are required before
any plaintext is returned. The previous incomplete JSON version 2 is
unchanged and is not a public export format.

The rehearsal permits one successful return of plaintext **per in-memory
instance**. Wrong recipient, case or proof leaves the instance sealed;
tampered containers block it after the fixture proof check. An explicit
revocation/disposal or expiry terminates it; the test clock's five-minute
window is only a fixture value, not an approved retention or delivery
policy. Expiry is checked before and after authenticated decryption and by an explicit sweep, with no
scheduled worker. Terminal transitions discard the key and overwrite
owned buffers best-effort; JavaScript strings, internal crypto copies and
the recipient's already returned plaintext cannot be securely erased or
revoked by this mechanism. No persistent registry, cross-process replay
protection, durable consumption, key storage/KMS, authorization service,
audit ledger, attachment, real channel or actual deletion exists.

The [integration rehearsal](../../apps/api/test/integration/users/subject-export-delivery.integration.e2e-spec.ts)
tests two independently sealed subject records, wrong proof/recipient,
cross-case envelope substitution, changed ciphertext/nonce/tag/header,
oversize and malformed containers, replay in the same instance, exact
expiry, sweep, revoked/disposed instances, invalid case approval and the
existing test-database fence. No artifact is written or sent. A passed
test does not establish production key custody, user verification,
cross-process delivery, legal sufficiency or P1/L1 acceptance.

Before protected use on real cases, approve category and field dispositions
(including shared-content licensing and free-text review), authenticated
case/subject binding and operator separation, large-account collection and
reconciliation, protected delivery/encryption/expiry and incident handling.
Rehearse those controls independently and record evidence under #352.
P1/L1 and Beta GO remain pending; do not represent this candidate as a complete
export or make it available from the Privacy Center.
