# ADR-012: Refactor Application Dispatch Incrementally, Preserve Transaction Ownership

## Status

Proposed — Day 54 draft (2026-12-14). Planning direction selected; implementation has not begun.
Acceptance requires the evidence in the [phase E plan](../phase-e-plan.md), after baseline repairs.

## Context

Phase D is complete: bookings own seats and price snapshots; payment has an external gateway
between short transactions; cancellation and expiry use ordered locks; a state-driven cascade
and reconciliation recover unfinished work. E is a structural refactor of that behavior.

The [Day 54 evidence](../../.cursor/progress/DAY-54.md#step-2--expanded-evidence-tables) shows:

- Twenty route-facing operations, 25 application-level root factory calls, and 47 factory sites
  overall in a 521-line Composition Root; clocks and transaction runners are supplied 21 and
  14 times. That is real manual wiring, not 47 DI-container registrations.
- Thirteen phase D code commits touch a mean 5.692 top-level source directories, max 8; app.ts,
  bootstrap and postgres each appear in 12/13. Six feature folders and feature-local adapters
  already exist. Commits are not isolated user stories, so the count does not prove accidental coupling.
- Two dedicated read ports already serve search and reports. Day 53 adapter medians were below
  12 ms with one client and a warm cache. This does not measure concurrent HTTP performance or
  justify a separate read store.
- The eleven transaction/write/audit units mix whole use cases, an existing caller-owned core,
  a two-method settlement service, a batch run and a refund helper. Conservative screening gives
  4 simple transaction candidates, 6 boundary/entry adaptations and 1 excluded whole-run wrapper.
  Four SKIP LOCKED workers differ in lease, external calls, concurrency and commit boundaries.
- The reference is not green: 30 unit runs each cancelled four simulator tests and three had an
  additional booking assertion failure. Integration passed 309/309 once. Refactoring must wait
  for the separate repairs and safety reference.

### Technical motivations

Explicit typed dispatch can attach selected validation/transaction policy at one registration
point. Selective operation/endpoint slices can reduce central wiring edits. Later container
registration can address construction repetition. These are hypotheses to verify, not measured
benefits of an implementation already built. Existing request observability, audit/outbox ports,
read SQL and transaction design already solve important parts of the problem.

### Non-technical motivations

The project's documented learning and portfolio goal includes mediator, CQRS conventions,
Vertical Slice and DI. Learning their mechanisms and trade-offs is a reason to try a bounded
refactor even without evidence that the present direct calls cannot scale. Exact implementation
parity with the reference repository is not a product requirement, and is not presented as a
technical justification for another database or a general framework.

## Decision

Use a minimal factory-based in-process mediator and explicit command/query handlers, migrating
one route at a time with preserved behavior, optional per-operation behaviors, selective slices
and late Composition Root-only tsyringe; retain existing data models and explicit transaction ownership.

- Choose a local mediator now: typed request/response pairing, explicit handler registration,
  ordered opt-in behaviors and registration checks. No transport, notifications, scanning or retries.
- Keep unmigrated routes direct and migrated routes single-dispatch. Retain HTTP mappings,
  authorization precedence, actor/scope injection, exceptions and business outcome unions.
- Start with one validation pilot, RegisterAirport, then a separate transaction-ownership pilot
  for its existing atomic write/audit callback. Four eligible units do not imply four automatic transfers.
- Default transaction ownership is **handler-owned**. Pipeline ownership is a server-side opt-in
  requiring one preserved boundary, no nested owner, no partially written normal refusal and the
  PostgreSQL admission evidence. Commit on normal completion and roll back unexpected throws as
  the current runner does; do not infer rollback from HTTP status or a business-failure tag.
- Keep intentional rejection/compensation commits, manifest snapshot-plus-audit, payment phases,
  post-commit reads, shared cancel core, ordered pre-lock statements and worker transactions explicit.
  Domain audit and outbox stay inside their current atomic operation.
- Keep today's read ports/database. No separate read store/projection or generic worker in E.
- Organize slices around operations/HTTP wiring without duplicating shared ports/adapters/cores.
  Use tsyringe after manual mediator registration; preserve factories and explicit startup/shutdown.
- Establish repaired reference R0, then golden/invariant/performance reference G0 before structural
  work. Apply the five gates and stop/revert rule to every accepted increment.

The [implementation sequence](../phase-e-plan.md#incremental-e-sequence), fixtures, counts and
rollback details live in the plan/day log, not this decision record. The phase order remains D/E/F/G/H.

## Alternatives considered

- **Keep direct use-case calls throughout.** Lowest immediate complexity and a valid technical
  choice; it does not exercise the documented mediator/container learning goals. Retained as the
  incremental rollback path, rather than portraying it as broken.
- **Introduce all patterns in one conversion.** Makes failures hard to attribute, changes multiple
  boundaries together and makes a small rollback impractical.
- **Infer a transaction from command/query labels or roll back every failure.** Misclassifies the
  audited manifest and erases intentional FAILED/REFUND_PENDING responses. A full payment or worker
  wrapper also holds transactions across external work or replaces independent commits.
- **Adopt the reference MediatrJs implementation instead.** Exact library parity is not required;
  a small local core makes the selected mechanisms inspectable. No comparative implementation
  benchmark was run, and no claim is made that the alternative is defective. The trade-off is
  owning the local dispatch/typing/registration code ourselves.
- **Add a separate read model/database.** No demonstrated workload need; adds projection correctness
  to every contested write. Reconsider only when new measurements justify it.
- **Introduce tsyringe first or throughout handlers.** Hides registration growth before it is
  measured and couples business operations to resolution. Keep construction in the root instead.

## Consequences

### Positive

- Each change has a direct-call fallback and bounded scope; safety coverage precedes policy moves.
- Request/result typing and explicit registrations can make dispatch errors visible before serving.
- Existing transaction/audit/outbox semantics remain an admission constraint, not an inferred policy.
- The actual cost of manual registration can be compared with the later container version.

### Costs and risks

- Route-to-use-case navigation becomes less direct: go-to-definition may stop at send/token types,
  and a reviewer must inspect a registration to find the handler.
- Registration incompleteness or token/type erasure can move errors from compile time to runtime;
  startup checks and type-facing misuse checks are required, not guaranteed by the pattern's name.
- The local mediator is code we must maintain; adapters/behaviors may add more lines than they remove.
- The container introduces lifetime/token mistakes and isolation concerns. Factory providers still
  need explicit dependency wiring, so a 521-line root does not predict a particular reduction.
- Selective slicing changes imports/tests and can disguise genuine cross-feature coupling. Folder
  locality alone cannot demonstrate easier feature changes.
- Golden HTTP fixtures have maintenance cost; broad normalization or automatic updates would make
  the strongest safety check misleading. Full acceptance also includes two-minute integration and
  two Postman runs, so increments must be small enough for a useful feedback loop.
- No read-latency or throughput improvement is promised. The chosen performance allowance is a
  guard against regressions, not a production SLA or evidence about concurrent load.
