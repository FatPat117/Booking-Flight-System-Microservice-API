# CURRENT PROGRESS

**Last completed day:** Day 55
**Current day:** Day 55 — Maintenance before phase E.

**Status:** [R0 is certified](evidence/day-55-r0.md) on `bcf8847`. Next is E0, which establishes
G0 before any structural refactor.

- API unit: **30/30 consecutive green runs**, each **640/640**, median wall time 4.370 seconds.
- API integration: **310/310** in each of three runs on `booking_test`.
- Flight notifier unit **20/20**, identity unit **12/12** and identity integration **7/7** on `identity_test`.
- Zero failures, cancellations, skips or timeouts across the R0 matrix. Source and test type checks passed.
- Day 55 added one index recovery and rollback integration regression. Test inventory is **988 − 0 + 1 = 989**.
  See [DAY-55.md](DAY-55.md) and the [30-run CSV](evidence/day-55-r0-api-unit-runs.csv).
- Day 53's two full green Postman runs remain the latest full collection evidence. Postman and e2e
  were outside the measured Day 55 matrix.

## Day 55 delivered

- Step A repaired recovery for partially built concurrent indexes and verified rollback and reapply.
- Step B gave simulator tests control over the abort signal and verified the original timer behavior.
- Step C gave API HTTP tests an IPv4 loopback listener they own and checked the payment setup response.
- Step 4 certified R0. Step 5 recorded the results and the debugging method in the learning notes.

The [Day 54 retrospective](DAY-54.md) keeps the original measurements and the five phase E gates.

## Next

**Day 56 / E0:** Establish G0 on R0 with two matching golden HTTP captures, a scenario-by-scenario
invariant audit and fresh adapter and HTTP timings. Use the gates and revert rules in the
[phase E plan](../../docs/phase-e-plan.md#incremental-e-sequence).
[ADR-012](../../docs/adr/012-behavior-preserving-refactor.md) remains Proposed.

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

- **E entry status:** the three R0 repairs passed verification. Structural changes still require G0.
- **Safety before structure:** golden/HTTP timing harnesses and per-scenario invariant audit are
  planned, not built. Five race/snapshot-named files do not mention the shared checker; local
  assertions and every scenario must be inspected before claiming complete coverage.
- **Load factor and the manifest count seats on every request.** Covering index or per-class
  counter, when reports span thousands of flights.
- **The audit log by actor alone** has no index.
- **`audit_logs` has no retention.**
- **Historical `flights.api.test.ts` hangs:** Day 53 reported a hang and Day 55 Step B recorded a
  file-level timeout. Step C reproduced a pending request against a silent peer, and the R0 matrix
  completed 30/30 runs. The original hangs lack traces that identify their causes.
- **The outbox relay is not multi-instance safe**, and consumers do not dedupe by `eventId`.
- **`REFUND_FAILED`** has no endpoint or alert.
- **A cancel can be delayed** by a stream of holds.
- **The simulator's provider memory** is in-process.
- **Cancelled flights block their number:** a cancelled flight's number cannot be reused at the same
  departure.
- **Fares and search leftovers:** no fare-change endpoint, deprecated `priceInCents`, the
  `booking-created` contract removal, no fare-class filter in search.

## Data in `booking_db` (last recorded Day 53)

This inventory was last recorded on Day 53. Day 54 checked dev index validity read-only.
Day 55 ran database fixtures on `booking_test` and `identity_test`, with no new data in `booking_db`.

- e2e flights from Days 51–53:
  - Day 51: 7 flights on 22–25 Dec, VN511–514;
  - Day 52: VN521, VN522, both cancelled and cascade-complete;
  - Day 53: VN53FC43 on 2027-01-15, on its own aircraft VN-RFC43.
- Postman data of four full runs, named by their run codes. No cleanup is needed: every run
  generates its own names.
