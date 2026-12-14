# Refactoring without changing transaction ownership

## The problem

A structural refactor succeeds when observable behavior stays unchanged. Moving direct use-case
calls behind a mediator can move a transaction boundary, alter an expected rejection, change
serialized HTTP output or hide a failing reference behind new snapshots. Day 54 investigated
phase D before planning E; mediator, golden tests and tsyringe are not implemented yet.

## Similar code is not yet a common contract

Day 53's eleven transaction/write/audit units mixed whole operations, a caller-owned cancel core,
a two-method settlement service, an expiry run and a private refund helper. Reading them gave
**4 simple candidates, 6 boundary adaptations and 1 whole-run exclusion** under the conservative
[Day 54 screen](../../.cursor/progress/DAY-54.md#a-inspect-the-11-write-side-units-individually).
The shared audit envelope does not make an unchanged seat, a paid cancel and a per-booking batch
the same audit policy. Four SKIP LOCKED claims also differ: reconciliation commits a lease before
external work, whereas expiry keeps the batch's claim and writes in one transaction.

## Preserve the owner and the exact boundary

Default to the use case owning its transaction. Transfer only an explicit atomic operation;
keep pre/post work on the same side and remove its old opening call. The
[runner](../../api/src/transactions/postgres-transaction-runner.ts) rejects nesting; disabling
that guard could hide a second independent connection rather than join the original transaction.

- [Settlement](../../api/src/payments/settle-payment.ts) may return a stored 402/409 after writing
  FAILED/REFUND_PENDING. Those are intended commits, not rollback instructions.
- [CancelFlight](../../api/src/flights/cancel-flight.ts) counts bookings after commit. Pulling the
  read inside changes what happens if it throws.
- [Expiry](../../api/src/bookings/expire-holds.ts) commits batches independently. A later audit
  failure should not undo earlier batches, as a whole-run wrapper would.

A transaction-pipeline candidate must not return a normal refusal after a partial write. Prove
this on PostgreSQL while allowing the caller to commit. Unexpected audit/outbox errors still
throw and roll back the atomic operation. Preserve separate pre-locks and lock order: one
transaction cannot refresh a stale statement snapshot.

## Build the reference before the abstraction

Repair known defects separately, then capture deterministic status/raw-body/header fixtures on
the repaired behavior. Use real PostgreSQL for response persistence/replay: Day 49B's jsonb
key reordering escaped structural equality. Control clocks/IDs before serialization; do not sort
body keys or erase every identifier. Keep data/effect/race assertions alongside golden fixtures.
Measure the actual HTTP/dispatch path too; adapter-only timing does not exercise the new layer.
Migrate one route/policy at a time with a small direct-call rollback path.

The [safety contract](../../.cursor/progress/DAY-54.md#step-4--safety-net-and-measurable-success-criteria)
and [phase E plan](../phase-e-plan.md) specify future golden/invariant/timing work, not completed tests.

## Lessons promoted from incidents

- **One suite process per shared integration database.** Day 49C's overlapping runs returned
  184/199 and 185/199 versus 199/199 alone. A `_test` guard protects dev data and per-file
  concurrency controls one invocation; neither isolates two suite processes.
- **Always release gates and transactions after assertion failure.** Day 53 left a gate transaction
  open and the next TRUNCATE waited. Use unconditional cleanup and bounded waits; process timeouts
  are a final safeguard, not the cleanup strategy.
- **Non-reproduction is not repair.** Day 54 saw the flight-test hang 0/30 times, yet every run
  cancelled four simulator tests and three had extra assertions. Preserve exit status and
  fail/cancelled/skipped counts; a finished process is not a green suite.

These standing rules were previously scattered in day logs; they are recorded here as reusable
guidance, in addition to the eighteen rules inventoried during the retrospective. For controls
that deliberately create invalid state, assert the intended violations instead of an empty set.

## Measured results versus chosen policy

On unchanged `5195ea7`: unit median **5.110 s** over 30 runs, **0/30 green**; API integration
**309/309** once in **124.043 s**. Thirteen code commits averaged **5.692** source directories,
max **8**. Root: **521 lines / 47 factory sites**, not 47 container registrations. Day 53 read
medians were below 12 ms with one client and warm cache, not a concurrent HTTP benchmark.

The twenty-minute investigation limit and `C <= B + max(20% B, 1 ms)` allowance are chosen policy,
not new benchmark results or a production SLA. A file move alone does not prove better feature locality.

## Costs / when not to apply

Direct calls and explicit factories are a valid alternative. Dispatch adds indirection/catalog
maintenance; a local mediator is code we own; a container adds token/lifetime risks. State a
learning motive when that is the reason to try a bounded change. Do not add another read store or
a generic worker just to match a reference. Do not loosen assertions, update goldens or redesign
business failures to satisfy the framework; preserve evidence and revert unexplained regressions.

## Interview questions

- *Why not roll back every business failure?* A rejected payment and refund promise must survive
  the request. Outcome tags are not transaction policy.
- *What proves the refactor worked?* Stable HTTP, state/effect/race contracts, complete workflows,
  matched performance and unchanged schema against a repaired pinned reference.
- *Why mediator if direct calls work?* A bounded pipeline experiment and explicit learning goal;
  measure the benefit rather than infer it from the name.

## Related

[ADR-012 draft](../adr/012-behavior-preserving-refactor.md), [phase E plan](../phase-e-plan.md),
[payments](payments-and-idempotency-keys.md), [locks/snapshots](all-or-nothing-holds-and-lock-ordering.md).
