# CURRENT PROGRESS

**Last completed day:** Day 54
**Current day:** Day 54 — Phase D retrospective and phase E preparation (documentation only).

**Status:** Complete as a planning day. Phase D's product is delivered; **E refactoring is blocked
until the separate maintenance baseline is repaired and verified**. No product code was changed.

- API unit: 30 full runs, 640 discovered each; 27 runs had 636 pass / 4 cancelled; 3 had
  635 pass / 1 fail / 4 cancelled. **0/30 green**; median wall time 5.110 seconds.
- API integration: one run on `booking_test`, **309/309 pass**, no cancelled/skipped tests;
  124.043 seconds including npm. No dev data changed by this run.
- Notifier 20, identity unit 12 + integration 7: historical Day 53 census, not rerun on Day 54.
- Source and test type checks passed across their configured workspaces at day close.
- Postman/e2e/performance not rerun on this documentation day. Static inventory confirms
  206 request definitions; Day 53's two full green Postman runs remain historical evidence.
- Test counts unchanged: no test was added or removed. Evidence details and caveats are in
  [DAY-54.md](DAY-54.md) and its `evidence/` artifacts.

## Day 54 delivered

```text
Step 0: concurrent-index validity/recovery/rollback checked; manifest audit-before-response confirmed;
        30 unit runs measured: no flight API hang, but four simulator cancellations every run
Step 1: five-part retrospective; six disproved expectations; 18 evidence-backed rules and three gaps
Step 2: eleven units = 4 simple candidates / 6 boundary adaptations / 1 whole-run exclusion;
        four workers compared; 13 code commits average 5.692 directories, max 8;
        root 521 lines / 47 factories / 6 scheduler registrations; integration timed
Step 3: seven scoped pattern decisions, explicit transaction ownership; local mediator selected;
        no separate read store, blanket audit/transaction behavior or generic worker
Step 4: repaired R0 then safety G0; raw-body goldens; five gates; performance allowance and
        20-minute stop/revert rule; Postman definitions versus actual executions reconciled
Step 5: per-increment E sequence and rollback in docs/phase-e-plan.md; ADR-012 Proposed;
        roadmap history, architecture/status and English/Vietnamese learnings updated
```

## Previous day (Day 53) recap

```text
Read-only admin reports, consistent manifest snapshot and access audit; read-side evidence measured.
Day 53 delivered phase D. Its all-green report is historical, not today's unit-suite status.
```

## Next

**Day 55: separate maintenance before E, one item at a time, explaining before continuing.**
- Follow [the plan](../../docs/phase-e-plan.md#maintenance-before-e--separate-changes): concurrent
  migration recovery/rollback, simulator cancellation, then booking API failure diagnosis/repair.
- Establish R0 with cause/evidence, reconciled counts, 30 green unit runs and all suites green.
- Only then start E0: golden HTTP/invariant/timing safety reference G0. No mediator before that.
- The phase E sequence, gates and per-step revert paths are in `docs/phase-e-plan.md`;
  [ADR-012](../../docs/adr/012-behavior-preserving-refactor.md) remains a draft until implementation evidence.

## Working setup

- **Close a day with `/day-close`** (`.claude/skills/day-close/SKILL.md`; Cursor reads the same
  file).
- **The pre-push progress hook was removed** (Day 53). `.cursor/progress/` is updated only at day
  close.
- **`./postman/run-all.sh` runs the whole collection** on any `booking_db`. It starts identity if
  nothing answers on :3001.
- **Test scripts have timeouts** (unit 60 s, integration 120 s per test), so a hang fails with a name.
- **Volume tooling on `booking_test`:**
  - `npm run perf:search:seed`, then `perf:reports:seed`;
  - `perf:search:explain`, `perf:reports:explain -- <label>`, `perf:reads:measure`.
  - The integration suite truncates that data.

## Open items carried

- **E entry blockers:** concurrent-index interrupted-build recovery and TypeORM rollback outside
  transaction; four simulator cancellations in 30/30 runs; three booking API assertion failures
  (runs 8, 19, 27), whose cause is not established. No fix implemented on Day 54.
- **Safety before structure:** golden/HTTP timing harnesses and per-scenario invariant audit are
  planned, not built. Five race/snapshot-named files do not mention the shared checker; local
  assertions and every scenario must be inspected before claiming complete coverage.
- **Load factor and the manifest count seats on every request.** Covering index or per-class
  counter, when reports span thousands of flights.
- **The audit log by actor alone** has no index.
- **`audit_logs` has no retention.**
- **The historical unit-suite hang** (`flights.api.test.ts`): not reproduced in 30 full runs;
  cause remains unknown. Timeouts and non-reproduction are not a verified repair.
- **The outbox relay is not multi-instance safe**, and consumers do not dedupe by `eventId`.
- **`REFUND_FAILED`** has no endpoint or alert.
- **A cancel can be delayed** by a stream of holds.
- **The simulator's provider memory** is in-process.
- **Cancelled flights block their number:** a cancelled flight's number cannot be reused at the same
  departure.
- **Fares and search leftovers:** no fare-change endpoint, deprecated `priceInCents`, the
  `booking-created` contract removal, no fare-class filter in search.

## Data in `booking_db` (last recorded Day 53)

This is the earlier hand-off inventory, not a fresh Day 54 data audit. Day 54 checked index
validity read-only and ran destructive integration fixtures only on `booking_test`; no new e2e data.

- e2e flights from Days 51–53:
  - Day 51: 7 flights on 22–25 Dec, VN511–514;
  - Day 52: VN521, VN522, both cancelled and cascade-complete;
  - Day 53: VN53FC43 on 2027-01-15, on its own aircraft VN-RFC43.
- Postman data of four full runs, named by their run codes. No cleanup is needed: every run
  generates its own names.
