# Roadmap

**This is the only file that holds the detailed roadmap.** `CLAUDE.md`, `.cursor/progress/CURRENT.md`, `README.md` and `docs/architecture-overview.md` only summarize it and link here. When the plan changes, edit this file and add a line to [Roadmap history](#roadmap-history). Why the order changed belongs in an ADR, not here.

## Goal

The goal is a complete flight-booking system that a reviewer, such as a hiring manager, can read end to end.

- **Architecture:** the target architecture of the reference repo (`meysamhadeli/booking-microservices-expressjs`).
- **Domain:** a domain deep enough to be a real product, not a CRUD demo.
- **Timeline:** taking well past Day 100 is acceptable.

## Principles

- **Monolith first.** The domain is completed inside `api` before Flight and Booking are split into separate services. The split comes once the boundaries have been exercised by real use cases, not guessed up front.
- **Patterns need evidence.** An advanced pattern (CQRS, Mediator, Saga, …) is introduced only when either:
  - the codebase shows the pain it solves, or
  - there is an explicitly stated non-technical reason (e.g. portfolio value), written down as such.

## Definition of "complete"

A feature counts as complete only when all of these hold:

1. Its business rules are written down.
2. It has unit tests (fakes) and integration tests (Postgres).
3. It has a race test, if it writes contested data.
4. Every event it emits goes through the outbox.
5. It appears in the Postman collection and the docs.

## Standing disciplines

These carry over unchanged into every phase:

- Ports that can touch I/O are `Promise`-based from day one.
- Every new port gets a contract test (fake and Postgres adapter, [ADR-005](./adr/005-test-strategy-fakes-and-postgres-integration.md)).
- Database semantics are tested on real Postgres.
- OCC via conditional `UPDATE` for contested data ([ADR-004](./adr/004-optimistic-concurrency-control.md)).
- Every new event goes through the outbox ([ADR-001](./adr/001-outbox-pattern.md)).
- Large decisions get an ADR.
- Test counts are reconciled whenever tests are removed.

## Phases

### Done

| Phase | Days | What it built |
|---|---|---|
| **A. Foundations → messaging** | 1–30 | Express API, validation, tests, error envelope, persistence, repository + use cases, config, pagination, observability, health checks, auth, audit, transactions, migrations, Composition Root, jobs, Docker, RabbitMQ, outbox, DLQ, booking with OCC, npm workspaces, correlation IDs, ADRs |
| **B. Identity + Postgres** | 31–42 | Identity service, JWT login and verification, admin role, `api` migrated SQLite → Postgres/TypeORM (strangler fig, [ADR-006](./adr/006-sqlite-to-postgres-migration.md)), test strategy without SQLite, least-privilege Postgres roles |
| **D. Complete domain inside api** | 43–53 | Airports/aircraft, flight lifecycle, seat inventory and holds, passenger/price snapshots, payments/reconciliation, cancellation/seat changes/cascade, search and admin reports. Day 54 closes the retrospective and E assessment; maintenance defects remain tracked |

Phase D's product definition remains in [scope](./product/scope.md) and
[domain model](./product/domain-model.md#phase-d-order). Day 54 adds no endpoints or business rules.

### Ahead

**E. Command/query handlers + local mediator + selective Vertical Slice + tsyringe**

- Assessment completed on Day 54; [implementation plan](./phase-e-plan.md) and
  [ADR-012 draft](./adr/012-behavior-preserving-refactor.md). E implementation has not begun.
- Day 55 completed the entry repairs and [certified R0](../.cursor/progress/evidence/day-55-r0.md).
  The next session starts with E0 to establish G0.
- Safety reference G0 first: deterministic golden HTTP responses, invariant scenario audit and
  matched adapter/HTTP performance measurements before any structural change.
- Migrate one route at a time to a minimal local mediator; keep request/response behavior and
  existing business factories. Start validation and explicit transaction ownership with one
  RegisterAirport pilot; other transaction boundaries remain handler-owned unless proved separately.
- Organize selective operation/endpoint slices; keep shared feature ports/adapters/cores. Introduce
  tsyringe in Composition Root after manual mediator registration, with explicit lifetimes.
- No separate read model/store, generic worker, blanket transaction/audit behavior, migration,
  domain/HTTP/event redesign or service split. Apply Day 54's five acceptance gates and 20-minute
  stop/revert rule to every accepted increment. Full per-step scope, proof and rollback live in
  the plan; this roadmap does not duplicate the sequence.

**F. Service split**

- Passenger, Flight and Booking become separate services.
- Synchronous REST plus asynchronous events between them.
- Saga for cross-service workflows.
- Inbox pattern (durable consumer idempotency).

**G. Observability**

- OpenTelemetry, Jaeger, Prometheus, Grafana.

**H. Production-ready + portfolio**

- Joi validation, Swagger/tsoa, testcontainers, CI.
- Rate limiting, load testing.
- Refresh tokens.
- Deployment, demo documentation.

## Decisions deferred until they are reached

- Jest vs. staying on `node:test`. Decided at H, alongside testcontainers.
- Mediator implementation choice: decided on Day 54 — minimal local core, scoped in ADR-012
  (Proposed); no dependency was installed. Implementation and acceptance are E work.
- API Gateway (optional). Decided at F.

## Roadmap history

Each change was made because of evidence found while building, not as a reshuffle.

| When | Change | Why |
|---|---|---|
| Day 5–19 | Original plan: one feature per day, Day 19+ RabbitMQ | Each step was triggered by a pain the previous day exposed (e.g. Day 16 DI before jobs/broker made the object graph explode) |
| Day 31 | Postgres arrived early, for the new Identity service only, not `api` | A new service had no SQLite history to migrate, so it could start on the destination database cheaply |
| Day 35 | Strangler fig changed from "cut over per table" to "dev-complete each adapter, cut over once" | The four tables share one transaction boundary, so a per-table cutover would have broken atomicity |
| Day 40 → 41 | Cutover and SQLite deletion split into two days | Rollback had to stay a single `git revert`, and the test strategy without SQLite had to be decided first |
| Day 42B | The old "Group C = CQRS + Mediator, starting Day 43" replaced by phase D (domain first); CQRS moved to the start of E | Only ~5 use cases exist, too few to judge CQRS on evidence, and splitting services before the domain is stable risks a distributed monolith ([ADR-007](./adr/007-domain-before-advanced-patterns.md)) |
| Day 49A | Phase D step 6 split into 6a fares (Day 49A), 6b simulated payment (49B), 6c payment failures (49C) | BR-BOOK-03 was still open after step 5: flights had one `price_in_cents` (VND or USD) and bookings stored no price, so payment would have had no fixed amount to charge. Order of phases unchanged, so no ADR ([domain-model, Phase D order](./product/domain-model.md#phase-d-order)) |
| Day 54 | D marked delivered through Day 53; add separate maintenance R0 and golden/invariant/HTTP-performance G0 before E refactoring | Unit baseline had four cancellations in every one of 30 runs and additional assertions in 3; outcome-only tests missed byte differences. Safety work precedes structure ([plan](./phase-e-plan.md), [ADR-012 draft](./adr/012-behavior-preserving-refactor.md)) |
| Day 54 | CQRS narrowed to command/query conventions and existing read ports; exclude a separate read store/projection | Day 53 adapter medians below 12 ms in the scoped workload do not justify another consistency path |
| Day 54 | Choose a minimal local mediator; scope validation/transaction to explicit pilots; keep domain audit local and generic workers outside E | Eleven units screen as 4 simple / 6 boundary adaptations / 1 multi-transaction run; four workers have different claim/lease/external-call semantics; learning motive stated separately |
| Day 54 | Vertical Slice made selective; retain manual mediator registration before late tsyringe using factories | Existing feature folders already group code; mean spread 5.692 directories and 521-line/47-factory root justify a bounded comparison, not a promised improvement. Phase order D/E/F/G/H unchanged |
