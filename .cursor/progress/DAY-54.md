# Day 54 — Phase D retrospective and phase E preparation

> Status: complete as a documentation/planning day. Steps 0–5 completed and explained one at a time.
> Phase E is planned, not implemented; the separate R0 maintenance repairs remain open.
> Investigation date: 2026-12-14 (Asia/Ho_Chi_Minh).
> Baseline: `5195ea7` (Day 53). Product code, tests and migration files unchanged.
> Step 2 ran integration fixtures on `booking_test`; no dev database data was changed by that run.
> Step 5 closes the day: CURRENT/roadmap and learnings updated; ADR-012 remains Proposed.

## Step 0 — Three confirmations from Day 53

### 1. Concurrent indexes: valid today; interrupted migration recovery is incomplete

Sources:
- [AddReportIndexes](../../api/src/postgres/migrations/1790533600000-AddReportIndexes.ts).
- [Data source](../../api/src/postgres/data-source.ts).
- [Migration entry point](../../api/src/postgres/run-migrations.ts).
- Installed TypeORM 0.3.31, `node_modules/typeorm/migration/MigrationExecutor.js`, particularly
  `executePendingMigrations()` and `undoLastMigration()`.

| Check | Evidence | Conclusion |
|---|---|---|
| Forward migration outside a transaction | Data source uses `migrationsTransactionMode: "each"`; this migration overrides it with `transaction = false`; TypeORM's forward executor respects that override | Yes |
| Concurrent rollback SQL | All three `down()` statements use `DROP INDEX CONCURRENTLY` | Yes, at the SQL level |
| Default rollback execution outside a transaction | TypeORM's `undoLastMigration()` starts a transaction for mode `each`, without consulting this migration's `transaction = false` | No; the default rollback path is unsuitable |
| Interrupted build recovery | `up()` issues three unconditional `CREATE INDEX CONCURRENTLY` statements, with no `pg_index.indisvalid` lookup and no handling of already existing indexes | Not automatic; rerunning after a partial build can fail on an existing name |

A diagnostic ran the installed TypeORM rollback executor and the real migration's `down()` against
a recording query runner (no database mutations). With mode `each`, the trace was `BEGIN`, three
`DROP INDEX CONCURRENTLY` calls **inside** the transaction, then `COMMIT`. With mode `none`, all
three calls ran outside a transaction. The recording runner does not execute SQL: on PostgreSQL,
the first concurrent drop inside the transaction would fail instead of reaching that commit.
An explicit `dataSource.undoLastMigration({ transaction: "none" })` is therefore required for this
migration's TypeORM rollback path. This was investigated, not executed against a database.

**Live catalog check:** a read-only query on `booking_db` returned:

| Schema | Index | `indisvalid` | `indisready` |
|---|---|---|---|
| public | idx_audit_logs_target_occurred | true | true |
| public | idx_audit_logs_occurred | true | true |
| public | idx_flights_departure | true | true |

Query used (through `pg.Client`, with the existing booking configuration):

```sql
SELECT current_database() AS database,
       n.nspname AS schema, c.relname AS index,
       i.indisvalid, i.indisready
FROM pg_index i
JOIN pg_class c ON c.oid = i.indexrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relname = ANY($1::text[])
ORDER BY c.relname;
```

`$1` contains the three index names above. This confirms today's state, not recovery from a failed
build. No failed build was injected, and no index was dropped or rebuilt.

**Follow-up before phase E:** define and verify recovery for both invalid indexes and valid indexes
left by a partially completed migration. Do not treat `IF NOT EXISTS` alone as recovery: it does
not establish that an existing index is valid or has the intended definition. Document and verify
the rollback transaction override as part of the same small maintenance change.

### 2. Manifest audit: read, commit audit, then send

Sources:
- [Manifest use case](../../api/src/reports/get-flight-manifest.ts).
- [Report adapter](../../api/src/reports/postgres/postgres-admin-reports.ts).
- [HTTP route](../../api/src/app.ts).
- [Existing API tests](../../api/tests/admin-reports.api.test.ts).

The order is:

1. Read the manifest in its own `REPEATABLE READ READ ONLY` transaction.
2. Await `transactionRunner.run(...)` to record `FLIGHT_MANIFEST_VIEWED` in a separate write
   transaction. The PostgreSQL runner resolves after commit.
3. Return the manifest from the use case; the route then sends HTTP `200`.

If recording or committing the audit fails, the use case throws, and the route does not send the
manifest. Existing coverage checks HTTP `500 INTERNAL_SERVER_ERROR` without passenger data in the
body. Those report tests passed in all 30 full API unit-suite runs.

**Decision:** keep audit-before-response. Passenger information should only be released after its
access audit is committed. Keep the read and audit as separate transactions because the snapshot
transaction is read-only. Record the admin, flight and passenger count, without passenger names.
Malformed or unknown flights return `404` and are not audited as manifest views.

The audit records an authorized retrieval prepared for delivery; it cannot prove the client
received the response. A disconnect after the audit commit can leave an audit entry without a
completed delivery. That is acceptable for this policy. Do not wrap this use case in a generic
outer transaction: the report adapter explicitly rejects nesting.

### 3. Repeated unit runs: no flight-test hang; baseline is not green

Command, run sequentially 30 times from the repository root:

```sh
npm test --workspace=@booking-flight-system/api
```

Environment: Node v22.23.5, existing dependencies, unchanged Day 53 code. Each run used the existing
60-second test timeout plus a 120-second process watchdog. No `--test-force-exit`, concurrency
override, keepalive or test filtering was added to these 30 runs.

The first sandboxed attempt failed because Supertest could not listen on a temporary HTTP port
(`EPERM`). It is excluded from the measurement. The 30 measured runs ran outside the sandbox
after approval. PostgreSQL catalog inspection was likewise approved and read-only.

| Measurement | Result |
|---|---|
| Full API unit-suite executions | 30 |
| Tests discovered per execution | 640 |
| Reproduced `flights.api.test.ts` hang | **0/30**; flight API assertions passed in all runs |
| Per-test or process watchdog timeout | 0/30 |
| Entirely green runs | **0/30** |
| Runs with four simulator tests cancelled | **30/30** |
| Runs with an additional booking API assertion failure | **3/30** (runs 8, 19, 27) |
| Counts in the other 27 runs | 636 pass, 0 fail, 4 cancelled |
| Counts in runs 8, 19, 27 | 635 pass, 1 fail, 4 cancelled |
| Wall time, including npm, min / median / max | 4.091 / 5.110 / 9.109 seconds |
| Total measured wall time | 160.455 seconds |

Per-run exit codes, counts and durations are saved in
[the measurement CSV](evidence/day-54-step-0-unit-runs.csv).
Raw stdout and the temporary harness are at `/private/tmp/day54-unit-stability-20261214-115527/`
and `/private/tmp/day54-unit-stability.py`; these temporary files are not repository artifacts.
The CSV and this report preserve the findings if the temporary files are removed.

**Simulator cancellation cause, with a control:**

- [The adapter](../../api/src/payments/simulated-payment-gateway.ts) uses `AbortSignal.timeout()`
  and a promise waiting only for that signal's abort for the two never-answer tokens.
- On this runtime, the timeout alone does not keep the event loop alive. The first real-timeout
  test is cancelled with `Promise resolution is still pending but the event loop has already
  resolved`; the three following tests are cancelled as well.
- A direct call using `delayMs: 0`, `timeoutMs: 30` and the timeout-before-charge token exited with
  code 13 and an unsettled top-level await.
- The same call with a temporary referenced interval completed as
  `{ outcome: "unknown", reason: "timeout" }`, exit code 0; the interval was cleared afterward.
  This was a diagnostic control only, not a change to the adapter or measured test command.
- The four affected tests are `tok_timeout_before_charge`, `tok_lost_response`,
  `tok_refund_fails_twice` and `tok_refund_fails_permanently` in
  [the simulator tests](../../api/tests/simulated-payment-gateway.test.ts).

**Additional observed booking failures — cause not established:**

| Run | Test | Actual vs expected |
|---|---|---|
| 8 | DELETE a paid CONFIRMED booking answers 200 with the cancelled booking and the refund REFUND_PENDING, the seat free | Fixture `seedFlight()` opening a flight: `401` vs `200` |
| 19 | another account's lapsed hold is 404 on DELETE; the owner 1 ms before the deadline still cancels with 200 | Fixture `seedFlight()` creating a flight: `404` vs `201` |
| 27 | a CONFIRMED booking, or a hold with 60 s or less left, is 409 BOOKING_NOT_PAYABLE without a charge | Payment response: `201` vs `409` |

These occurred in [bookings.api.test.ts](../../api/tests/bookings.api.test.ts). Do not attribute
them to the simulator cancellation, JWT expiry, shared state or a port collision without further
evidence. A separate maintenance investigation must capture the response body and request context
at the failing request, establish the cause and verify the fix with repeated unmodified suite runs.

**Interpretation:** the historical flight-test hang was not reproduced in 30 runs; its cause is
still unknown. This does not establish that the hang is fixed. It also does not establish a green
baseline: cancellations count as unsuccessful runs even when `fail` is zero.

**Pause & Think:** with an assumed independent false-failure probability of 2% per run, 20 runs
have probability `1 - 0.98^20 = 33.24%` of at least one false failure. That hypothetical calculation
is separate from today's observations (four cancellations in every run and three assertion failures).

## Step 0 checkpoint and maintenance follow-ups

- [x] Concurrent migration configuration, rollback SQL, recovery gap and live index validity checked.
- [x] Manifest audit order, failure behavior and chosen policy confirmed.
- [x] Thirty full unit-suite runs measured, with the historical hang distinguished from new findings.
- [ ] Before phase E: handle interrupted concurrent-index migration recovery and rollback execution.
- [ ] Before phase E: fix simulator cancellation and establish the booking API failure cause in small,
  separate maintenance commits, then remeasure the suite.

Step 0's investigation is complete; the issues above are not fixed. No phase E refactor is ready
to start on this test baseline. The retrospective below does not resolve those maintenance items.

## Step 1 — Phase D retrospective (Days 44–53)

