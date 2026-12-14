# Phase E — Behavior-preserving application refactor

Status: [R0 certified on Day 55](../.cursor/progress/evidence/day-55-r0.md). Start E with E0 to
establish G0 before structural changes. The domain was delivered on Day 53.
There are no calendar estimates: split a large step into further learning days instead of widening
a commit. [Day 54](../.cursor/progress/DAY-54.md) holds the investigation and measurements;
[ADR-012](adr/012-behavior-preserving-refactor.md) is the proposed architecture decision.

## Contract and checkpoints

The product behavior stays the same: HTTP status/body/headers, authorization and error precedence,
state transitions, audit/outbox effects, lock order, payment phases and worker recovery boundaries.
The scope is typed in-process dispatch, selected behaviors, selective feature slices and late DI.
Command/query handlers share today's database and ports. There is no new read model/store.

- **D53:** `5195ea7`, the investigated code. It is not a green reference: 30 unit runs all had
  four simulator cancellations; three also had a booking API assertion failure. The historical
  flight API hang was not reproduced. API integration passed 309/309 once in 124.043 seconds.
- **R0 (certified):** `bcf8847`, verified by 30 consecutive 640/640 API unit runs and all five
  suites green. API integration passed 310/310 in all three runs. The
  [R0 record](../.cursor/progress/evidence/day-55-r0.md) pins the maintenance commits, counts and runtime.
- **G0 (pending at E0):** deterministic HTTP goldens, invariant scenario audit and fresh performance
  fixtures on R0's product behavior. Golden bodies must match across two captures.

