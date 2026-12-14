# Learnings

Personal notes on techniques and mechanisms this project actually uses — written in your own words, one file per topic.

**These English notes are the primary source** (decided Day 49A). [`vietnamese/`](./vietnamese/README.md) is a Vietnamese summary for quick review and interviews, derived from these notes and the day logs; where the two disagree, the English note wins and the Vietnamese one gets fixed.

## How this differs from the other folders

| Folder | Answers | Example |
|--------|---------|---------|
| `docs/adr/` | **Why** we chose X over Y | ADR-001 Outbox pattern |
| `.cursor/progress/` | **What** was built each day | DAY-40.md |
| `docs/learnings/` | **How** a technique works, and what is worth remembering | request tracing with `AsyncLocalStorage` |

## Index

| Note | Topic |
|------|-------|
| [request-tracing-with-async-local-storage.md](./request-tracing-with-async-local-storage.md) | `requestId`, `AsyncLocalStorage`, `correlationId` across services |
| [outbox-and-relay.md](./outbox-and-relay.md) | Atomic write + async delivery, at-least-once, ordering |
| [lazy-reconnect-publisher.md](./lazy-reconnect-publisher.md) | RabbitMQ publisher recovering after a broker restart |
| [domain-model-and-aggregates.md](./domain-model-and-aggregates.md) | Ubiquitous language, entity vs value object, aggregates as consistency boundaries, lifecycles |
| [object-level-authorization.md](./object-level-authorization.md) | BOLA, ownership scoped inside queries, 404 vs 403, expand → contract for a required column |
| [reference-data-and-seat-layouts.md](./reference-data-and-seat-layouts.md) | Natural vs surrogate keys, IANA time zones (validate on write), layout snapshot, input amplification |
| [validating-airports-and-seats.md](./validating-airports-and-seats.md) | Layered validation (shape → rules → DB), `ValidationResult`, collect-all-issues, interview Q&A |
| [flight-lifecycle-state-machine.md](./flight-lifecycle-state-machine.md) | State machine as a lookup table, guards, stored vs time-derived status, compare-and-set on status change |
| [exclusion-constraints.md](./exclusion-constraints.md) | Overlap rules across rows, GiST + `btree_gist`, `IMMUTABLE` wrapper, `40P01` deadlock on concurrent inserts |
| [evolving-event-contracts.md](./evolving-event-contracts.md) | Expand → contract for messages, optional fields, explicit payload mapping |
| [vietnamese/](./vietnamese/README.md) | Vietnamese review through Day 55, race conditions, interview questions and use cases |
| [all-or-nothing-holds-and-lock-ordering.md](./all-or-nothing-holds-and-lock-ordering.md) | Multi-row holds in one statement, the half-commit trap, `SKIP LOCKED` vs waiting, global lock order against `40P01`; Day 50: the ordered seat swap and a statement's snapshot |
| [hold-expiry-and-time-boundaries.md](./hold-expiry-and-time-boundaries.md) | Job vs derive-on-read vs deadline-in-`WHERE`, complementary `<=`/`>` boundary, batched `SKIP LOCKED` sweep, release lock order proved with a gate |
| [money-and-price-snapshots.md](./money-and-price-snapshots.md) | `Money` in whole đồng, `bigint` ↔ `number` safely, one fare per class, snapshot at hold time, `FOR SHARE` on the fares (and the CTE that must be read) |
| [payments-and-idempotency-keys.md](./payments-and-idempotency-keys.md) | Gateway outside the transaction (three phases), compensation by refund, record-before-act, Idempotency-Key claim + fingerprint, `json` vs `jsonb` for replays |
| [flight-search-local-dates-and-keyset.md](./flight-search-local-dates-and-keyset.md) | Local dates as a sargable UTC window, seats in one class, keyset cursors vs `OFFSET`, measuring before a read model, differential testing |
| [flight-cancellation-cascade.md](./flight-cancellation-cascade.md) | One short status change + a state-driven cascade job, the reason as data, the Day 47 deadlock hypothesis tested with a gated control, a confirm losing to a concurrent cancel |
| [report-snapshots-and-query-shaped-indexes.md](./report-snapshots-and-query-shaped-indexes.md) | Multi-statement report snapshots, query-shaped audit indexes, concurrent-index recovery and rollback, and personal data in the admin API |
| [refactoring-transaction-boundaries.md](./refactoring-transaction-boundaries.md) | Behavior-preserving refactors, transaction ownership, rejection commits, golden HTTP fixtures, test-database isolation and honest baseline evidence (Day 54; E is planned) |
| [debugging-test-failures.md](./debugging-test-failures.md) | Repeatable versus intermittent failures, revision and suite isolation, timer and socket controls, and R0 certification |

Add a row here whenever you add a note.

## File naming

`kebab-case.md`, named after the topic (e.g. `request-tracing.md`, `lazy-reconnect.md`).

## Suggested template

```md
# <Topic>

## The problem it solves
What hurts without it?

## How it works
Short explanation. Link to the real code (path + function name), not copies of it.

## Trade-offs / when NOT to use
What does it cost? When would it be over-engineering?

## Gotchas
Things that surprised you or broke.

## Related
ADR / Day / other learnings.
```

## Rules of thumb

- Point to code in `api/src/...` instead of pasting large blocks — code changes, links stay meaningful.
- Write the "when NOT to use" part; it is the most useful line a month later.
- One topic per file. Short is fine.