This follows [Day 42, Step 6](DAY-42.md#step-6--group-b-retrospective-day-31--day-42): what went
right, surprises, and what to change next time, with two additions: disproved expectations and
lessons recorded as rules. Sources are the day logs and the primary English learning notes.
Measurements below are historical results, not new test runs during Step 1. The Day 54 Step 0
measurement above supersedes any claim that today's unit baseline is green.

### 1. What went right?

- **Guarded migration stages preserved human decisions ([Day 46][D46], [Day 47][D47]).**
  Day 46 committed expand/backfill, then refused contract on flights with unknown airports or no
  aircraft; after a human fixed them, contract ran. Day 47 likewise refused inconsistent seat
  backfills before dropping `available_seats`. This reused Day 35's separation of preparation and
  cutover. These were staged dev migrations, not evidence of a zero-downtime production rollout.
- **Tests were demonstrated against the bug they protect ([Day 44][D44], [Day 48B][D48B]).**
  Removing scope from the cancel follow-up read failed two PostgreSQL contract cases. For release
  ordering, a gate exposed what the first test missed: reverse order deadlocked 5/5; the real
  cancel and sweep each avoided it in 5/5. A green test gained meaning from its failing control.
- **Failure was contained at a deliberate transaction boundary ([Day 48B][D48B]).** In expiry
  test F, audit failure on the third record preserved the first batch and rolled back the second
  batch's status, seats and outbox together. The next run finished it. The unit of rollback was a
  batch, not the entire job.
- **Money recovery was tested at stopping points ([Day 49B][D49B], [Day 49C][D49C]).** A 1-second
  gateway call inside a transaction made cancellation wait 908–922 ms; three phases kept it at
  2–11 ms. Fault injection then covered an abandoned phase 1, timeout before charge, lost reply,
  pending refund and failed refunds, checking the provider ledger against the database. The
  no-lease control produced 30 duplicate calls; the real claim produced none in that experiment.
- **One global invariant function joined previously separate proofs ([Day 50][D50]).** Ten
  tests checked a clean world and deliberately corrupted worlds. Making the helper always report
  a violation failed 27 of 29 tests in the three earlier race files; two were controls. This is
  stronger evidence of coverage than merely counting calls to the helper.
- **Independent oracles and workload measurements challenged plausible code ([Day 51][D51],
  [Day 53][D53]).** Search compared 500 queries across 50 seeded worlds with an oracle importing
  nothing from `src/`. Reports added 30 seeded worlds, inventory comparisons, paging through ties
  and a gated snapshot control. Day 53 also measured each meaningful read on 3.88 million seat rows:
  every reported adapter median was below 12 ms, with one client and a warm cache. This supplies
  evidence for the next phase without claiming an HTTP latency or concurrent-load guarantee.

### 2. What was surprising?

- **A database constraint can preserve the invariant through an unexpected error
  ([Day 46][D46]).** Concurrent exclusion inserts returned `40P01`, rather than only `23P01`,
  in 2/8 race runs. Replacing a sleep with a barrier did not remove the error. Mapping that
  particular insert's deadlock required understanding its transaction position, not a blanket
  mapping of every deadlock to an availability refusal.
- **Waiting and optimistic refusal were different phenomena ([Day 47][D47], [Day 48A][D48A]).**
  Removing only `SKIP LOCKED` still created 20/20 bookings; the cost was a queue. The no-row-lock
  OCC control produced 15–16 false sold-outs out of 20 in each of 10 runs. The original explanation
  had attached the failure to the wrong mechanism.
- **A passing race test can depend on the execution plan ([Day 48A][D48A], [Day 48B][D48B]).**
  Removing `ORDER BY` survived because plan or physical order still happened to order the seats.
  Explicit request order or reversed release order exposed the deadlock. A surviving mutation was
  a documented coverage limit, not permission to remove the ordering.
- **The right value did not prove the lock was taken ([Day 49A][D49A]).** An unread plain-SELECT
  CTE containing `FOR SHARE` took no lock, while another subquery returned the correct price.
  Even the mixed-price race stayed green without the lock: one statement already had one snapshot.
  Only the tests requiring one writer to wait proved the intended ordering.
- **Equivalent JSON was not an identical replay ([Day 49B][D49B]).** `jsonb` reordered response
  keys. The fake and `deepEqual` passed; the real HTTP replay differed byte for byte. Storage
  changed to `json`, and the contract compared serialized JSON.
- **Waiting for a row did not refresh the statement's other reads ([Day 50][D50]).** A cancel
  waited for a seat change, then released the old seat from its original snapshot and left the
  new seat booked for a cancelled booking. A separate conditional pre-lock fixed it; an
  unconditional pre-lock first changed expiry's behavior. [Day 51][D51] then tested the stable-seat
  invariant on which confirm and expiry still rely.
- **Shorter locks did not imply a shorter whole operation ([Day 52][D52]).** With 100 paid
  bookings, the cascade held the flight row for 3.2–8.2 ms instead of 535.6–601.2 ms, while total
  time was 0.60–1.23 s versus 0.54–0.60 s. A new compatible share lock also overtook a queued
  flight cancel. The measured benefit was shorter lock ownership; a stream of holds can delay cancel.
- **Read-only data could be individually valid but jointly inconsistent ([Day 53][D53]).** The
  READ COMMITTED manifest control showed 3 booked seats above 1 passenger; REPEATABLE READ showed
  3 and 3. Write-side invariants alone could not detect an inconsistent report response.

### 3. If starting again, what would change?

| Category | Day and evidence | What to do earlier |
|---|---|---|
| Could have known sooner | [Day 49B][D49B] lost dev rows to integration `TRUNCATE`; the running dev expiry job also changed test data | Create a separate guarded test database before adding destructive integration fixtures, rather than waiting until [Day 49C][D49C]; apply the same rule to identity, as [Day 50][D50] did |
| Could have known sooner | [Day 48A][D48A] and [Day 49C][D49C] had concurrent integration runs truncating each other's fixtures | Serialize complete suite invocations against one test database; per-file `--test-concurrency=1` does not serialize separate processes |
| Could have known sooner | [Day 48B][D48B] found unordered release while planning expiry; [Day 52][D52] later proved the cross-resource cycle | Write the lock-order table when introducing multi-seat writes, then review every new writer against it before implementation |
| Could have known sooner | [Day 49B][D49B] replay bytes changed; [Day 53][D53] an assertion failure left a gate transaction open | Define response equivalence before choosing storage, and make race-test cleanup release gates and close transactions even when an assertion fails |
| Hard to predict without a focused experiment | [Day 46][D46] exclusion-constraint deadlock after replacing sleeps | Retain real-PostgreSQL races and a deterministic reproduction; do not assume every intermittent failure is a timing defect in the test |
| Hard to predict without a focused experiment | [Day 47][D47] `LockRows` rechecked candidates below `Limit`; [Day 49A][D49A] an unused CTE took no lock | Keep controls that separate waiting, snapshot consistency and actual lock ownership; inspect plans when observations contradict the explanation |
| Hard to predict without a focused experiment | [Day 50][D50] cancel's stale snapshot; [Day 52][D52] share locks overtaking the queued cancel | Force both interleavings with gates and inspect the final database; use the resulting invariant or pre-lock requirement in later changes |

"Hard to predict" describes what this learning history needed to discover; it does not mean the
database behavior is undocumented or unknowable. The response-storage and cleanup problems had
contracts that could have been checked earlier, even though their exact failure was surprising.

### 4. Expectations disproved by evidence

The first column identifies a working expectation, not a quotation attributed to the student.
P2 was explicitly recorded as the brief's prediction. The others are assumptions embodied in a
validation approach, implementation or test, and the logs record their counterexample.

| ID | Day | Working expectation | Observation that disproved it | Revised conclusion |
|---|---|---|---|---|
| P1 | [Day 45][D45] | Formatter acceptance alone establishes the required IANA zone format; the supported list accepts our intended names | This Node accepted `+07:00` and `EST`; its canonical list omitted `Asia/Ho_Chi_Minh` | Validate the required shape plus formatter acceptance on write; preserve the accepted input |
| P2 | [Day 47][D47], [Day 48A][D48A] | Removing `SKIP LOCKED` produces false sold-outs | Plain `FOR UPDATE`: 20 created, 0 false sold-outs; no-row-lock OCC: 15–16 false sold-outs per 20, across 10 runs | `SKIP LOCKED` avoids queues in this query; the demonstrated false-refusal mechanism was OCC |
| P3 | [Day 48A][D48A], [Day 48B][D48B] | Removing explicit lock ordering will make the existing race test red | Chosen-seat mutation survived 3/3 runs; release mutation also survived under the observed physical order | Tests cover interleavings and plans they exercise; preserve the explicit order and record the surviving mutation |
| P4 | [Day 49A][D49A] | Declaring a share-lock CTE, or proving unmixed prices, proves fare locking | An unused CTE did not execute; the unmixed-price race passed without the lock; blocking tests B1/B2 caught the mutation | Read the locking CTE in the actual query and prove blocking separately from snapshot consistency |
| P5 | [Day 49B][D49B] | `jsonb` plus structural equality preserves the replay contract | HTTP replay changed key order while `deepEqual` passed | Exact replay needs storage and assertions that preserve the required serialized representation |
| P6 | [Day 50][D50] | Once cancel waits for a changed booking row, its one-statement release finds that booking's current seats | The forced control left the new seat `BOOKED` on a `CANCELLED` booking | Waiting does not refresh the whole statement snapshot; acquire the conditional pre-lock in an earlier statement |

**Earlier calibration, outside phase D:** [Day 36](DAY-36.md#biggest-catch-1-the-port-had-to-become-async-and-that-broke-a-hidden-invariant)
disproved the plan to keep a synchronous port unchanged under a PostgreSQL adapter. Making the
runner async also removed SQLite's accidental uninterrupted execution and required explicit
serialization. This is useful context, but is not a seventh phase D finding or a newly originated
phase D rule.

**What this implies for E:** six documented counterexamples are a useful calibration set, not a
failure rate: the logs contain neither a denominator of all predictions nor equal investigation
effort for each. A plausible statement such as "a pipeline removes duplication safely" still needs
a before/after observation. Structural claims need their own measurements, just as lock claims did.

### 5. Lessons that became rules, and gaps still to record

**Counting method:** one row per distinct actionable rule already present in `CLAUDE.md` or a
primary English file directly under `docs/learnings/`, backed by a phase D incident, failing
mutation, controlled counterexample or fault injection. Multiple mentions and Vietnamese summaries
count once. This counts **18 evidence-backed rules**, not Markdown bullets and not 18 claims of
historical invention. Earlier general practices such as async ports, outbox, contract tests and
test-count reconciliation are excluded unless the row identifies a distinct phase D requirement.
R12 is explicit in `CLAUDE.md`; the other 17 rows cite learning notes.

| ID | Existing actionable rule | Phase D evidence | Existing rule location |
|---|---|---|---|
| R01 | Scope every lookup in an authorized flow, including the read that chooses an error | [Day 44][D44]: unscoped follow-up mutations leaked another account's booking | [Object authorization][authorization-note], section 2 |
| R02 | Validate zone names on write using the required shape and formatter; preserve accepted names without read-time validation | [Day 45][D45]: canonical aliases and formatter acceptance contradicted both naive validators | [Reference data][reference-note], section 2 |
| R03 | Map exclusion-insert `40P01` only in the transaction context that justifies an availability refusal | [Day 46][D46]: 2/8 races deadlocked instead of returning `23P01` | [Exclusion constraints][exclusion-note], Gotchas |
| R04 | A failed multi-seat hold must write nothing even when its caller commits | [Day 48A][D48A]: removing the verdict broke the half-commit probe; the deferred FK changed refusal into a failed commit | [All-or-nothing holds][hold-note], verdict and deferred-FK sections |
| R05 | Every multi-seat writer must acquire locks in the same explicit global order | [Day 48A][D48A], [Day 48B][D48B], [Day 50][D50]: request-order, reverse-release and own-seat-first controls deadlocked | [All-or-nothing holds][hold-note]; [Expiry][expiry-note], release section |
| R06 | Handle an expected reference collision with `ON CONFLICT`, keeping the enclosing transaction usable for retry | [Day 48A][D48A]: plain-INSERT mutation failed with `23505` | [All-or-nothing holds][hold-note], Gotchas |
| R07 | Await in-flight jobs before closing infrastructure | [Day 48B][D48B]: non-awaiting-stop mutation failed the scheduler test; the blocked test had to release its run before stop | [Expiry][expiry-note], Gotchas |
| R08 | Read the fare-locking CTE in the statement that holds and prices the seats | [Day 49A][D49A]: unread-CTE mutation returned prices without locking; B1/B2 failed | [Price snapshots][money-note], share-lock section |
| R09 | Keep gateway calls outside database transactions | [Day 49B][D49B]: the one-transaction control blocked cancel and made expiry skip | [Payments][payments-note], three phases |
| R10 | Commit refund intent before attempting the external refund | [Day 49C][D49C]: stopping after `REFUND_PENDING` left recoverable work that a new run completed | [Payments][payments-note], compensation and fault injection |
| R11 | Preserve serialized response order when exact idempotent replay is required | [Day 49B][D49B]: real replay differed despite structural equality | [Payments][payments-note], `jsonb` Gotcha |
| R12 | Run destructive integration fixtures only on a guarded `_test` database | [Day 49B][D49B]: dev data lost and dev expiry interfered; [Day 49C][D49C], [Day 50][D50]: guards added and challenged | [CLAUDE.md](../../CLAUDE.md#testing-conventions) |
| R13 | Preserve an unknown gateway outcome as `PROCESSING` with its key in progress | [Day 49C][D49C]: timeout/lost-reply injections and unknown-to-FAILED mutation | [Payments][payments-note], unknown outcome |
| R14 | Use a lease when claimed work continues after the claim transaction commits | [Day 49C][D49C]: no-lease control made 30 duplicate gateway calls, real claim 0 | [Payments][payments-note], `next_attempt_at` |
| R15 | For a lock-waiting statement that reads a changing row set, use a separate conditional pre-lock or a tested stable-set invariant | [Day 50][D50], [Day 51][D51]: cancel left a new seat booked; the HELD-seat-move control broke confirm | [All-or-nothing holds][hold-note], Days 50–51 |
| R16 | Prove each global invariant on deliberately broken data and apply the shared checker to races | [Day 50][D50]: corruption probes; forced-violation helper failed 27/29 earlier race tests | [All-or-nothing holds][hold-note], Day 50 |
| R17 | Compare complex reads with an independent oracle and preserve the failing seed | [Day 51][D51]: UTC-date mutation failed seed 1000; cross-class availability mutation failed seed 1017 without a seed in the original error | [Search][search-note], differential testing |
| R18 | Give a multi-statement report one consistent snapshot and bound its size | [Day 53][D53]: READ COMMITTED control returned 3 booked above 1 passenger; REPEATABLE READ returned 3/3 | [Reports][reports-note], section 1 |

**Not yet explicit in those standing-rule locations:**

| Gap | Incident source | Proposed rule to promote before phase E |
|---|---|---|
| Separate integration invocations can still destroy each other's fixtures | [Day 48A][D48A], [Day 49C][D49C]; the latter's overlapping runs returned 184/199 and 185/199, versus 199/199 alone | One integration-suite process at a time per shared database, or a separate database per invocation; the `_test` guard and file concurrency flag alone do not provide that isolation |
| A failed assertion can leave a race gate and transaction open | [Day 53][D53]: C1 failed before releasing its gate; the next `TRUNCATE` waited | Release gates and rollback/release connections in unconditional cleanup; bound waits; process timeouts are a last safeguard |
| Non-reproduction and added timeouts can be mistaken for a repair | [Day 50][D50], [Day 51][D51], [Day 53][D53]; Day 54 Step 0 now has 0/30 flight hangs but 0/30 green suites | Record every run's exit code, fail/cancelled counts and named failure; keep "not reproduced", "cause found" and "fix verified" as separate conclusions |

The first two gaps are recorded in day logs, not absent from project history. This Step 1 records
the missing standing rules here; it does not claim they have been added to `CLAUDE.md` or learning
notes. Concurrent-index recovery already has an INVALID-index warning in [the reports note][reports-note],
but Step 0 found its full recovery and rollback procedure incomplete. That is a maintenance gap,
not a nineteenth completed rule or a problem fixed by this retrospective.

### Pause & Think — How will we measure a better structure?

The [Day 47][D47], [Day 49A][D49A] and [Day 50][D50] counterexamples show why the claim needs a
specific observation. Candidate structural measures for phase E are:

- **Change spread:** compare the number of top-level `api/src` directories and files touched by
  comparable feature changes before and after organization changes. Exclude pure file moves from
  any claim about later feature-edit locality. Fewer directory names alone can be gamed.
- **Repeated orchestration:** count distinct transaction/audit implementations that are genuinely
  interchangeable, alongside explicit exceptions, after inspecting their semantics. Moving code
  into more handlers is not by itself a reduction in repetition.
- **Navigation and registration effort:** on a named route, record the steps from request to
  handler and dependencies, and the manual wiring changes needed for a new handler. Dispatch can
  add indirection even when it reduces route wiring.
- **Feedback cost:** compare test execution and diagnostic effort for a representative change,
  while separately checking unchanged responses, database invariants and events.

These are measurement questions, not findings or accepted thresholds. The historical directory
counts, use-case classification, Composition Root count and test timings belong to Step 2; pattern
choices and success/stop thresholds belong to Steps 3–4. None were measured or decided here.

## Step 1 checkpoint

- [x] Five retrospective sections, each tied to specific days and evidence.
- [x] Changes for next time separated into earlier knowable gaps and experiment-dependent findings.
- [x] Six phase D counterexamples, with Day 36 explicitly outside the phase D count.
- [x] Eighteen existing rules counted with a reproducible scope and source per row; three standing-rule gaps identified.
- [x] Structural measurement questions recorded without advancing to Step 2.

No product code or tests changed, and no test suite was rerun for this documentation step.
The Step 0 maintenance issues remain open before any phase E refactor. Step 2 follows below.

## Step 2 — Expanded evidence tables

All source inspection and git counts use the unchanged Day 53 code at `5195ea7`. This step records
eligibility and costs, not a mediator implementation or the pattern decisions reserved for Step 3.

### a. Inspect the 11 write-side units individually

**Method:** start with the eleven names in [Day 53's evidence table][D53], read each complete
implementation, then follow its repository calls, transaction context, lock statements and result
mapping. Count logical database transactions on an executed path, not the number of occurrences
of `transactionRunner.run` in a file. Adapters which join an active transaction do not add another
transaction. Validation and early refusal can mean that no transaction starts.

The original eleven mix levels of abstraction: `CancelBookingInTransaction` is a caller-owned
core, `SettlePayment` has two methods, `ExpireHolds` is an entire run, and `recordRefund` is a
private helper inside reconciliation. Consequently, eleven rows are not eleven HTTP commands or
eleven independently registered handlers.

For this conservative screening:

- **S — simple transaction candidate:** one atomic operation can use the existing
  commit-on-normal-return / rollback-on-throw policy, with no database I/O outside that operation
  and no separate caller-owned transaction entry point. Validation and clock/ID preparation stay
  at their existing boundary. This still requires moving ownership of the existing transaction;
  it is not permission to wrap a use case that already opens one.
- **M — preserve a specific boundary or entry point:** the transaction itself may use the same
  primitive, but blindly wrapping the whole current function would move reads across the boundary,
  nest another owner's transaction, conflate methods with different result policies, or mistake
  an embedded helper for the whole workflow. M does not necessarily require a custom transaction
  algorithm; some cases only need an explicit inner-operation adapter.
- **X — unsuitable for one transaction around the whole run:** preserve several independent
  commits. An individual inner batch may still be a future candidate.

"Failure after a write" below means an intended business refusal after a successful state change,
not a zero-row conditional update or a failed first insert. Unexpected exceptions still roll back.
The external-call column concerns the gateway, not the database ports themselves.

| Write-side unit and source | Transactions on the relevant path | Gateway call? | Separate lock statement before mutation? | Business failure after a successful write? | Audit / outbox on that path | Screen |
|---|---|---|---|---|---|---|
| [CreateBooking][create-booking-src] | 1 after validation | No | No separate pre-lock; candidate/fare locking is inside the hold statement | No: a refused hold writes nothing; reference exhaustion throws and rolls the hold back | 1 `BOOKING_CREATED` + 1 `booking-held` | S |
| [CancelBooking / shared core][cancel-booking-src] | Core opens 0; owner wrapper or cascade caller owns 1 | No; only records refund intent | **Yes:** conditional flight/booking pre-lock, then the cancellation statement | No: refusal precedes writes; missing read-back after cancellation throws | 1 booking audit + optional payment audit; 1 `booking-cancelled` | M: keep core caller-owned; do not open another transaction when cascade invokes it |
| [ExpireHolds][expire-holds-src] | 1 per batch, up to 20, including the final short/empty batch | No | No separate statement: claim, release and updates are CTEs in one statement | No refusal union; an audit/outbox exception rolls back this batch, earlier batches remain | 1 audit + 1 event **per expired booking**, zero for an empty batch | X for the whole run |
| [CreateFlight][create-flight-src] | 1 for persistence; airport/aircraft reads precede it | No | No separate pre-lock; insert enforces exclusion, then copies seats/fares | No prior successful write on a refusal: the first insert can fail or be rejected; later unexpected failures throw | 1 `FLIGHT_CREATED` + 1 `flight-created` | M: retain pre-reads and the first-write assumption behind `40P01` mapping |
| [SettlePayment][settle-payment-src] | 1 per `charged()` **or** `declined()` call, not two per call | No inside settlement; caller already contacted the gateway | No separate pre-lock; confirm's statement takes the flight share lock and updates booking/seats | **Yes, deliberately:** declined writes FAILED + audit + stored 402; lost confirmation writes REFUND_PENDING + audit + stored 409 | 1 audit per path; `booking-confirmed` only on confirmed success; response and key committed together | M: preserve two entry points and commit the recorded business rejection |
| [RegisterAirport][register-airport-src] | 1 after validation/preparation | No | No | No: duplicate is a rejected first insert | 1 `AIRPORT_REGISTERED`; no event | S |
| [RegisterAircraft][register-aircraft-src] | 1; adapter joins it for aircraft + seats | No | No | No: duplicate is a rejected aircraft insert; layout insert errors throw | 1 `AIRCRAFT_REGISTERED`; no event | S |
| [OpenFlight][open-flight-src] | 1 for CAS + audit; flight read/lifecycle decision precede it | No | No separate pre-lock; conditional UPDATE is the arbiter | No: stale/missing status means no successful change | 1 `FLIGHT_OPENED`; no event | M: preserve pre-read, captured clock and CAS boundary |
| [CancelFlight][cancel-flight-src] | 1 for CAS + audit; initial flight read before it, live-booking count **after commit** | No | No separate pre-lock; UPDATE locks only the flight | No business refusal after a successful change; post-commit count can still throw without undoing the committed cancel | 1 `FLIGHT_CANCELLED` on transition; already-cancelled success adds no audit; no event | M: retain post-commit count and retry semantics |
| [ChangeSeat][change-seat-src] | 1 | No | **Yes:** lock flight/booking, inspect passenger, lock both seats in global order, decide, then mutate | No: refusals precede the swap; missing read-back after it throws | 1 `BOOKING_SEAT_CHANGED` when changed; 0 when unchanged; no event | S, preserving the repository's separate lock statements verbatim |
| [`recordRefund` inside reconciliation][reconcile-payments-src] | 1 per recorded refund outcome; excludes claim, gateway and retry scheduling | No inside helper; refund happens **before** this helper | No separate pre-lock; source-state conditional UPDATE throws if it loses | No returned business-refusal union; `REFUND_FAILED` is an intended recorded terminal state, not an instruction to roll back | 1 `PAYMENT_REFUNDED` or `PAYMENT_REFUND_FAILED`; no event | M: only this private recording phase is eligible, not the surrounding reconciliation run |

**Screening result: 4 S, 6 M, 1 X.** These are categories under the stated conservative boundary
definition, not measured productivity gains. Of the eleven, ten describe a single atomic operation
or single settlement method once the boundary is isolated; `ExpireHolds` instead owns a loop of
transactions. Classifying six as M does not mean six different transaction implementations are
needed. It says the current transaction boundary must first be exposed and preserved explicitly.

**Literal unchanged-code check:** adding an outer `transactionRunner.run()` while leaving the
existing calls in place is safe for **0/11** units. The [Postgres runner][transaction-runner-src]
throws `NestedTransactionError` for nesting. The shared cancel core already expects an active
caller transaction; the expiry run would nest its batch transactions. A migration must transfer
transaction ownership or leave it inside the use case.

**What is shared, and what is not:** all eleven use the `AuditRecordInput` envelope, but not one
interchangeable audit rule. Actors may be accounts or systems; an unchanged seat produces no
audit, a paid cancel produces two, expiry produces one per booking, and settlement must record
some rejections. Five rows have at least one outbox path, matching Day 53's structural count;
six have no event. Even in those five, one event per dispatch is false for expiry and settlement.
The existing `AuditRecorder` and `OutboxRepository` already centralize persistence; payload,
cardinality and business timing remain specific to the operation.

Two important operations outside the eleven make the limits clearer:

- [PayForBooking][pay-booking-src] has one phase-1 transaction; a charge/decline takes a second
  settlement transaction, while an unknown answer or early return takes no phase 3. The gateway
  stays **between** them. After claiming a key, phase 1 can deliberately store a 404/409 response,
  or release the key on amount mismatch/payment-in-progress. It cannot have one transaction around
  the request, and HTTP failure does not by itself specify rollback.
- [GetFlightManifest](../../api/src/reports/get-flight-manifest.ts) is named as a query but owns
  two transactions: a read-only snapshot, then a write transaction for audit before response. It
  rejects nesting in the report adapter. A command/query label alone cannot select its policy.

This establishes why both "commit every normally returned value" and "roll back every business
failure" need operation-level justification. The former is safe for today's failed holds because
they write nothing; the latter would erase intended payment rejection records. Step 3 will choose
the policy and scope; no common transaction or audit behavior was implemented here.

### b. Compare the four SKIP LOCKED jobs

**Method:** read each job's delegated use case and the actual PostgreSQL claim, then read its
production limits in `bootstrap/application.ts`. The scheduler wrappers mainly log counters; the
transaction and lease semantics live in the delegated operations, not in the wrappers.

| Job / implementation | Claim and production limit | Transactions and processing | Lease / gateway | Completion and recovery difference |
|---|---|---|---|---|
| Hold expiry / [ExpireHolds][expire-holds-src] | HELD and deadline <= captured `now`; ordered by deadline/id; 50 per batch, max 20 batches; every 60 s | One transaction contains the claim, state change, ordered seat release, audit and outbox for the whole batch; max 20 explicit transactions/run | No lease; no gateway; locks stay held through the batch's writes | Stop on a short batch; one `now` per run; failed batch rolls back, earlier committed batches survive |
| Payment reconciliation / [ReconcilePayments][reconcile-payments-src] | PROCESSING/REFUND_PENDING due by `next_attempt_at`; 20 per batch, max 5 batches; every 30 s | Short claim transaction commits first, then up to 20 gateway calls concurrently, then separate settlement/refund-record transactions; unknown/retry paths use a standalone reschedule UPDATE | **Lease required:** advance `next_attempt_at` and increment attempts in claim; gateway outside all transactions | A failing item is logged and other items proceed; claim clock read per batch; retry/backoff and REFUND_FAILED differ by payment state |
| Idempotency cleanup / [CleanupIdempotencyKeys][cleanup-keys-src] | COMPLETED and created strictly before captured 24 h cutoff; 500 per batch, max 20; hourly | One claim/delete statement per short transaction; max 20 explicit transactions/run | No lease; no gateway; selected rows are deleted before transaction ends | Stop on a short batch; IN_PROGRESS keys never removed, even when old; no audit/outbox |
| Flight cancellation cascade / [CascadeFlightCancellations][cascade-src] | One live booking on a pending cancelled flight, ordered by flight/id; max 500 cancelled bookings/run; every 30 s | Claim + shared cancel core in one transaction **per booking**, then repeat; on an early empty claim run a separate completion-marker UPDATE | No lease; no gateway; refund intent only, actual refund belongs to reconciliation | Early stop after N cancellations: N+1 explicit claim transactions plus a standalone completion UPDATE; at the 500 cap: 500 explicit transactions and no completion update in that run |

All four have a finite claim limit and `SKIP LOCKED`; all need short locks and resumable work. But
only three use multi-item batches, only one continues work outside the claim transaction, only
one needs a lease, and only one uses concurrent external calls. Reconciliation can have one claim
plus up to twenty outcome transactions per batch; there is no common "one transaction per job".

The shared loop counters and backlog logging are a plausible small extraction. A generic worker
owning claim, transaction, concurrency and retries has insufficient evidence here: changing
reconciliation to sequential calls could outlive its lease, while committing expiry's claim before
processing would remove the locks that currently provide its ownership. A mediator dispatches
an operation; worker scheduling and claim ownership are separate responsibilities. Treat a batch
worker as a separate candidate, with its own evidence, rather than counting it as a mediator benefit.
The final inclusion/exclusion decision remains for Step 3.

### c. How widely did phase D commits touch api/src?

**Method:** enumerate every commit after Day 43 (`9949235`) through Day 53 (`5195ea7`), in order.
There are 14 commits: thirteen that change `api/src` and one Vietnamese-documentation-only commit.
For each, run:

```sh
git rev-list --reverse 9949235..5195ea7
git diff --name-only --no-renames <commit>^ <commit> -- api/src/
```

Remove `api/src/`, then count distinct first path components **only for paths containing `/`**.
Root-level files such as `app.ts` are reported separately; they are not falsely counted as
directories. A supplementary scope count adds one `(root files)` bucket if any such file changed.
The [CSV](evidence/day-54-step-2-git-spread.csv) stores each full commit id, every directory,
root-level filename, and changed-source-file count. The docs-only commit is retained explicitly.

| Day | Commit | Distinct directories | Directory names | Root-level files changed |
|---|---|---:|---|---:|
| 44 | `6ffc661` | 6 | audit, auth, bookings, bootstrap, flights, postgres | 4 |
| 45 | `9376409` | 8 | aircraft, airports, audit, auth, bookings, bootstrap, flights, postgres | 3 |
| 46 | `b993cdb` | 7 | aircraft, airports, audit, bookings, bootstrap, flights, postgres | 3 |
| 47 | `12655db` | 4 | bookings, bootstrap, flights, postgres | 3 |
| 48A | `89b76d8` | 4 | bookings, bootstrap, flights, postgres | 2 |
| Between 48A and 48B: Vietnamese docs | `f85a428` | 0 | none | 0 |
| 48B | `f257db9` | 5 | audit, bookings, bootstrap, jobs, postgres | 1 |
| 49A | `a007d5b` | 5 | aircraft, bookings, flights, money, postgres | 1 |
| 49B | `9518fd4` | 6 | audit, bookings, bootstrap, idempotency, payments, postgres | 3 |
| 49C | `824f19b` | 6 | audit, bootstrap, idempotency, jobs, payments, postgres | 2 |
| 50 | `1185efd` | 4 | audit, bookings, bootstrap, payments | 3 |
| 51 | `bfde5ba` | 5 | bookings, bootstrap, flights, payments, postgres | 2 |
| 52 | `2cc10af` | 6 | audit, bookings, bootstrap, flights, jobs, postgres | 2 |
| 53 | `5195ea7` | 8 | audit, bookings, bootstrap, flights, jobs, payments, postgres, reports | 2 |

Across **all 14 commits**, mean = **74/14 = 5.286 directories**, maximum = **8**. Across the
**13 commits touching code**, mean = **74/13 = 5.692**, maximum = **8**. Including one root-files
scope gives means **6.214** and **6.692**, respectively, and a maximum of **9**.

`bootstrap/`, `postgres/` and `app.ts` were each touched in **12/13** code commits; `index.ts` in
10/13. These repeated connection points are more specific evidence than the mean alone. Feature
folders already exist (`flights`, `bookings`, `payments`, `airports`, `aircraft`, `reports`) and keep
their PostgreSQL adapters beneath them. Therefore the repository already has substantial feature
grouping; it is not a conventional collection of global controllers/services/repositories folders.

The count measures spread of **commits**, not isolated user stories. Day 53, for example, includes
Day 52 fixes as well as reports. Cross-aggregate rules, migrations and deliberate central wiring
also require real cross-folder changes. These numbers support examining route/wiring locality;
they do not show that merely moving files will reduce future feature changes to one directory.

### d. Composition Root size and manual wiring

**Method:** count physical lines with `wc -l api/src/bootstrap/application.ts`, then use the
installed TypeScript parser to traverse `createApplication`'s body. Count call expressions whose
callee is `createX`, the publisher connector separately, `jobScheduler.register` separately, and
properties explicitly supplied in their object-literal arguments. The AST avoids counting imports,
type declarations, comments or function-name mentions as registrations.

The [JSON evidence](evidence/day-54-step-2-composition.json) includes all call-site line numbers
and supplied property names, so the counts can be audited without relying on a grep total.

| Composition measurement | Count | Meaning / counting limit |
|---|---:|---|
| Whole file, physical lines | **521** | Includes imports, types, comments and blank lines |
| Nonblank physical lines | 496 | Still includes comments and types; not executable-LOC count |
| `createApplication` declaration through closing brace | 334 | Includes its body, signature, comments and blank lines |
| Manual `createX(...)` factory call sites | **47** | 16 infrastructure/support factories + 25 use-case/core/orchestration factories + 6 job factories |
| Publisher connector call site | 1 | `connectPublisherWithRetry`, conditional on an injected publisher being absent |
| Literal DI-container registrations | 0 | The code currently wires factories directly; it has no DI registry |
| Explicit scheduler registrations | **6** | Actual `jobScheduler.register(...)` statements; their six job factory calls are already in the 47 above |
| Properties supplied in construction object literals | 165 | Includes collaborators, callbacks and configuration values; not 165 distinct services |
| Repeated `getCurrentTime` / `transactionRunner` supplies | 21 / 14 | Distinct property occurrences at wiring sites, not distinct clocks or transaction runners |
| Repeated `auditRecorder` / `generateAuditId` supplies | 13 / 13 | Shows repeated manual wiring; does not mean thirteen identical audit policies |

For the requested "manual registrations" metric, the present equivalent is **47 factory wiring
sites plus 1 publisher connector**, not 47 container registrations. The 25 application-level
factory calls include 20 operations exposed on `Application`, four internal run orchestrators,
and one nested shared cancel-core construction. `SettlePayment` is constructed inside payment
use cases, not at this root, and is not added to this count.

There is measurable wiring repetition. The current graph is also explicit and factory calls
type-check their dependency objects. Size alone does not prove that a container removes the work:
tokens, lifetimes and factory registrations would still need a design, and a mediator registry
would add wiring that does not exist yet. These are inputs for the Step 3 tsyringe assessment,
not an adoption decision or a projected post-mediator count.

### e. Measure the feedback loop

**Method:** use `time.monotonic()` around each npm process and save exit code, test counts and
duration. Reuse the 30 full API unit runs from Step 0: the source/dependency baseline has not
changed, so no additional unit repetition was needed. Measure **one** full integration run after
checking no other integration runner was active. Both used Node **v22.23.5**, existing npm scripts
and the spec reporter; no implementation, test, timeout or concurrency settings were changed.

```sh
npm test --workspace=@booking-flight-system/api
npm run test:integration --workspace=@booking-flight-system/api
```

The integration script sets `BOOKING_POSTGRES_DB=booking_test`, preloads the `_test` guard, runs
test files with concurrency 1, and retains the existing 120-second test timeout and force-exit
option. It was run outside the sandbox after approval because process inspection and PostgreSQL
connections were blocked inside it. It resets test fixtures; it is not a read-only database check
and was not run against `booking_db`. No performance-volume seed was run.

| Suite | Samples | Process wall time | Result | Interpretation |
|---|---:|---|---|---|
| API unit/HTTP, original full command | 30, reused from Step 0 | min **4.091 s**, median **5.110 s**, max **9.109 s** | 640 discovered each time; 27 runs: 636 pass + 4 cancelled; 3 runs: 635 pass + 1 fail + 4 cancelled; **0/30 green** | Fast to finish, but not yet a passing regression gate; fix the known baseline defects before E |
| API PostgreSQL integration, full command | 1 new run | **124.043 s** including npm; reporter **123.573 s** | **309/309 pass**, 0 fail/cancelled/skipped; exit 0 | Approximately two minutes for this run; a single observation, not a median or a stability proof |

Saved summary: [test timings](evidence/day-54-step-2-test-timing.json). Unit per-run data remains
in [the Step 0 CSV](evidence/day-54-step-0-unit-runs.csv). Integration raw output is at
`/private/tmp/day54-step2-integration-20261214-133417/integration.log`; the durable JSON retains
the command, runtime, exit status, totals and timings.

Some runtime is intentional: the un-gated deadlock control took **20.587 s**, the gated
request-order deadlock control **10.382 s**, search differential coverage **9.231 s**, and the
reports differential case **6.071 s**. These observations explain part of the cost; they are not
a reason to delete safety coverage. Earlier timings from other days had different test counts
and conditions and are not a like-for-like performance comparison.

**Planning implication for later steps:** after the baseline repairs, run relevant unit tests
while editing and the full unit suite for each reviewable increment. A transaction, lock-order,
repository or shared-pipeline change needs its relevant PostgreSQL tests immediately; a moved route
also needs its HTTP checks. Budget the full integration suite at completed increments and before
accepting a refactor step, rather than after every small edit. Exact gates, response checks and
revert/stop thresholds remain Step 4 work. This step did not rerun notifier, identity or Postman.

## Step 2 checkpoint

- [x] Eleven write-side units read and classified: 4 simple candidates, 6 boundary/entry adaptations,
  1 unsuitable whole-run wrapper; direct unchanged-code wrapping is safe for none.
- [x] Four workers compared by claim, bounds, transaction scope, lease, external I/O and recovery.
- [x] All 14 phase D commits counted, with means/maxima and the docs-only/root-files distinction.
- [x] Composition Root measured: 521 lines, 47 factory sites, 1 connector, 6 scheduler registrations.
- [x] Feedback loop measured with results attached: unit median 5.110 s (baseline red), integration
  124.043 s and 309/309 green; all numbers state how and on what scope they were obtained.

Only documentation and evidence artifacts changed. Step 0 fixes remain open. The pattern assessment
follows below; success criteria, the phase E plan, ADR-012 and day close remain for Steps 4–5.

## Step 3 — Assess the seven phase E patterns

These are decisions for the later phase E plan, not implementation performed today. The Step 0
maintenance issues and failing unit baseline still block starting the refactor. The accepted
learning/portfolio goal comes from [the roadmap](../../docs/roadmap.md#goal), not an inferred new
product requirement. Technical benefits below are hypotheses to verify where no before/after
measurement exists; they are not claims of performance or maintenance improvements already achieved.

### Seven decisions, each tied to evidence

| Pattern | Supporting technical evidence | Opposing evidence / cost | Non-technical motive | Decision | Scope and evidence link |
|---|---|---|---|---|---|
| Mediator dispatch | The root constructs 25 application-level factories and exposes 20 operations. A dispatch boundary could apply a selected validation/transaction policy consistently | Routes already call small use cases; dispatch adds indirection and handler registration. The eleven write-side units are not eleven interchangeable handlers | Learn dispatch and pipelines; approach the reference architecture as stated in the roadmap | **Adopt a small in-process mediator incrementally**, with a real validation pilot; do not present dispatch alone as a demonstrated simplification | Selected routes first, eventually migrated route-facing operations; no transport, worker scheduler or event delivery. [2a](#a-inspect-the-11-write-side-units-individually), [2d](#d-composition-root-size-and-manual-wiring) |
| Pipeline behaviors | Four inspected units have the same pure-validation entry shape; four single-operation transaction candidates were identified | Six transaction entries need boundary adaptation, one is a multi-transaction run; audit count and failure semantics vary. Request logging/context already exist | Learn composing only applicable concerns | **Accept opt-in validation and narrowly opt-in transaction ownership; reject blanket transaction/audit and duplicate HTTP logging behaviors** | Start validation on RegisterAirport; transaction shortlist S only, initially the same pilot after separate ownership transfer. Detailed matrix below. [2a](#a-inspect-the-11-write-side-units-individually), [2b](#b-compare-the-four-skip-locked-jobs) |
| CQRS with a separate read model/store | Reports and search have different response shapes; seat counting could eventually justify a projection at greater volume | Day 53's meaningful adapter medians are all below 12 ms, single client/warm cache. Two dedicated read ports already serve their queries. A new projection adds consistency work to contested writes | A reference/portfolio objective exists, but does not require duplicating data to demonstrate command/query separation | **Do not add a separate read model, projection pipeline or read database in E** | Keep existing read ports, SQL and storage. Reconsider with a measured workload that the present reads cannot meet. [Day 53][D53], [2a](#a-inspect-the-11-write-side-units-individually), [2e](#e-measure-the-feedback-loop) |
| Separate command/query handlers | Existing factories already isolate operations; FlightSearch and AdminReports are two distinct read ports. The root exposes 20 route-facing operations | Wrapping existing functions in one-method classes would add ceremony; query naming does not imply no writes (manifest audits access) | Learn a consistent request/handler convention used by the reference architecture | **Separate request/handler roles while retaining factory functions and current ports** | Command/query is an operation convention; no automatic transaction, read-only or audit policy follows from the label. No new domain model or response shape. [2a](#a-inspect-the-11-write-side-units-individually), [2d](#d-composition-root-size-and-manual-wiring) |
| Vertical Slice | Thirteen code commits touched a mean 5.692 directories, max 8; app.ts, bootstrap and postgres each changed in 12/13 | Six feature folders already contain use cases and adapters. Commits span several concerns and aggregates, so directory spread is not all accidental layering | Practice feature-local organization and compare it with the reference approach | **Adopt selective slices around operations and their HTTP wiring**, building on existing feature folders | Keep shared feature ports/adapters and the cancellation core shared; do not duplicate them into every slice. Move in reviewable increments and measure later edit locality. [2c](#c-how-widely-did-phase-d-commits-touch-apisrc) |
| tsyringe | Root is 521 lines with 47 factory sites, 1 connector and repeated dependency supplies (clock 21, transaction runner 14) | Present graph is explicit and factory calls type-check dependency objects; container tokens/lifetimes still need registration and can introduce runtime failures. No reduction has been measured | Learn container registration/lifetime management and align with the documented reference direction | **Keep tsyringe late in E, after manual mediator registration**, using factories/value registrations rather than rewriting use cases as classes | Composition Root only; explicit async infrastructure startup and shutdown retained. Recount wiring before/after. Do not turn handlers/routes into service locators. [2d](#d-composition-root-size-and-manual-wiring), [2e](#e-measure-the-feedback-loop) |
| MediatrJs versus a local mediator | Current scope is an in-process typed dispatch plus a small opt-in chain; 4 S / 6 M / 1 X argues for explicit policy, and existing code is factory-based | A local core must itself preserve request/response typing, registration completeness and exception propagation; this is maintenance work, not free infrastructure. No implementation comparison has been run | Make dispatch/pipeline mechanics visible while learning; exact library parity with the reference is not a requirement | **Choose a minimal local mediator now**, rather than leave the provider choice to the first E day | No framework recreation: explicit handler registration, typed send, ordered behaviors and startup checks only. No notifications, auto-discovery, retry, transaction inference or message broker. [2a](#a-inspect-the-11-write-side-units-individually), [2d](#d-composition-root-size-and-manual-wiring) |

The separate-read-model decision uses the scoped Day 53 read timings; the 124-second integration
runtime is feedback cost, not evidence of read latency. The seven choices refine E's original
scope; Step 5 must record those differences in roadmap history and ADR-012 rather than silently
treat the old phase label as unchanged.

### Which pipeline candidates actually have a common contract?

The counts in this matrix refer to the eleven inspected write-side units, not all HTTP routes.
The extra source check here inspected existing validation and HTTP middleware; it did not run a
new benchmark or reclassify every query in the application.

| Candidate | Coverage supported by inspection | Counterexample / current implementation | Decision for E |
|---|---|---|---|
| Validation | **4/11** directly invoke a pure input validator at their entry: RegisterAirport, RegisterAircraft, CreateFlight, CreateBooking. Their outcome shape is validation_failed with ordered issues | Validators differ; CreateBooking checks malformed flight id before body validation; CreateFlight additionally resolves references outside its write transaction. ChangeSeat/payment validate at the HTTP edge | **Opt in, one pilot first:** move RegisterAirport's existing validation into its registered behavior, preserving outcome, issue order and short-circuit point. Consider the other three only with their existing precedence/preparation preserved. Do not add a second copy of validation or a new validation library |
| Logging / correlation | **No new common implementation justified** by the 11-unit table; migrated operations must preserve their existing account/system and request/event correlation rules | [HTTP observability][http-observability-src] already creates one request context, echoes both ID headers and logs request start/finish; [error middleware][http-errors-src] logs unexpected errors. Jobs may have no HTTP context and use event/system correlation | **Reuse existing middleware/context; add no generic HTTP logging or new ID-generator behavior.** Pass actor/scope explicitly as before. Do not log bodies or attach a mutable request object to singleton handlers |
| Transaction | **4/11 S candidates**, 6 boundary/entry adaptations, 1 excluded whole-run loop; unchanged double-wrapping is eligible for none | Settlement's recorded 402/409 must commit; CancelFlight has a post-commit count; payment/reconciliation span a gateway; shared cancel core and manifest reject incorrect nesting | **Default handler-owned.** Permit pipeline ownership only by server-side registration and the rules below; begin with RegisterAirport if/when its transaction ownership is transferred in a separate verified increment. Do not automatically extend to all four candidates |
| Audit / outbox | **11/11 share an audit envelope**, but **0/11 are approved for replacing their domain audit with a generic one-record-after-success behavior**; five units have an outbox path | Audit cardinality can be 0, 1, 2 or per booking; payment refusals audit; paid cancellation targets both booking/payment; manifest must audit before data is sent. Event payload and cardinality also differ | **Keep domain audit and outbox writes in their existing atomic operation.** Reuse their current ports and correlation helper; do not emit audit/events merely because a handler returned successfully |

Validation here is about reusing orchestration around existing validators. It does not move JWT,
role checks, object-access scope, payment fingerprint construction or HTTP error mapping into the
mediator. Route-facing adapters still preserve the same authorization and validation precedence.
For CreateFlight, reference resolution and its business checks remain separate from pure shape
validation; for CreateBooking, malformed-id refusal must still occur first.

The mediator's first query can establish typed dispatch with an empty behavior chain, but that
is a learning milestone, not proof of a cross-cutting benefit. The RegisterAirport pilot must
demonstrate one actual validation path without duplicate validation before expanding the pattern.
Transaction extraction is a later, separate change; adding dispatch alone keeps all present
`transactionRunner.run()` calls in their current use cases.

### Pause & Think — The transaction rule we will enforce

**Chosen rule: explicit ownership per registered operation; no global outcome-based rollback.**
Ownership is server-side registration metadata, never a field that an HTTP caller controls.
The default is **handler-owned**, meaning the mediator opens no transaction and the existing use
case/adapter remains responsible for any transaction it needs. A command name, HTTP method or
`outcome` string cannot opt a handler into transaction management.

An operation may switch to **pipeline-owned** only when all of these conditions are made explicit:

1. **Exactly one atomic database operation.** Identify the callback currently passed to the
   transaction runner and preserve its start/end. Pure validation, pre-reads, clock/ID capture and
   post-commit reads stay on the same side as today. If a full handler does not match that boundary,
   keep handler ownership or expose a deliberately separate inner operation; do not stretch the
   transaction to make it fit the framework.
2. **One owner.** Remove the old opening call only for the transferred operation. Preserve the
   nested-transaction guard. A job already owning a transaction calls the shared cancel core
   directly; it does not redispatch that core through a transaction-opening behavior.
3. **No partially written business refusal.** For the initial S candidates, every normal refusal
   must occur before any successful persistent state change. Check that on PostgreSQL while the
   surrounding transaction is allowed to commit (the Day 48A half-commit lesson). Failure after a
   partial write makes an operation ineligible until its atomic-write contract is corrected or its
   explicit local transaction policy is retained. Do not throw all expected business refusals or
   add a universal success flag merely to satisfy the mediator.
4. **Commit normal completion; roll back unexpected throws, as the existing runner does.** Do not
   infer commit/rollback from HTTP status, `outcome`, a payment's terminal state or a success tag.
   Intentionally recorded rejection/compensation paths remain handler-owned in E, with their
   existing commits. Preserve the response and idempotency key in the transaction that records
   the payment outcome.
5. **Preserve everything protected by the boundary.** Audit/outbox failure must still throw and
   roll back the business changes they accompany. Keep separate pre-lock statements, conditional
   predicates, lock order, and the first-write assumption in CreateFlight's deadlock mapping.
   A new behavior must not insert an audit write before that flight insert.
6. **Keep external work and multiple commits outside this behavior.** No gateway in a transaction;
   no transaction around an entire batch loop or several payment phases. Reconciliation's lease
   is committed before concurrent gateway calls; it is not replaced by a transaction kept open
   across them.
7. **Prove eligibility for that operation before enabling it.** Compare the appropriate HTTP
   outcomes and PostgreSQL refusal/rollback/race cases, including a committed refusal with no
   changes. On missing proof or a failed invariant, leave handler ownership in place. Step 4 will
   set the complete acceptance gates and stop/revert limits; this is the transaction admission rule.

The initial registration default therefore opens **zero automatic transactions**. Four units are
candidates, not four completed transfers. This avoids making the mediator silently responsible for
an invariant that only a particular repository statement currently guarantees.

| Operation/path | Decision required by the rule | Why blanket rollback or wrapping is wrong |
|---|---|---|
| CreateBooking refused for unavailable seats | Zero seat/booking/audit/outbox changes, even if its transaction completes normally | A returned union does not trigger rollback; the conditional hold must itself avoid partial writes |
| SettlePayment declined / charged but booking lost | Keep FAILED or REFUND_PENDING, audit and stored 402/409 committed | Rolling back on a business-failure result erases the rejection or the promise to refund |
| PayForBooking phase 1 | Keep key-claim/replay/completion/release semantics inside its own short transaction | A not-found/not-payable response can deliberately complete a key; the outer result tag is not a commit decision |
| CancelBooking and ChangeSeat | Preserve the existing ordered/pre-lock statements and caller-owned core | One outer transaction cannot repair a stale statement snapshot or a reversed lock order |
| CancelFlight | Keep remaining-booking count after the cancellation commit | An exception in that later read must not newly undo an already-committed cancellation |
| Expiry, cleanup, cascade and reconciliation | Keep per-batch/per-booking/claim/outcome transactions and the existing lease | A generic whole-run transaction removes partial progress and changes lock duration/ownership |
| Manifest query | Keep the read-only snapshot and the subsequent audit commit before response | A query label cannot mean no writes, and an outer transaction conflicts with the adapter's snapshot ownership |

### Boundaries of the selected implementation and container

The local mediator is limited to **explicit typed request/response pairing, one handler per
registered request kind, and an ordered opt-in behavior chain**. Registration must detect missing
or duplicate handlers before serving requests. Wrong request/response combinations must be rejected
by the TypeScript-facing API; type erasure must not spread into routes and handlers as `any`.
Business unions, thrown unexpected exceptions and serialized HTTP mapping remain unchanged.
Factory functions stay factories. There is no notification bus, handler scanning, automatic retry,
dependency container or transaction inference inside the mediator core.

Choosing a local core is a bounded learning/design decision, not a claim that a third-party
implementation is defective or larger. The reference README calls MediatrJs an **internal library**;
it is not evidence that a similarly named npm package is the same implementation. It also lists
tsyringe as its DI tool. That establishes the architectural comparison, not a requirement to copy
its implementation or add a separate read store. [Reference README][reference-readme-web]

The tsyringe decision is to retain it **after** a period of manual mediator registration. Its
documented value/factory providers and per-container caching allow a factory-based approach to be
evaluated without converting business logic into decorated classes. [Official tsyringe README][tsyringe-web]
For our planned use, container access stays in Composition Root registrations: initialize async
infrastructure explicitly, register instances/factories, resolve the application graph, and keep
the established stop-jobs / close-publisher / destroy-data-source order. Use an isolated application
registration scope, not mutable request/actor state held in global singletons. Handler/DI lifetime
and registration completeness must be checked before accepting the container change. The current
47 factory calls are a baseline; no post-container wiring reduction is claimed today.

**Explicit costs accepted:** dispatch makes route-to-use-case navigation less direct; the registry
adds a place that must stay complete; the local core adds code we maintain; a container introduces
token/lifetime mistakes beyond ordinary factory argument checking. Selective slicing also moves
imports and touches tests without changing product behavior. The learning/portfolio objective
justifies trying these bounded changes, while the later safety gates decide whether each change
can be kept. No read-performance improvement is promised.

**Worker scope:** no generic leased/batched worker is included in E. Keep the four workers'
different transaction, retry and concurrency semantics. Small loop/logging helpers can be evaluated
separately later; the four-worker count is not evidence for putting a worker framework inside the
mediator. This narrows one possible expansion considered in Step 2b.

The web checks above were documentation-only, on 2026-12-14. No dependency was installed, and no
library compatibility or runtime prototype was claimed. Those checks supplement the local Step 2
evidence; they do not replace it or supply new benchmark results.

## Step 3 checkpoint

- [x] Seven pattern rows with support, opposing evidence, explicit non-technical motive, decision
  and bounded scope; every row links to the measured Step 2 evidence.
- [x] Four pipeline candidates assessed separately, with coverage counts and concrete exclusions.
- [x] Explicit transaction ownership/admission rule, with intentional rejection commits protected.
- [x] Mediator provider choice made now; manual registration before tsyringe retained; factory style preserved.
- [x] Separate read model and generic worker excluded from E, with reasons; no blanket query/read-only policy.

Only this document changed during Step 3. No product code, tests, dependency files or data changed;
no test suite was rerun for this documentation decision. Step 4 follows below; Step 5
(phase E sequence, ADR-012, roadmap/CURRENT updates and day close) remains pending.

## Step 4 — Safety net and measurable success criteria

This defines the acceptance contract for **future code changes in E**. It does not mark those
gates green today. Step 0 measured 0/30 green unit runs; Step 2 measured one green 309-test
integration run. Notifier, identity, full Postman and performance were not rerun in Step 4.
Policy thresholds below are choices made today, not new experimental results.

### Establish the reference before refactoring

Use three named checkpoints so an old failure or a new test does not silently change the target:

- **D53 evidence reference:** `5195ea7`, the code inspected in Steps 0–3. Retain its measured
  failures; do not describe this as a passing pre-refactor baseline.
- **R0 — repaired reference:** separate maintenance changes close Step 0's index recovery/rollback
  gap, simulator cancellation and booking API failures, with cause and verification recorded.
  Require **30 consecutive full API unit runs** with exit 0, no failed/cancelled/skipped tests,
  and the reconciled expected count. Also run all suites listed below successfully. Thirty runs
  are a chosen admission check, not proof that no intermittent failure remains.
- **G0 — safety reference:** on R0's unchanged product behavior, add the golden HTTP harness and
  fill applicable invariant-checker gaps as E's first work, before dispatch/validation/transaction
  refactoring. Record justified test additions, capture the same golden scenarios twice from reset
  fixtures, require identical results, and pin the resulting code/fixture/golden revisions.
  Record fresh performance baselines on that product code. Later E increments compare with G0;
  do not update goldens merely because a candidate differs.

No golden capture may bless the current unresolved failures. Maintenance fixes are reviewed
separately from structural changes. Record runtime, dependency lock hash, configuration and script
versions with R0/G0 so a library or Node upgrade is not hidden inside a refactor comparison.

### Five gates define unchanged behavior

An **accepted E increment** is the small, reviewable, reversible code change described in the
later Step 5 plan, not every editor save. All five gates must have evidence before accepting it.
During editing, focused checks can shorten feedback; the full gates are not skipped at acceptance.

| Gate | Measurable pass condition | Evidence and scope |
|---|---|---|
| K1 — suites, counts and HTTP contract | All expected tests pass, process exit 0; **0 fail, 0 cancelled, 0 skipped**; each suite count reconciles against G0. Golden status/body/header comparisons have **zero unexpected differences**. Build and both source/test type checks pass | Run all five suite entries below, plus the golden cases and root build/type checks after each accepted increment. An added test gets a count-ledger entry; a rename or move alone must not remove coverage |
| K2 — data, concurrency and effects | **Zero unexpected global invariant violations** in positive race/snapshot cases after concurrent operations settle; payment cases pass the provider ledger; expected negative controls report their intended failure. Existing audit/outbox cardinality, actor, target and payload contracts remain unchanged | Use the shared checker, retain lock/deadline/snapshot controls and rollback/fault-injection cases. Check cascade completion only after the cascade is expected to finish, not immediately after flight cancellation |
| K3 — complete HTTP workflow | The unchanged **206-request collection** passes **twice consecutively**, both runs exit 0 with no request/assertion failures, and the request/folder manifest is fully covered | Use `./postman/run-all.sh` on the established dev/e2e stack. Keep Setup and the Day 48B deadline-adjustment step; retain both runs' summaries. Count collection definitions separately from script-generated HTTP calls |
| K4 — performance and query work | For every measured read and the representative HTTP paths, candidate median C satisfies **C <= B + max(0.20 × B, 1 ms)** under the controlled procedure below; existing query/transaction-count contracts remain unchanged | Reuse Day 51/53 tooling, add the HTTP timing companion before dispatch changes, and archive baseline/candidate samples and conditions. All measured paths must pass; the worst sample is recorded, not relabeled as p95 |
| K5 — schema and architecture boundary | **Zero new/removed/modified migration files in the E refactor range**, zero permanent schema/index changes, and no altered HTTP/event/business contract | Compare migration file names/hashes and schema/index inventory against G0. Keep `synchronize: false`, the existing tables/stores, explicit actor/scope, transaction admission rules and job/payment boundaries from Step 3 |

The 20% plus 1 ms performance allowance is a project policy for this refactor, not a target SLO.
For slow paths it allows 20%; for very small values it uses an absolute noise allowance. For
example, B = 10 ms permits C <= 12 ms; B = 0.6 ms permits C <= 1.6 ms. The latter is deliberately
not a strict 20% bound. It does not justify increased SQL work or changing the transaction policy.

### Test-count ledger and verification cadence

The Day 53 counts are a **starting census**, not today's all-green result:

| Suite | Day 53 count | Command from repository root |
|---|---:|---|
| API unit/HTTP | 640 | `npm test --workspace=@booking-flight-system/api` |
| API PostgreSQL integration | 309 | `npm run test:integration --workspace=@booking-flight-system/api` |
| Flight notifier unit | 20 | `npm test --workspace=@booking-flight-system/flight-notifier` |
| Identity unit | 12 | `npm test --workspace=@booking-flight-system/identity` |
| Identity PostgreSQL integration | 7 | `npm run test:integration --workspace=@booking-flight-system/identity` |

For each suite, save `before - removed + added = after`, names/reasons for additions/removals and
counts for pass/fail/cancelled/skipped, not just npm exit status. R0 repair tests and G0 golden tests
can legitimately increase the numbers; their exact counts are unknown until implemented and must
be recorded then. Count a golden test in the suite that actually discovers it; do not double-count
it in a separate total. `npm test` at root covers workspace unit scripts, not either integration
command. Do not report the two integration tiers as run merely because root unit tests passed.

Also run `npm run build`, `npm run typecheck` and `npm run typecheck:test`. Keep each integration
invocation serialized against its database (`booking_test`, `identity_test`); a per-file concurrency
flag does not protect separate suite processes. Golden database tests and volume benchmarks must
not run concurrently with fixtures that truncate that same database.

While editing, run the changed operation's unit/HTTP checks; a transaction, lock, repository,
shared behavior or registration/lifetime change also gets its relevant PostgreSQL checks
immediately. At acceptance, run the full gate matrix. The unit median of 5.110 seconds and the
124.043-second API integration observation from Step 2 explain this cadence; they are not timeout
limits for future runs, nor a reason to accept a partially tested increment.

### Make global-invariant coverage an explicit checklist

The [existing helper][invariants-src] checks the whole test database, optionally with the provider
ledger. Use `assertGlobalInvariants(dataSource, gateway.ledger)` for applicable positive money
scenarios, and the database-only form when no provider is involved. Keep assertions about expected
audit and outbox rows as well: an internally consistent database can still be missing an event.

A static inventory of files named `*race*.test.ts` or `*snapshot*.test.ts` found ten files. Five
do not mention `assertGlobalInvariants`:

- `flight-schedule-race.postgres.integration.test.ts`;
- `postgres-admin-reports-snapshot.integration.test.ts`;
- `postgres-booking-hold-race.integration.test.ts`;
- `postgres-booking-race.integration.test.ts`;
- `postgres-fare-snapshot.integration.test.ts`.

This is a **symbol inventory, not proof of missing all assertions**: some have local invariants,
and a file that mentions the shared checker may still omit a particular scenario. G0's safety
work must inspect each concurrency scenario, add the shared positive-state check where applicable,
and record the actual scenario coverage. Include cases outside that filename pattern, such as
payment reconciliation and report differential tests. Do not claim full coverage from grep alone.

Negative controls that deliberately create invalid state must assert the specific expected
violations with `findInvariantViolations` or their existing independent checks. They must not be
made to pass an empty-violations assertion. Likewise, `assertCascadeComplete` is a postcondition
after processing, while live bookings between flight cancellation and the job are intentionally
allowed. Preserve tests demonstrating both the intermediate and completed states.

The [Step 4 inventory](evidence/day-54-step-4-inventory.json) retains the symbol audit, current
Postman manifest and 31 API migration file hashes. It is an investigation artifact at D53, not
the final G0 schema or coverage certificate; regenerate the reference after the maintenance work.

### Golden responses: accepted, before the first structural change

**Decision: add a deterministic HTTP golden harness at G0, as the first E change.** Existing
outcome/state assertions remain; the new layer catches observable serialization and header
differences they do not necessarily assert. Day 49B's `jsonb` replay incident is the concrete
reason to preserve response bytes rather than compare parsed objects alone.

Use the existing `node:test`/Supertest tooling against `createApp` and real use cases, with
fixed fixtures and controlled clocks/ID/reference generators at the existing injection points.
Keep the provider scripted and deterministic. Database-sensitive cases, especially payment
response persistence/replay and report snapshots, use the real PostgreSQL adapters behind the
test-database guard; fake-only capture would miss the storage behavior that caused the original
replay bug. Keep live background jobs out of deterministic fixture capture and drive job steps
explicitly for scenarios that need them.

Capture at least a nominal case for **each of the 20 route-facing operations** identified in
Step 2d, plus the meaningful refusal/replay branches below. This is a coverage requirement, not a
claim that twenty test cases cover all behavior or a predetermined new test count.

| Scenario family | Required response examples and relationships |
|---|---|
| Reference data: 3 operations | Register airport, list airports, register aircraft; 201/200, duplicate 409, multi-issue 422; preserve aircraft seat-count view |
| Flights: 7 operations | Create/open/cancel/list/details/search/seat map; success views, status refusal, malformed/unknown id, local times, per-class availability, keyset next/last page and invalid cursor; already-cancelled retry preserves its success semantics |
| Bookings: 6 operations | Auto/chosen hold and pairing, list/by-id/by-reference, cancel, change seat; unavailable/unknown seats, malformed id before invalid body, another owner's 404 identical to missing, changed versus unchanged, deadline and cancellation-window boundaries |
| Payments: 1 operation with several paths | Success 201; **exact body replay** and Idempotent-Replayed header; decline 402; amount/key errors; not-payable 409; unknown 202 followed by explicit reconciliation and final replay; persisted failure/refund intent remains present |
| Reports: 3 operations | Manifest/load factor/audit log; confirmed-only passengers, paging and validation, denied access, missing flight; manifest audit failure returns generic 500 without passenger data |
| Cross-cutting edges | 401/403/404 envelope and headers, ordered validation details, request/correlation ID propagation, unexpected adapter failure with the current generic 500; no internal errors or passenger names newly exposed |

Store status, **raw body bytes**, and the full response header multimap for each named scenario.
Compare body buffers directly; parsing for additional assertions must not replace that comparison.
Do not sort JSON keys, sort arrays, stringify a parsed body as a normalizer, or replace every UUID
with one placeholder. Those transformations can erase field-order, pairing and reference errors.

Make IDs, references, clocks and provider references deterministic **before** serialization, and
reset fixtures between captures, so body bytes need no broad normalization. Keep money, error
messages, cursor contents, array order and null-versus-absent fields exact. If a specific volatile
body field later cannot be controlled, stop and document its exact path and checks before allowing
a narrowly scoped exception; there is no default wildcard ignore list.

Compare header names case-insensitively, with the same set of names, multiplicity and values.
The initial normalization exception is the automatically generated **Date header value**: require
its presence and valid HTTP-date format in both captures, then compare a fixed marker for that
value only. Preserve exact Content-Type, Content-Length, ETag, Location, request/correlation IDs,
WWW-Authenticate and Idempotent-Replayed where present, including their required absence elsewhere.
Keep the same transport/client settings; do not ignore other headers to make a diff disappear.
Header name casing/order and transport framing are not claimed as byte-for-byte wire equivalence.

Capture twice on the repaired reference from reset state and require deterministic results before
freezing G0. Every accepted E increment then runs the unchanged scenarios. Report a difference by
scenario, status/header name and byte position/body diff, with the controlled input/context.
An unexpected diff fails K1; automatic snapshot updates are forbidden. A verified product bug is a
separate behavior-change decision/commit, not an excuse to update the refactor's expected output.

### Performance procedure: reuse old probes, cover the new call path

The [read measurement script][read-measure-src] measures eight adapter/use-case paths with one
warm-up and seven timed calls per read. It does **not** pass through HTTP or a future mediator, so
it cannot by itself establish dispatch/pipeline overhead. Day 51 and Day 53 numbers are historical
context; capture fresh B values at G0 rather than applying thresholds to laptop timings from
another day.

For every accepted E increment, compare against the pinned G0 code using:

1. **Matching environment and volume.** Same Node/dependencies/build mode/configuration, one
   client, no live writers/jobs, same database snapshot/row counts/index definitions and warm-cache
   procedure. Use `perf:search:seed` then `perf:reports:seed` in `booking_test`, and the established
   `VACUUM (ANALYZE)` procedure before freezing the performance fixture. These scripts replace
   data and use random identifiers despite deterministic volume shape: do not reseed between the
   paired baseline and candidate and pretend the selected sample ids are identical.
2. **Existing probes.** Reuse `perf:reads:measure`, `perf:search:explain` and
   `perf:reports:explain -- <label>` through the API workspace scripts. The EXPLAIN scripts use
   seven calls with one warm-up and six measured executions; retain that method on both sides.
   `perf:search:explain` temporarily drops/builds index variants, so restore and verify the adopted
   index set and `pg_index.indisvalid` before timing normal application reads. Do not compare the
   no-index variant on one side with the adopted index on the other.
3. **HTTP companion at G0.** Add a small controlled timing harness before mediator changes for a
   successful `GET /api/flights/search` and `POST /api/airports`, using the real HTTP mapping,
   real database adapters and consistent fixtures. The command must create successfully in every
   measured sample, not become a duplicate-409 benchmark. Prepare unique inputs/reset state
   outside the timed interval; retain the same data shape and side-effect checks on both sides.
   Use five warm-ups and thirty timed requests per path/block. This harness is planned here, not
   an existing script or a benchmark result already obtained.
4. **Paired samples.** Collect three baseline/candidate/baseline blocks, serialized on the same
   fixture. B is the median of the six bracketing baseline medians; C is the median of the three
   candidate medians, per path. Save all samples, not just the aggregate. If the bracketing
   baseline changes beyond the same allowance, mark the comparison inconclusive; resolve the
   environment before accepting the increment. Do not retry a valid failing candidate until one
   favorable run appears or increase the threshold after seeing its result.
5. **Apply K4 per path.** Require `C <= B + max(0.20 * B, 1 ms)` for every adapter read and both
   HTTP paths. Record worst samples as diagnostics; seven samples do not establish a p95 or a
   concurrent-load SLA. Keep existing SQL statement counts and transaction-shape tests unchanged;
   use EXPLAIN/buffers to explain a regression, not to replace a failed latency check with a
   different metric.

Integration/golden fixtures and the volume fixture share a database: run them serially and restore
the appropriate fixture explicitly. After an integration run truncates volume data, rebuild/freeze
the benchmark fixture before forming a new pair. Diagnostics may use temporary indexes in the
guarded test database; K5 requires the adopted schema/index set restored afterward and forbids
permanent schema changes or migration-file edits in E. No volume, HTTP benchmark or EXPLAIN run
was executed during Step 4.

### Postman completeness and counting

Static traversal of the current collection confirms **206 request definitions**. The runner
selects **90** definitions before expiry adjustment and **116** after it. Setup also uses
`pm.sendRequest` to page through airports, so Newman can report **91 + 116 = 207** HTTP executions,
as Day 53 did, or more when extra airport pages are needed. This reconciles the apparent count
conflict without changing the collection.

K3 checks the pinned 206-definition folder/request manifest, both script parts, the deadline
adjustment and zero errors in each of two consecutive full runs. Save actual execution/assertion
counts and explain internal requests; do not force them to equal 206 or silently omit a folder.
The runner can skip an absent folder, so compare its selected folders with the manifest before
calling the run complete. Changing/removing requests or assertions to obtain green results is a
contract change requiring explicit justification, not ordinary refactor validation.

### Stop and revert rule

**Stop accepting or stacking refactor changes at the first unexpected behavioral failure.** A
broken money/seat/authorization invariant or a partial committed write immediately makes the
increment ineligible; first preserve evidence, then remove the offending structural change rather
than patch product behavior to accommodate the abstraction.

For other failures whose cause is unclear, use a **20-minute elapsed investigation budget** from
the first observed failure. Preserve the test/seed, raw HTTP diff, runtime/configuration and
relevant database/event state before fixture cleanup. Run the focused reproduction on the
candidate and pinned reference when useful; one subsequent green rerun is not proof of a repair.

- If the cause is understood within the budget and a fix stays within the same structural scope,
  apply that small fix and rerun the affected checks and full acceptance gates.
- If still unexplained at 20 minutes, **revert that increment** to the last accepted checkpoint,
  record an issue with the reproduction/evidence, verify the prior checkpoint, and investigate
  separately. If it is already committed, revert its specific commit; otherwise reverse only its
  recorded patch. Preserve unrelated/user edits; no blanket reset or database-volume deletion.
- If the reference fails too, record a baseline defect and pause E until a separate maintenance
  fix is verified. Do not redefine the reference as passing or hide failures through retries,
  skips, looser assertions, blanket normalizers or updated golden files.
- If performance conditions are invalid, mark K4 inconclusive and leave the increment unaccepted.
  If a controlled comparison fails, reduce/revert the change; no unexplained regression is waived.

If the previous checkpoint cannot be verified after reverting, E remains paused; do not stack a
second refactor on top of an unknown failure. Stop/revert applies to the code increment, not to
the documentation investigation being performed today.

## Step 4 checkpoint

- [x] Five measurable gates define unchanged behavior, including complete suites/counts, HTTP
  bytes, invariants/effects, two full Postman runs, performance and zero permanent schema changes.
- [x] Golden response accepted as the first E safety task, with deterministic inputs, explicit
  header normalization, real-database cases and a ban on automatic baseline updates.
- [x] Initial suite census and count-reconciliation policy recorded without claiming today's red
  unit baseline is green; invariant scenario coverage still requires the G0 audit.
- [x] Performance allowance, matched sampling, adapter-versus-HTTP scope and benchmark limitations defined.
- [x] Twenty-minute stop/revert rule and baseline-defect handling recorded.

Only documentation and a static inventory artifact changed during Step 4. No product/test code,
dependencies, migrations or data changed, and no suites, Postman or performance probes were run.
The golden/timing harnesses and invariant additions are specified, not implemented. Step 5 follows.

## Step 5 — Phase E sequence, ADR and day close

### Concrete plan and draft decision

The [phase E plan](../../docs/phase-e-plan.md) is the single detailed implementation sequence;
the [roadmap](../../docs/roadmap.md) summarizes its scope rather than copying its table. Every
planning row has scope, completion evidence and a specific rollback. Grouped routes must be
separate sub-increments, each with all five acceptance gates and its own commit/revert.

The sequence is:

1. **Before E:** repair concurrent migration recovery/rollback, simulator cancellation and the
   booking API failure cause in separate maintenance changes; certify R0. This is Day 55's next
   work, not a repair performed during today's no-code planning.
2. **E0:** golden HTTP, invariant scenario audit and HTTP/adapter timing reference G0 before dispatch.
3. **E1–E3:** typed local mediator + ListAirports; nine other ordinary queries individually; manifest
   separately, preserving its snapshot and audit-before-response boundary.
4. **E4–E6:** RegisterAirport dispatch with current ownership; validation extraction; then its
   transaction pilot in a separate increment, preserving pre-transaction preparation.
5. **E7–E10:** RegisterAircraft/OpenFlight; CreateFlight/CreateBooking with existing audit/outbox;
   ChangeSeat/CancelBooking with pre-locks and shared core; CancelFlight with its post-commit count.
   Each route is a separate increment and keeps its established transaction ownership.
6. **E11:** PayForBooking last among business dispatch changes; retain three phases and direct
   shared settlement/reconciliation. Do not put the gateway, worker loop or shared cancel core
   under a second transaction behavior.
7. **E12–E14:** selective slices one feature at a time; tsyringe after manual registration, keeping
   factories; final evidence/ownership census and architecture-status review.

All 20 operations are accounted for: 11 read-facing (1 + 9 + 1), 9 write-facing (1 + 2 + 2 + 2 + 1 + 1).
The validation/transaction pilots change an existing operation; they do not add routes. Only the
RegisterAirport transaction is planned for pipeline ownership. The other three S candidates are
not silently scheduled for conversion; any extension needs a separate admission proof/plan update.

[ADR-012](../../docs/adr/012-behavior-preserving-refactor.md) is **Proposed**. It records measured
context, technical hypotheses separately from learning/portfolio motives, the selected local
mediator and bounded policies, alternatives, and concrete costs: indirection, incomplete runtime
registrations, locally maintained dispatch and container lifetime mistakes. It contains no claim
that the proposed code or benefits already exist.

### Differences from the original E outline

Recorded in [roadmap history](../../docs/roadmap.md#roadmap-history): add separate maintenance R0
and safety G0; narrow CQRS to existing-store command/query conventions; exclude a separate read
model/store and generic worker; choose the local mediator now; keep domain audit local and
transaction opt-in; make slices selective; retain manual registration before tsyringe. Phase order
D/E/F/G/H is unchanged. The [architecture overview](../../docs/architecture-overview.md) now states
the delivered domain and two read ports accurately, without marking mediator/container implemented.

### Test reconciliation and actual verification

| Suite | Before | Removed | Added | After discovered | Day 54 evidence |
|---|---:|---:|---:|---:|---|
| API unit/HTTP | 640 | 0 | 0 | 640 | 30 runs; 27: 636 pass + 4 cancelled; 3: 635 pass + 1 fail + 4 cancelled; no green run |
| API integration | 309 | 0 | 0 | 309 | One green run, 309 pass, zero failed/cancelled/skipped, 124.043 s |
| Notifier unit | 20 | 0 | 0 | 20 historical | Not rerun: no product/test/event changes; count retained from Day 53, not a current green claim |
| Identity unit | 12 | 0 | 0 | 12 historical | Not rerun: unchanged; count retained from Day 53 |
| Identity integration | 7 | 0 | 0 | 7 historical | Not rerun: unchanged; count retained from Day 53 |

No tests were added, removed, renamed or moved. Later golden/repair test additions must reconcile
their own counts. Day close ran `npm run typecheck` and `npm run typecheck:test`: both exited 0
with no errors across configured workspaces. The existing failing unit measurement is retained;
no repeated unchanged suite was run simply to obtain a green summary.

Postman/e2e/performance were not rerun: this day changed documentation only, no endpoint, SQL,
event, dependency or runtime behavior. The 206-definition collection and its manifest were checked
statically; historical Day 53 execution totals are distinguished from definition counts in
[Postman README](../../postman/README.md). No new dev data, stack restart, migration or queue action
was needed. Step 2's integration fixtures changed only `booking_test`.

### Day-close workflow disposition

Applied [the repository day-close workflow](../../.claude/skills/day-close/SKILL.md):

| Workflow item | Disposition and artifact / reason |
|---|---|
| 1. Evidence first | Done: Step 0/2 measurements, count table above and five evidence artifacts. Notifier/identity and Postman runtime reruns not needed today for unchanged code; historical counts explicitly labeled |
| 2. Progress log and CURRENT | Done: this log and [CURRENT](CURRENT.md) close Day 54 as planning complete, with blockers and Day 55 maintenance entry |
| 3. Product / architecture docs | Done: ADR-012 + index, roadmap/history, README, architecture overview and domain-model hand-off. scope.md changes not needed: no stories or acceptance criteria changed. Postman README clarifies counts; collection/run-all changes not needed: no requests added |
| 4. English learnings | Done: [refactoring-transaction-boundaries](../../docs/learnings/refactoring-transaction-boundaries.md) + index, including the three standing-rule gaps identified in Step 1 |
| 5. Vietnamese notes | Done: quick review renamed through Day 54 and links updated, timeline/next step, architecture/testing Q&A and README. Race implementation/use-case/migration changes not needed: no contested-write, endpoint/outcome or schema implementation changed |
| 6. Hand-off checks | Done: source and test type checks passed. Checked 303 local Markdown links across 47 files, including 35 Vietnamese notes, with zero broken links. Evidence counts, 31 migration hashes and the Postman collection hash matched. |

The English note now promotes shared-database suite serialization, unconditional gate cleanup,
and distinguishing non-reproduction from repair. Step 1's three gaps describe the earlier state;
the day-close note records them without claiming any runtime defect was fixed.

### Not today and next session

No Step 0 maintenance repair, mediator, behavior, golden/timing harness, invariant test addition,
slice move or container was implemented. ADR-012 stays Proposed. The next session starts with the
first maintenance item, one step at a time with explanation and a pause before the next, per the
student's standing request. Phase E implementation waits for certified R0, then G0.

## Day 54 completion checklist

- [x] Three Day 53 confirmations investigated, with explicit repair follow-ups rather than false closure.
- [x] Five-part phase D retrospective, day-specific evidence and calibration examples.
- [x] Five expanded evidence tables with methods, counts and measurement limitations.
- [x] Seven scoped pattern decisions and the transaction admission/ownership rule.
- [x] Five acceptance gates, golden decision, performance policy and stop/revert criterion.
- [x] Ordered E plan with per-increment scope/proof/revert; ADR-012 draft; roadmap and CURRENT updated.
- [x] No product/test/dependency/migration code changed; only documentation and investigation artifacts.

## Commit message

```text
docs: phase D retrospective and scoped phase E plan (Day 54)

Record index/audit/test investigations, write-unit and worker classifications,
git spread and wiring metrics, explicit transaction ownership, golden-response
and performance gates, reversible E increments, and proposed ADR-012.
Keep the red unit baseline and pre-E maintenance blockers explicit.
Update roadmap, current progress, architecture and English/Vietnamese learnings.

Co-Authored-By: Codex <noreply@openai.com>
```

[invariants-src]: ../../api/tests/integration/invariants.ts
[read-measure-src]: ../../api/tests/perf/measure-reads.ts

[http-observability-src]: ../../api/src/observability/request-observability.ts
[http-errors-src]: ../../api/src/http-errors.ts
[reference-readme-web]: https://github.com/meysamhadeli/booking-microservices-expressjs#the-goals-of-this-project
[tsyringe-web]: https://github.com/microsoft/tsyringe#providers

[create-booking-src]: ../../api/src/bookings/create-booking.ts
[cancel-booking-src]: ../../api/src/bookings/cancel-booking.ts
[expire-holds-src]: ../../api/src/bookings/expire-holds.ts
[create-flight-src]: ../../api/src/flights/create-flight.ts
[settle-payment-src]: ../../api/src/payments/settle-payment.ts
[register-airport-src]: ../../api/src/airports/register-airport.ts
[register-aircraft-src]: ../../api/src/aircraft/register-aircraft.ts
[open-flight-src]: ../../api/src/flights/open-flight.ts
[cancel-flight-src]: ../../api/src/flights/cancel-flight.ts
[change-seat-src]: ../../api/src/bookings/change-seat.ts
[reconcile-payments-src]: ../../api/src/payments/reconcile-payments.ts
[pay-booking-src]: ../../api/src/payments/pay-for-booking.ts
[cleanup-keys-src]: ../../api/src/idempotency/cleanup-idempotency-keys.ts
[cascade-src]: ../../api/src/bookings/cascade-flight-cancellations.ts
[transaction-runner-src]: ../../api/src/transactions/postgres-transaction-runner.ts

[D44]: DAY-44.md
[D45]: DAY-45.md
[D46]: DAY-46.md
[D47]: DAY-47.md
[D48A]: DAY-48A.md
[D48B]: DAY-48B.md
[D49A]: DAY-49A.md
[D49B]: DAY-49B.md
[D49C]: DAY-49C.md
[D50]: DAY-50.md
[D51]: DAY-51.md
[D52]: DAY-52.md
[D53]: DAY-53.md
[authorization-note]: ../../docs/learnings/object-level-authorization.md
[reference-note]: ../../docs/learnings/reference-data-and-seat-layouts.md
[exclusion-note]: ../../docs/learnings/exclusion-constraints.md
[hold-note]: ../../docs/learnings/all-or-nothing-holds-and-lock-ordering.md
[expiry-note]: ../../docs/learnings/hold-expiry-and-time-boundaries.md
[money-note]: ../../docs/learnings/money-and-price-snapshots.md
[payments-note]: ../../docs/learnings/payments-and-idempotency-keys.md
[search-note]: ../../docs/learnings/flight-search-local-dates-and-keyset.md
[reports-note]: ../../docs/learnings/report-snapshots-and-query-shaped-indexes.md
