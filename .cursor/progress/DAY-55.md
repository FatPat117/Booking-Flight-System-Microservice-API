# Day 55 — Maintenance before phase E

Status: in progress. Steps 0 and A completed. The [R0 entry criteria](../../docs/phase-e-plan.md#maintenance-before-e--separate-changes) still require the unit repairs and verification.

## Step 0 — Remeasure the API unit baseline

Ran `npm test --workspace=@booking-flight-system/api` ten times sequentially on 2026-12-14,
with starts from 15:17:37 to 15:18:17 Vietnam time (UTC+07:00). Node v22.23.5 and npm 10.9.9.
Revision `26a6be7` is the Day 54 documentation commit. The API, shared contracts and npm
manifest/lockfile match the Day 53 revision `5195ea7`. The npm command, spec reporter,
60-second configured test timeout and 120-second process watchdog match Day 54.

| Measurement | Day 54 | Day 55 Step 0 |
|---|---:|---:|
| Complete suite runs | 30 | 10 |
| Tests discovered per run | 640 | 640 |
| Fully green runs | 0/30 | 0/10 |
| Runs with the same four simulator cancellations | 30/30 | 10/10 |
| Runs with an additional assertion failure | 3/30, all booking | 2/10, one flight and one booking |
| Flights API hang observed | 0/30 | 0/10 |
| Median process wall time | 5.110 s | 4.496 s |

Day 55 process times ranged from 4.021 to 4.665 s. Every run exited 1, with zero skips
and no per-test or watchdog timeouts. Eight runs reported 636 passed and four cancelled.
Run 3 reported 634 passed, two failed and four cancelled because the reporter counted
the failed flight subtest and its parent. Run 4 reported 635 passed, one failed and
four cancelled.

The four cancellations all came from
[simulated-payment-gateway.test.ts](../../api/tests/simulated-payment-gateway.test.ts),
with the same runner message on every run:

> Promise resolution is still pending but the event loop has already resolved

This matches Day 54. The reporter shows cancellation before the configured timeout.
Step B still needs the historical comparison and a controlled verification of the repair.

| Run | Failing assertion | Expected | Actual |
|---|---|---:|---:|
| 3 | `whitespace-only origin`, flight creation validation | 422 | 404 |
| 4 | First DELETE by the owner of a newly created HELD booking | 200 | 404 |

Both assertions came from runs that exited normally. The flight assertion and the old flight
hang are distinct observations. The booking failure reproduced in one of ten runs at a
different assertion from Day 54. The short sample establishes recurrence and leaves the
underlying frequency uncertain. Step C should retain the new flight observation when checking
whether the HTTP failures share a cause. The reporter captured assertion values and stack
traces. Capturing HTTP response bodies and request context remains part of that investigation.

The [CSV](evidence/day-55-step-0-unit-runs.csv) uses Day 54's columns. The
[failure log](evidence/day-55-step-0-unit-failures.md) contains each run's local start time,
test names, files and error output, plus the three recovered Day 54 booking assertion traces
(runs 8, 19 and 27). Raw output for this run series is in
`/private/tmp/day55-step0-unit-20261214-151737/`.

**Checkpoint:** baseline reproduced and failure details recorded before repairs. The measured
reference remains red. Step 0 changed only progress/evidence files.

## Step A — Recover and roll back concurrent report indexes

The [migration](../../api/src/postgres/migrations/1790533600000-AddReportIndexes.ts) keeps its
original name, three definitions and `transaction = false`. On each `up`, the lookup resolves
the target table and inspects the matching name in that schema. It checks the table and index
definition along with `pg_index.indisvalid`.

| Catalog state | Result on `up` |
|---|---|
| Absent | Create concurrently |
| Matching and valid | Keep the existing index and its OID |
| Matching and invalid | Drop concurrently, then recreate concurrently |
| Same name with a different definition | Stop and leave that object in place |

`down` removes matching indexes concurrently in reverse order and skips already absent indexes.
The [report-specific revert](../../api/src/postgres/revert-report-indexes.ts) checks that this is
the latest applied migration, then explicitly uses TypeORM's `none` transaction mode. That
keeps the normal `each` policy for apply and avoids changing transaction behavior for other
migrations. Run one migration process at a time. No new migration or shared index framework
was introduced. The [learning note](../../docs/learnings/report-snapshots-and-query-shaped-indexes.md#day-55--resume-and-revert-a-concurrent-index-migration)
records the rule for future concurrent indexes.

The [regression test](../../api/tests/integration/report-index-migration.integration.test.ts)
uses an isolated schema on `booking_test`. It creates a valid first index and cancels the second
build after PostgreSQL publishes its invalid catalog entry. The cancellation returns `57014`.
`IF NOT EXISTS` then returns normally while the invalid index retains its OID and validity flag.
On the original migration, `up` failed with `42P07` at the already valid first index. After the
repair the first retains its OID, the second is replaced, and the previously absent third index
is created. All three are valid. Running `up` directly again leaves all three OIDs unchanged.

The rollback control on TypeORM 0.3.31 produces `25001` in the default transaction mode. The
explicit rollback removes the three indexes and the migration record, and `run` restores both.
The test also resumes a rollback after one drop has already committed and rejects a different
definition under the same index name. The report-specific rollback refuses when the migration is
no longer the latest applied entry. The experiment never targeted `booking_db`.

### Verification and count reconciliation

The isolated schema test ran on PostgreSQL 16.15 with Node v22.23.5. These are the actual
catalog results from the integration run:

| Index | After cancellation and `IF NOT EXISTS` | After repaired `up` |
|---|---|---|
| `idx_audit_logs_target_occurred` | OID 634781, valid | OID 634781, valid |
| `idx_audit_logs_occurred` | OID 634782, invalid | OID 634792, valid |
| `idx_flights_departure` | Absent | OID 634793, valid |

After the suite, the documented npm command was exercised on `booking_test` with its normal
`public` schema. Revert changed the latest recorded migration to
`AddFlightCascadeCompletedAt1790530000000` and left zero report indexes. Apply recorded exactly
one migration, `AddReportIndexes1790533600000`, and the same three report indexes were again valid.

- API integration: **309 − 0 + 1 = 310**, all **310/310 passed**, with zero failures,
  cancellations or skips (119.789 s wall time).
- API source and test type checks passed. No unit tests were added or removed. The Step 0
  result is the latest unit baseline measurement.

**Next:** Step B investigates the four simulator cancellations. The unit baseline and R0
certification remain open.
