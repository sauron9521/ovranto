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
The versioned JSON labels itself incomplete and includes model dispositions
and section counts for independent reconciliation. This is an internal test
artifact format, not a frozen public export contract. No CSV is emitted.

## Candidate projection

| Source models                                              | Included limited data                                                                                          | Omitted pending separate review                                                                                                           |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| User, Profile                                              | Subject identity, profile demographics, current preferences, timestamps                                        | Credential columns, auth invalidation metadata, avatar URL/key and media; trainer facet handled separately                                |
| BodyMeasurement                                            | Subject measurement facts and timestamps                                                                       | Free-text notes                                                                                                                           |
| Workout, WorkoutExercise, WorkoutSet                       | Subject workout status, time, ancestry within subject, historical exercise name/type, set results and revision | Workout titles, notes, plan prescriptions, source library, creator identity and write idempotency keys                                    |
| TrainerAthleteRelationship, TrainingProgramAssignment      | Subject-scoped relationship and assignment lifecycle facts and local link                                      | Counterparty identity, end reasons, program versions/content and trainer library; historical read permission is not a portability license |
| NotificationSettings, NotificationPreference, Notification | Subject preferences, USER-scope inbox metadata                                                                 | Delivery/destination keys, event IDs, raw payloads, resource references, ADMIN inbox                                                      |
| AccountDeletionRequest                                     | Subject's intake receipt ID and request time                                                                   | No execution or approval state inferred                                                                                                   |

The code's exhaustive model disposition map is checked against the generated
Prisma model registry. A projected model still has omitted fields; a
nonprojected model remains pending or excluded from **this rehearsal**, not
necessarily outside the subject's eventual rights. In particular, privately
owned exercises/templates, historical program versions, media, trainer role
data, third-party processor data, diagnostics, offline drafts, derived data,
shared backups and security/audit evidence require further category and
disclosure decisions. Credential/token material and raw shared backups must
never be disclosed.

## Rehearsal and remaining approval

The integration test creates two synthetic athletes and distinct trainer,
program, measurement, workout/set, consent, receipt and notification records;
it validates parsed output, source counts, foreign-data and credential
exclusion, denial of mismatched subject and inconsistent links, and overflow
failure. The test is local/CI only, with no exported artifact stored.

Before protected use on real cases, approve category and field dispositions
(including shared-content licensing and free-text review), authenticated
case/subject binding and operator separation, large-account collection and
reconciliation, protected delivery/encryption/expiry and incident handling.
Rehearse those controls independently and record evidence under #352.
P1/L1 and Beta GO remain pending; do not represent this candidate as a complete
export or make it available from the Privacy Center.
