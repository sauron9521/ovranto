# S07 — W4 synthetic cohort fixture contract

**Status:** technical candidate `s07-w4-fixture-v1` for A1, [#352](https://github.com/sauron9521/ovranto/issues/352).
[S07](s07-product-analytics-experiments-v1.md) and S01 remain authoritative.
This evaluator accepts synthetic fixtures only; it has no database access, tracking, scheduled job, API or Admin UI.
It does not prove real-event coverage, confer legal approval, or change Beta NO_GO.

## Candidate dictionary

Each fixture is a minimized, already validated **server-authoritative** business fact.
The fixture creator simulates the authoritative source; the evaluator cannot establish that source or its authorization.

| Kind                         | Role    | Activation | W4 activity |
| ---------------------------- | ------- | ---------- | ----------- |
| `trainer.program-assigned`   | Trainer | Yes        | Yes         |
| `trainer.program-updated`    | Trainer | No         | Yes         |
| `trainer.results-reviewed`   | Trainer | No         | Yes         |
| `trainer.feedback-submitted` | Trainer | No         | Yes         |
| `athlete.workout-completed`  | Athlete | Yes        | Yes         |

Assignment must represent an actual assignment to a real athlete in a future approved adapter, not draft/publish.
Updates, reviews and feedback must represent confirmed authorized meaningful work, not client clicks.
Completion must represent the server-confirmed completed state, not local pending work or login.

Only the fixture-prefixed account and durable business fact IDs, kind, effective time, confirmation time and
ingestion time are accepted. IDs stand for business facts rather than delivery attempts; identical facts deduplicate even
if ingestion differs. Conflicting IDs within the visible snapshot reject the report. Never include actual user IDs,
private feedback text or workout records in fixtures.

## Candidate reporting rule

- Each role activates once per account at the earliest known effective activation time for that role.
- All timestamps must be canonical UTC ISO strings with milliseconds, in effective ≤ confirmed ≤ ingested order.
- Only facts ingested by `asOf` are visible, including those ingested at the exact cutoff.
- Day 1 starts at activation. The half-open W4 window is
  `[activation + 21 × 24h, activation + 28 × 24h)`. Its denominator becomes eligible at the end instant,
  including non-retained participants. This elapsed UTC rule is a versioned candidate, not a finalized production reporting-timezone decision.
- Each activated account with a full window counts once per role. At least one qualifying fact within W4
  counts as retained. Return the role, activation count, pending windows, numerator, denominator and ratio (0–1).
- No full window means `insufficient_data` with a null retention ratio; proven zero activity in a nonempty cohort means zero retention.
- The fixture caller explicitly declares coverage complete or incomplete. Complete means the synthetic history is
  known from first activation through the cutoff for all included role cohorts. Incomplete yields null counts and ratio.
  This coverage declaration is not proof of completeness of an actual event store.
- Later snapshots may change after a late verified fact arrives; earlier `asOf` snapshots do not include future ingestion.
  No finalization lag, correction/deletion semantics or missing-event reconstruction is assumed.

## Verification and next decision

Run `pnpm test:tooling scripts/beta-w4-cohort.test.mjs`. Fixtures cover separate roles, complete/incomplete
windows, the exact window boundaries, late arrivals, deduplication, conflicting identities and strict minimization.
The implementation lives in [scripts/beta-w4-cohort.mjs](../../scripts/beta-w4-cohort.mjs).

Before using real data, review the versioned time/finalization policy, identify authoritative transaction-level sources,
verify actual assignment/completion/review events and coverage against domain-state totals, define lawful processing,
retention, correction/deletion behavior, restricted role access and small cohort disclosure, and collect A1 acceptance on the candidate.
There is no authorization to activate any telemetry or real-data reader in this slice.