The [Day 54 Step 4 contract](../.cursor/progress/DAY-54.md#step-4--safety-net-and-measurable-success-criteria)
is authoritative for the gates, sampling and normalization:

| Gate | Requirement |
|---|---|
| K1 | All five suites, build and source/test type checks pass; counts reconcile; status/raw-body/header goldens match |
| K2 | Positive concurrency cases satisfy global invariants; money uses the provider ledger; negative controls detect their expected violation; audit/outbox effects preserved |
| K3 | Complete 206-definition Postman collection passes twice consecutively; all folders and both runner parts covered; record extra Setup HTTP calls separately |
| K4 | Each measured candidate median C <= B + max(20% of B, 1 ms), with matched paired measurements; preserve SQL/transaction-count contracts |
| K5 | No migration-file changes or permanent schema/index changes in E; preserve the product and transaction contracts |

**ALL** below means K1–K5 before accepting an increment. While editing, run focused tests first.
E0 establishes G0's fresh K4 baseline rather than comparing against an as-yet nonexistent G0;
it changes test scaffolding only, and all other gates must pass. Every structural increment after
E0 compares against the pinned G0, not a newly blessed snapshot.

## Maintenance before E — separate changes

These are not structural E commits, and are not constrained to pretend today's migration recovery
or test defects are correct. Their intended repair and any observed behavior change must be explicit.

| ID | Scope | Completion evidence | Revert / failure consequence |
|---|---|---|---|
| M1 | Concurrent-index recovery and rollback procedure | Verify interrupted builds, including a valid earlier index and an INVALID later one; check definitions/indisvalid instead of accepting a name alone; verify rollback outside a transaction. Use an isolated guarded test database; do not drop/rebuild dev indexes as part of diagnosis | Revert this maintenance change only; retain the defect report and keep E blocked. Today's three dev indexes were valid when inspected; that does not prove recovery |
| M2 | Simulator test cancellation | Fix the demonstrated event-loop/timeout test-lifetime defect while retaining gateway outcome semantics; keep a focused regression and check the real-time failure-token paths | Revert only the repair if unverified; cancelled tests still mean a red reference. Do not hide the issue with suite force-exit or arbitrary delays |
| M3 | Booking API intermittent failures | Capture response body, route/request context and failing fixture for the 401/404/unexpected 201 observations; establish cause before choosing a fix; add a regression if the established defect needs one | Revert an unsupported repair and retain evidence. Do not attribute the failures to ports, JWT or simulator cancellation without proof |
| M4 | Certify R0 after the fixes | 30/30 complete API unit runs green, all five suites green, no cancelled/skipped tests, count ledger and runtime/configuration recorded; verify repair-specific checks | Any failed certification keeps R0 unset. Fix the known cause separately; do not start dispatch changes on an uncertified reference |

Day 55 completed M1 in `ca7e4cb`, M2 in `b559509` and M3 in `bcf8847`. M4 certified that revision,
with evidence committed separately in `38c24ac`. The HTTP control reproduced a pending request
against a silent peer. The older flight hangs lack a trace identifying the cause of either incident.
See the [Day 55 log](../.cursor/progress/DAY-55.md) for the repair checkpoints.

## Incremental E sequence

Use Strangler Fig at the route boundary: a migrated route calls the mediator once, and an unmigrated
route keeps its direct use-case call. Do not execute both paths for one command, and do not add a
runtime switch that lets a caller choose transaction policy. Leave HTTP mapping, middleware order
and status/body/header construction in place while changing dispatch.

Each listed route inside a grouped row is a **separate sub-increment and commit** with its own ALL
evidence and revert. Validation extraction, transaction transfer, file moves and DI conversion are
also separate changes. A row is an ordering group, not authorization for one large conversion.

| Step | Bounded scope | Completion beyond ALL | How to revert this increment |
|---|---|---|---|
| E0 — safety first | Golden HTTP harness for all 20 operations and refusal/replay branches; audit invariant scenario coverage; HTTP timing companion and fresh volume baselines. No production refactor | Establish G0 on R0; two captures agree; PostgreSQL-backed replay/snapshot cases; controls still fail in their intended way; identify every changed test count | Reverse only the test/evidence increment to R0; mark G0 absent and block structural work. Do not delete R0 maintenance repairs |
| E1 — dispatch core + one simple query | Minimal factory-based mediator, explicit typed registration and ordered behavior chain; migrate only ListAirports, with an empty chain initially | Wrong request/result pairings rejected by the type-facing API; duplicate/missing registrations caught before serving; exceptions and outcomes unchanged. Do not claim an empty pipeline has removed cross-cutting repetition | Restore the direct ListAirports call and its root wiring; remove only the newly unused core/registration from this increment |
| E2 — remaining ordinary queries | One route at a time: ListFlights, GetFlight, GetFlightSeatMap, SearchFlights, GetBooking, GetBookingByReference, ListBookings, GetLoadFactor, QueryAuditLog | Exact paging/cursor/local-time/error mapping and owner scope preserved; no new transaction or read-only policy inferred from query naming | Revert only that route's dispatch adapter and registration; other migrated routes continue through the mediator |
| E3 — audited manifest query | Dispatch GetFlightManifest, retaining its original read snapshot and later audit transaction | Snapshot race/control intact; audit failure sends no passenger data; exactly the existing audit occurs before response, with no outer transaction | Restore the direct manifest call; keep the adapter, isolation and audit implementation unchanged |
| E4 — one simple command | Dispatch RegisterAirport, still handler-owned transaction and validation | 201/409/422 and audit failure/rollback behavior match G0; no behavior extraction bundled into dispatch | Restore only the direct command call/registration; the original use case still owns its transaction |
| E5 — validation pilot | Move RegisterAirport's existing validator into its explicit behavior; no new validator/library | One validation execution; same ordered issues and early return; no IDs, clock-dependent construction or writes on invalid input; route error message unchanged | Return validation to the original use case and remove only this behavior binding; keep E4 dispatch |
| E6 — transaction pilot | Transfer only RegisterAirport's existing atomic write/audit callback to an explicitly registered transaction behavior | Validation and clock/ID preparation stay before transaction as before; exactly one owner; duplicate refusal changes no persistent state; audit failure rolls back. PostgreSQL checks confirm no nested transaction | Restore the original run() boundary and handler-owned registration together; keep the accepted validation and dispatch. No automatic transfer of other S candidates |
| E7 — more commands with retained ownership | RegisterAircraft, then OpenFlight, each separately; keep existing transaction ownership | Aircraft+layout+audit atomicity; duplicate behavior; OpenFlight's pre-read, captured clock and CAS stay in their current order. No expansion of the transaction pilot in this step | Restore that route's direct invocation and remove its dispatch binding only; leave previous commands migrated |
| E8 — audit/outbox commands | CreateFlight, then CreateBooking, separately; existing validators, transactions and domain audit/events remain owned by each use case | Flight reference reads stay before the write transaction; flight INSERT remains first write for the 40P01 mapping. Booking hold/refusal/reference retry is unchanged, with no partial write and the same audit/event payload | Revert only the selected dispatch change; no SQL, event contract or transaction boundary should need restoration because they were not changed |
| E9 — ordered locks and shared cancel core | ChangeSeat, then CancelBooking, separately; dispatch only the route-facing wrapper | Separate pre-locks, ordered seat locks, deadline/window checks, unchanged-seat no-audit path, paid refund intent and read-back remain intact. Cascade still calls the shared core directly inside its own transaction | Restore that route's direct call and root binding; never redispatch the shared core from the cascade or give it another owner |
| E10 — flight cancellation command | Dispatch CancelFlight; keep cascade/reconciliation jobs unchanged | Initial read and post-commit remainingBookings count stay on the same side of commit; retry remains 200 without duplicate audit; payment/cascade race matrix still passes | Restore direct CancelFlight wiring only; do not roll back booking/flight data or change the worker |
| E11 — PayForBooking last | Dispatch the route-facing payment use case; retain local phase 1, external gateway and shared phase-3 settlement | Same key/fingerprint/replay and 201/202/402/409 behavior; recorded rejection/refund intent commits; gateway outside transaction; settlement/reconciliation remain direct shared services; lease/fault/race checks pass | Restore direct payment route wiring and its registration. Do not wrap phases together or change settled money/state as a code rollback |
| E12 — selective Vertical Slice | After dispatch behavior is verified, move one feature's endpoint/request/handler organization at a time | URLs, route registration precedence (search before :id), auth/error middleware and mapping unchanged; feature ports/adapters and shared cancel core are not duplicated; tests retained through import moves | Reverse only this feature's file/import/route-registration move, preserving earlier behavior and dispatch commits |
| E13 — tsyringe last | After recording manual mediator wiring counts, move Composition Root registrations to value/factory providers, one group at a time | Keep business factories, typed dependencies and isolated application registration scope; validate handler completeness, object lifetimes, async startup and shutdown order before listen; rerun ALL and recount wiring | Restore the previous manual root/registry and remove only the container-specific bindings/dependency change introduced here; no service-locator calls in handlers |
| E14 — close E | Reconcile route/handler/transaction ownership manifests and final evidence; update architecture status and ADR-012 only to reflect verified implementation | All 20 operations mapped once; only the verified pilot is pipeline-owned unless an independently approved extension was added; ALL green; structural/wiring metrics compared honestly with G0 | If a gate fails, leave E open and revert the responsible last increment; documentation must not declare unfinished architecture implemented |

The ordering increases the scope of interactions being tested: dispatch without new policy,
audited read, one command, validation, one transaction transfer, outbox/locks/cancellation and finally
the payment workflow. E12/E13 are isolated organizational/wiring changes, not combined with business
migration. They are late because moving files or registrations would otherwise obscure the source
of a behavior failure. These are separate learning steps, not one Day 55 assignment.

## Route and ownership census

E1/E2/E3 account for all **11 read-facing operations** (1 + 9 + 1). E4/E7/E8/E9/E10/E11 account
for all **9 write-facing operations** (1 + 2 + 2 + 2 + 1 + 1). E5/E6 alter the existing pilot;
they do not add product operations. Classification by intent never grants a transaction policy:
the manifest is still an audited read with its two transactions.

Keep a per-increment manifest: operation, route, direct/mediated, handler, behavior bindings,
transaction owner, pre/post work, accepted revision and ALL evidence. Each route has one active
path. Queries and complex commands remain handler-owned. The other three S candidates from
Day 54 are eligibility evidence, not a promised automatic conversion; this plan transfers only
the RegisterAirport pilot. Expanding transaction/validation extraction requires its own isolated
increment, admission proof and an explicit plan/ADR update.

## Deliberately outside E

| Exclusion | Reason |
|---|---|
| Separate read store/materialized projection, MongoDB or denormalized counters | Current read medians under 12 ms in the scoped workload do not justify a second consistency problem |
| Generic transaction/audit behavior for all handlers | 4 simple candidates / 6 boundary adaptations / 1 multi-transaction run; business rejection can need a commit |
| Common leased/batched worker, moving jobs through mediator | Four claims have different ownership, lease, concurrency and rollback semantics; no measured common worker contract |
| Generic retries, notification bus or handler scanning | Not required for explicit dispatch and the selected behaviors; retries can change side-effect semantics |
| New validation library, response redesign, endpoints or domain rules | This phase changes organization/calling structure; keep established HTTP and business outcomes |
| Migration/schema/index changes or event contract cleanup | These require a behavior/data rollout of their own; even deprecated fields remain part of current contracts |
| Service split, saga, inbox, new observability stack or production tooling | These belong to F/G/H and their own evidence, per the roadmap |
| Global service locator or rewriting factories as decorated business classes | The container should change construction, not replace explicit dependencies throughout the domain |

Golden capture, invariant scenario auditing and HTTP timing are additions to the old E outline.
Separate-store CQRS and broad worker/transaction/audit abstraction are excluded; Vertical Slice is
selective; a local mediator is chosen; manual registration still precedes tsyringe. These scope
differences are recorded in [roadmap history](roadmap.md#roadmap-history). Phase order D/E/F/G/H is unchanged.

## Stop, rollback and interpretation

Use the [20-minute stop/revert rule](../.cursor/progress/DAY-54.md#stop-and-revert-rule).
An invariant/partial-commit failure immediately blocks acceptance; an unexplained behavioral
failure stops additional changes and triggers revert at the elapsed limit. Preserve evidence and
user work. Revert a specific code increment, not the database, golden reference or unrelated fixes.
If G0 fails too, repair the baseline separately before continuing.

Compare root wiring, registrations, navigation and genuinely interchangeable orchestration before
and after. Do not count a file move as proof that a later feature edit will touch fewer folders.
Actual feature-change locality remains to be observed in later work; lower line counts alone are
not a requirement or proof of a better architecture. Learning benefits and costs stay explicit.

## Next session

Start E0 on the certified `bcf8847` behavior. Capture golden responses twice, audit the invariant
scenarios and establish the timing baseline. Pin the G0 revision after the required gates pass.
Structural work begins with E1 after G0 is established.
