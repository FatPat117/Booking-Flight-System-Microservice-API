# Day 55 — Maintenance before phase E

Status: complete. [R0 certified](evidence/day-55-r0.md) on `bcf8847`. Day 56 starts with E0 to establish G0.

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

| Run | Failing assertion | Expected | Actual |
|---|---|---:|---:|
| 3 | `whitespace-only origin`, flight creation validation | 422 | 404 |
| 4 | First DELETE by the owner of a newly created HELD booking | 200 | 404 |

Both assertions came from runs that exited normally. The flight assertion and the old flight
hang are distinct observations. The booking failure reproduced in one of ten runs at a
different assertion from Day 54. The short sample establishes recurrence and leaves the
underlying frequency uncertain. The reporter captured assertion values and stack traces.
[Step C](#step-c--own-the-ipv4-listener-in-api-http-tests) captured HTTP bodies and responder
identity in later reproductions.

The [CSV](evidence/day-55-step-0-unit-runs.csv) uses Day 54's columns. The
[failure log](evidence/day-55-step-0-unit-failures.md) contains each run's local start time,
test names, files and error output, plus the three recovered Day 54 booking assertion traces
(runs 8, 19 and 27). Raw output for this run series is in
`/private/tmp/day55-step0-unit-20261214-151737/`.

**Checkpoint:** the pre-repair reference was red and the failure details were recorded before repairs.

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
- API source and test type checks passed. No unit tests were added or removed in Step A.

## Step B — Make the simulator timeout tests deterministic

The same four simulator tests were cancelled in all three unit runs at Day 52 (`2cc10af`)
and all three at Day 53 (`5195ea7`). Running the original simulator file alone reproduced
the result both with and without Day 53's 60-second runner timeout. Day 53 records a historical
640/640 pass without the original runner output or exact Node version, so the difference in
the historical run conditions could not be verified.

With a simulated network delay of zero, the first never-answer charge leaves only a promise
waiting for an abort. The timer created by [`AbortSignal.timeout()` in Node v22.23.5](https://github.com/nodejs/node/blob/v22.23.5/lib/internal/abort_controller.js#L131-L152)
calls `unref()`. The event loop can become idle before that timer fires, so the
[`node:test` before-exit hook](https://github.com/nodejs/node/blob/v22.23.5/lib/internal/test_runner/harness.js#L202-L226)
cancels the pending test and the three tests still queued behind it. The original file passed
12/12 under a temporary referenced interval. Unreferencing that same interval brought back
all four cancellations.

The [two never-answer tests](../../api/tests/simulated-payment-gateway.test.ts) now inject the
timer fixture introduced on Day 51. Each starts the call, lets the provider reach the scripted
failure point, and then fires its own abort signal. The first case still checks that no charge
can be refunded before retry. The lost-response case retries with a decline token for the same
payment ID to verify that the provider returns the first charge's stored result. The test totals
reconcile to **12 − 0 + 0 = 12** for the simulator and **640 − 0 + 0 = 640** for API unit.
No test was skipped. The change is limited to the simulator test file and progress evidence.

The simulator reported **12/12 passed in all ten focused and ten full-suite runs**. API test
type checking passed. The full suite was green in **8/10** runs. One flight validation subtest
returned `404` where it expected `422`. Another run hit the 60-second timeout in
`flights.api.test.ts` and reported 626 results (15 flight tests unreported, one file-level
cancellation). The timeout's cause and its relationship to Day 53's hang remain open.
See the [historical runs, timer control and verification](evidence/day-55-step-b-simulator.md).

## Step C — Own the IPv4 listener in API HTTP tests

The booking and flight business clocks are injected. The booking suite passed on either side
of its December departure in a clock control. On the original harness, booking alone failed
in 5/35 runs. Affected requests included HTTP 404 responses without the expected test-server
marker and with plain text or HTML bodies. That pointed to an alternate responder on IPv4
loopback, while the test was listening on the IPv6 wildcard address.

Binding an IPv4 control server to the wildcard server's existing port switched the response
from the test's 422 to the control's 404. Closing it restored the 422. A silent peer could
leave the request pending. On the repaired IPv4 server, a competing bind failed with
`EADDRINUSE`. A second control reproduced the historical booking payment `201 !== 409` by
misrouting an unchecked setup payment. The existing test now checks that setup paid successfully.
The historical flight hangs still lack a socket trace to establish their exact cause.

All API HTTP tests now use an [explicit IPv4 fixture](../../api/tests/fixtures/http-client.ts)
with test-owned cleanup. Booking and flight each passed all 35 focused runs after the fix,
with 45 and 79 tests per run respectively. See the [captured responses and controls](evidence/day-55-step-c-http.md).

## Step 4 — Certify R0

The API unit suite passed **30/30 consecutive runs**, with all **640** tests in each run.
API integration passed **310/310** three times on `booking_test`, including the index recovery
and rollback test. Flight notifier unit passed **20/20**, identity unit **12/12**, and identity
integration **7/7** on `identity_test`. All configured source and test type checks passed.
There were zero failures, cancellations, skips or timeouts in this matrix.

The [certification record](evidence/day-55-r0.md) lists commands, counts, timing and repair-specific
checks. The [unit CSV](evidence/day-55-r0-api-unit-runs.csv) preserves all 30 results.
The historical flight hangs remain documented with their original cause unverified.

## Step 5 — Close the maintenance day

- [Current progress](CURRENT.md) and the [phase E plan](../../docs/phase-e-plan.md) point to the
  certified R0, list the remaining G0 work, and distinguish the historical flight hangs from the
  behavior demonstrated in the IPv4 control. README, roadmap and architecture status now agree.
- The [debugging note](../../docs/learnings/debugging-test-failures.md) covers history, isolation,
  one-variable controls and verification through the normal suite. The existing
  [concurrent-index note](../../docs/learnings/report-snapshots-and-query-shaped-indexes.md#day-55--resume-and-revert-a-concurrent-index-migration)
  holds the validity and rollback rules. The [Vietnamese review](../../docs/learnings/vietnamese/on-tap-nhanh-day-01-55.md)
  records both techniques and points to the evidence.
- API unit **640 − 0 + 0 = 640**. API integration **309 − 0 + 1 = 310**, with the new
  [report-index regression](../../api/tests/integration/report-index-migration.integration.test.ts).
  Notifier unit **20 − 0 + 0 = 20**, identity unit **12 − 0 + 0 = 12**, identity integration
  **7 − 0 + 0 = 7**. The closing source and test type checks passed.

### Outside this checkpoint

Postman and e2e were optional for R0 and were not rerun. The endpoint catalog, domain rules,
Postman collection and database migration inventory required no new entries. The date control
confirmed that the booking fixture already injects its business clock. G0 capture and mediator
work belong to later checkpoints, and ADR-012 remains Proposed.

### Suggested commit message

```text
docs: close Day 55 and record the R0 handoff

Pin the verified maintenance revision and identify G0 as the next checkpoint.
Record the test debugging controls and update the Vietnamese study notes.

Documentation prepared with OpenAI Codex.
```
