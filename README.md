# Booking System Evolution

Learning project: grow a booking backend from a single Express API toward microservices — without copying the final architecture early.

## Roadmap

Done so far: **A** foundations → messaging (Day 1–30), **B** Identity + Postgres (Day 31–42),
**D** booking domain (Day 43–53). Day 54 completed the retrospective and E plan. Ahead:

| Phase | Focus |
|---|---|
| **E** | Command/query handlers, local mediator, selective Vertical Slice, late tsyringe — safety reference first, no separate read store |
| **F** | Split into Passenger / Flight / Booking services — REST + events, Saga, Inbox |
| **G** | Observability — OpenTelemetry, Jaeger, Prometheus, Grafana |
| **H** | Production-ready + portfolio — validation lib, OpenAPI, testcontainers, CI, rate limiting, deploy |

Details, principles and why the order is what it is: [docs/roadmap.md](docs/roadmap.md) · [ADR-007](docs/adr/007-domain-before-advanced-patterns.md).

The [phase E plan](docs/phase-e-plan.md) and [ADR-012 draft](docs/adr/012-behavior-preserving-refactor.md)
describe future work, not implemented architecture. Day 54's 30 API unit runs had four simulator
cancellations each and three additional booking assertion failures; those maintenance defects
must be repaired before refactoring. API integration passed 309/309 once. Current evidence and
next steps are in [.cursor/progress/CURRENT.md](.cursor/progress/CURRENT.md).

## Architecture

```text
/ (npm workspaces root)
  packages/contracts/         ← @booking-flight-system/contracts (shared event types)
  api/                        ← @booking-flight-system/api (flights + bookings HTTP, outbox relay)
  services/identity/          ← register / login, issues JWTs (identity_db)
  services/flight-notifier/   ← RabbitMQ consumer (flight-created, booking-held, booking-expired, booking-created)

docker-compose.yml
  ├── app              (build context: ., Dockerfile: api/Dockerfile)
  ├── flight-notifier  (build context: ., Dockerfile: services/flight-notifier/Dockerfile)
  ├── rabbitmq
  └── postgres         (identity_db + booking_db, one dedicated role each)

identity runs with `npm run dev` (no compose service yet).
api's outbox table in booking_db bridges api ↔ RabbitMQ (eventual delivery).
```

Object creation happens only in the Composition Root. Routes and use cases receive dependencies; they do not `new` infrastructure themselves.

## Configuration

| Variable | Required | Default | Meaning |
|----------|----------|---------|---------|
| `PORT` | No | `3000` | HTTP listening port (`1–65535`) |
| `POSTGRES_HOST` | No | `localhost` | Postgres host (`postgres` inside compose) |
| `POSTGRES_PORT` | No | `5432` | Postgres port |
| `BOOKING_POSTGRES_USER` | Yes | none | api's own role on `booking_db` (not identity's `POSTGRES_USER`) |
| `BOOKING_POSTGRES_PASSWORD` | Yes | none | Password for that role |
| `BOOKING_POSTGRES_DB` | No | `booking_db` | api's database; `npm run test:integration` sets `booking_test` |
| `JWT_SECRET` | Yes | none | Shared with Identity to verify Bearer JWTs (≥32 chars) |
| `RABBITMQ_URL` | No | `amqp://guest:guest@localhost:5672` | AMQP URL (`rabbitmq` host inside compose) |
| `PAYMENT_SIMULATOR_DELAY_MS` | No | `0` | How long the simulated gateway takes per charge and per refund (`0–60000`); only for watching a payment race by hand |
| `PAYMENT_GATEWAY_TIMEOUT_MS` | No | `10000` | How long the api waits for the gateway before the outcome is unknown (`1–20000`); reconciliation takes the payment over 30 s later (Day 49C) |
| `PAYMENT_RECONCILIATION_MARGIN_MS` | No | `30000` | How long after the gateway timeout reconciliation may take a `PROCESSING` payment (Day 50). Startup refuses a margin below 5000 (the settle budget) or a timeout + margin of 60000 or more (BR-PAY-07) |

The payment timings are checked together at startup, like `JWT_SECRET`: a combination that breaks Decision 15's inequalities stops the app with a message naming the inequality and the values.

`JWT_SECRET` is required at startup. The application fails fast if it is missing, blank, or shorter than 32 characters.

`RABBITMQ_URL` defaults for local `npm run dev` against compose-mapped port `5672`. Compose sets `amqp://guest:guest@rabbitmq:5672` for the `app` service.

Precedence:

```text
Operating-system environment
  → .env (if loaded)
    → Application defaults (PORT, POSTGRES_HOST, POSTGRES_PORT, RABBITMQ_URL)
```

Local setup:

```bash
cp .env.example .env
# set JWT_SECRET (openssl rand -base64 32)
npm install          # root — installs all workspaces, builds contracts
npm run dev --workspace=@booking-flight-system/api
```

Do not commit `.env`. Only commit `.env.example` with placeholder values.

## Authentication

Identity (`services/identity`, port `3001`) issues JWTs: `POST /api/identity/register`, then `POST /api/identity/login`. `api` verifies them with the shared `JWT_SECRET`.

| Endpoint | Credential |
|---|---|
| `GET /live`, `GET /health`, `GET /ready` | none |
| `GET /api/flights`, `GET /api/flights/search`, `GET /api/flights/:id` | none |
| `GET /api/airports` | none |
| `GET /api/whoami` | any valid JWT |
| `POST /api/flights`, `POST /api/flights/:id/open` | JWT with `role=admin` |
| `POST /api/airports`, `POST /api/aircraft` | JWT with `role=admin` |
| `POST /api/flights/:flightId/bookings` | JWT with `role=user` (an admin gets `403`); the booking's owner is the token's `sub` |
| `GET /api/bookings` | any valid JWT — a user sees their own bookings, an admin sees all |
| `GET /api/bookings/:id`, `GET /api/bookings/by-reference/:reference` | any valid JWT — owner or admin |
| `DELETE /api/bookings/:id` | JWT with `role=user`, owner only |
| `PUT /api/bookings/:id/passengers/:position/seat` | JWT with `role=user`, owner only (Day 50) |
| `POST /api/bookings/:id/payments` | JWT with `role=user`, owner only (an admin gets `403`) |

Promote an account to admin once with `npm run promote-to-admin -- <email>` in the identity workspace, then log in again to get a token carrying the new role.

**Object-level authorization (Day 44).** Checking the role is not enough: a booking id must also belong to the caller. Ownership is enforced inside the repository queries through a `BookingAccessScope` (`owner` or `admin`), on every query of a flow, including the follow-up read that only picks an error. Another account's booking therefore answers exactly like one that does not exist: `404 BOOKING_NOT_FOUND`, never `403` or `409`, so its existence is not revealed (BR-AUTH-02 in [docs/product/domain-model.md](docs/product/domain-model.md)). A malformed id is also `404`.

Booking request:

```http
POST /api/flights/:flightId/bookings
Content-Type: application/json

{ "passengers": [ { "name": "Nguyen Van A", "seat": "12A" }, { "name": "Tran Thi B", "seat": "12B" } ] }
```

Responses: `201` created with `Location: /api/bookings/:id` (a `HELD` booking, see [Multi-passenger holds](#multi-passenger-holds-and-booking-references-day-48a)), `409 NOT_ENOUGH_SEATS`, `409 SEATS_UNAVAILABLE`, `409 SALES_CLOSED` (the flight is not `OPEN`: not opened yet, cancelled, or within 1 hour of departure — Day 46), `404` flight not found, `422` validation error. `DELETE /api/bookings/:id` returns `200` with `{ booking, refund }` (`204` until Day 50, see [Cancellation and seat change](#cancellation-and-seat-change-day-50)), then `409` on the owner's second cancel, `404` for an unknown id or another account's booking. `GET /api/bookings` uses the same `page`/`pageSize` rules as flights, newest first.

Missing/invalid/expired JWT on protected routes returns `401 Unauthorized` with `WWW-Authenticate: Bearer`. A valid JWT with the wrong role returns `403 Forbidden`.

## Reference data: airports and aircraft (Day 45)

```http
POST /api/airports
{ "code": "dad", "name": "Da Nang International", "city": "Da Nang", "timeZone": "Asia/Ho_Chi_Minh" }

POST /api/aircraft
{ "registration": "VN-A321", "model": "Airbus A321",
  "seatLayout": { "cabins": [
    { "fareClass": "BUSINESS", "fromRow": 1, "toRow": 2, "seatLetters": "ACDF" },
    { "fareClass": "ECONOMY",  "fromRow": 3, "toRow": 7, "seatLetters": "ABCDEF" } ] } }
```

- Airport codes and registrations are upper-cased before saving, so `dad` and `DAD` collide (`409 AIRPORT_ALREADY_EXISTS` / `409 AIRCRAFT_ALREADY_EXISTS`).
- `timeZone` is an IANA name, never an offset (`+07:00` → `422`). It is validated on write only and stored as given.
- The layout is sent compactly and expanded into one `seats` row per position (primary key `aircraft_id, row, letter`). Overlapping cabins → `422` naming the duplicated seat (e.g. `12A`). Size limits (rows 1–99, ≤ 10 letters from `A`–`K`, ≤ 10 cabins, ≤ 900 seats) are checked **before** expansion. The aircraft and its seats are written atomically.
- `POST /api/aircraft` answers seat counts per fare class, not the expanded seats. Neither write sets `Location`: there is no GET-by-id route yet.
- `GET /api/airports` is public, ordered by code, with the same pagination as flights.
- Flights reference them since Day 46 (next section). No events are published for reference data, since nothing consumes them.
- Dev seed: `npm run seed:reference --workspace=@booking-flight-system/api` adds 25 airports (12 Vietnamese, 13 international including DST zones such as `Europe/London` and `Australia/Sydney`) and 8 aircraft (single- and two-class layouts, one with no row 13). It skips anything that already exists and writes no audit rows.

Rules: BR-REF-01..06 in [docs/product/domain-model.md](docs/product/domain-model.md).

## Flights: references and lifecycle (Day 46)

```http
POST /api/flights
{ "flightNumber": "VN461", "origin": "SGN", "destination": "HAN", "aircraftRegistration": "VN-A323",
  "departureAt": "2026-11-20T08:00:00+07:00", "arrivalAt": "2026-11-20T10:00:00+07:00",
  "fares": { "ECONOMY": 1500000, "BUSINESS": 4200000 } }

POST /api/flights/:id/open
```

- **Breaking change to the create body.** `origin`/`destination` must be registered airports and `aircraftRegistration` a registered aircraft; every unknown one is reported at once (`422 UNKNOWN_AIRPORT` / `UNKNOWN_AIRCRAFT`). `availableSeats` is no longer accepted (`422 UNSUPPORTED_FIELD`): it starts at the aircraft's seat count.
- **One aircraft, one flight at a time** (BR-FLT-03/08): an aircraft is busy from departure until arrival + 45 minutes, a half-open window, so the next flight may leave exactly 45 minutes after landing. A clash answers `409 AIRCRAFT_UNAVAILABLE`. The database decides, through the exclusion constraint `EXCL_flights_aircraft_schedule` (GiST on `aircraft_id` and the occupancy range, ignoring `CANCELLED` flights), so two admins racing for the same aircraft cannot both win.
- **Lifecycle.** A new flight is `SCHEDULED` and cannot be booked. `POST /api/flights/:id/open` (admin) moves it to `OPEN` while departure is more than 1 hour away: `200` with the flight, `409 INVALID_FLIGHT_STATUS` with `details[0].code` = `NOT_ALLOWED` or `DEPARTURE_TOO_SOON`, `409 FLIGHT_STATUS_CHANGED` if a concurrent change won (compare-and-set on the stored status), `404` for an unknown or malformed id. Audited as `FLIGHT_OPENED`; no event.
- **Only `SCHEDULED`, `OPEN` and `CANCELLED` are stored.** `CLOSED` (from 1 hour before departure) and `DEPARTED` are derived from the clock on every read and every seat hold ([ADR-008](docs/adr/008-time-derived-flight-status.md)), so they are right at any moment without a job. `GET /api/flights(/:id)` returns this effective `status`.
- **Booking** holds a seat only while the effective status is `OPEN`; the condition is part of the seat-hold `UPDATE` itself, so a flight cannot close between a check and the write → otherwise `409 SALES_CLOSED`.
- Responses keep `origin`/`destination` as IATA codes (read through a join, not stored) and add `originAirportId`, `destinationAirportId`, `aircraftId`, `status`.
- **Cancelling** a `SCHEDULED`, `OPEN` or `CLOSED` flight: `POST /api/flights/:id/cancel` (admin), Day 52 — see [Flight cancellation cascade](#flight-cancellation-cascade-day-52).
- **Admin reports** (manifest, load factor, audit log), Day 53 — see [Admin reports](#admin-reports-day-53).

Rules: BR-FLT-01..08 in [docs/product/domain-model.md](docs/product/domain-model.md).

## Seat inventory and seat map (Day 47)

```http
GET /api/flights/:id/seats
→ 200 { "flightId": "…", "rows": [ { "row": 1, "seats": [ { "code": "1A", "fareClass": "BUSINESS", "status": "HELD" }, … ] }, … ] }
```

- **Each flight owns its seats.** Creating a flight copies its aircraft's layout into `flight_seats` (one row per position, `AVAILABLE`) in the same transaction, so a later layout change cannot touch seats already sold (BR-SEAT-03). Existing flights were migrated expand → backfill → contract, refusing to finish if a flight's bookings did not fit its seats.
- **`availableSeats` is derived, not stored.** `GET /api/flights(/:id)` counts the flight's `AVAILABLE` seats in the same query as the page (a scalar subquery served by the partial index `idx_flight_seats_available`, so a sold-out flight shows `0` instead of disappearing). The `flights.available_seats` column is gone.
- **Booking holds concrete seats** (since Day 48A one per passenger, next section). Cancelling releases them in the same statement that cancels the booking.
- **Concurrency.** A system-picked hold is one statement: `SELECT … FOR UPDATE OF seat SKIP LOCKED FOR SHARE OF flight` then `UPDATE … SET status = 'HELD'`. Concurrent bookings take different seats instead of queueing on the same one; the flight row is share-locked so its sales window cannot change mid-claim ([ADR-004 addendum](docs/adr/004-optimistic-concurrency-control.md)). A check ties `booking_id IS NOT NULL` to a non-`AVAILABLE` status.
- **The seat map is public** (like the flight) and carries no booking id, owner or passenger — only code, fare class and status (`AVAILABLE`, `HELD`, `BOOKED`). Unknown or malformed id → `404 FLIGHT_NOT_FOUND`.

Rules: BR-SEAT-01/03 and Decisions 3 and 10 in [docs/product/domain-model.md](docs/product/domain-model.md).

## Multi-passenger holds and booking references (Day 48A)

```http
POST /api/flights/:flightId/bookings
{ "passengers": [ { "name": "Bob Tran" }, { "name": "Lan Tran" }, { "name": "Minh Tran" } ] }
→ 201 { "id": "…", "reference": "K7Q4PZ", "status": "HELD", "holdExpiresAt": "…+15 min",
        "passengers": [ { "name": "Bob Tran", "seat": "1A" }, … ], … }

GET /api/bookings/by-reference/K7Q4PZ
```

- **Breaking change to the booking body.** `{ "passengerName": … }` is replaced by `passengers`: 1 to 9 (BR-BOOK-01, counted before any passenger is read), each with a non-empty `name`. Either every passenger names a `seat` (`12A`) or none does (BR-BOOK-09); with none the system holds the lowest free seats in (row, letter) order — since Day 51 of the `fareClass` the body names (required then, see Day 51). The old body answers `422 UNSUPPORTED_FIELD`.
- **All or nothing** (BR-SEAT-02): either every passenger gets a seat or no seat is held. `409 NOT_ENOUGH_SEATS` (system-picked), `409 SEATS_UNAVAILABLE` with the taken seat codes in `details` (chosen; never who holds them), `422 UNKNOWN_SEAT` for a code the flight does not have, `422 MIXED_SEAT_SELECTION`, `422 DUPLICATE_SEAT`, `422 INVALID_PASSENGER_COUNT`. `FLIGHT_SOLD_OUT` is gone.
- **A new booking is `HELD` for 15 minutes** (`holdExpiresAt`, BR-BOOK-04) and its seats show `HELD` on the map. Existing bookings were migrated `active → CONFIRMED`, `cancelled → CANCELLED`. A `HELD` booking can be cancelled until its hold expires (Day 48B, below); its passengers keep the seat codes they had, as history.
- **Booking reference** (BR-BOOK-05): 6 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no `0/O`, `1/I`), unique (`UQ_bookings_reference`). A clash is drawn again, up to 5 times, inside the same transaction (`INSERT … ON CONFLICT DO NOTHING` keeps it usable). `GET /api/bookings/by-reference/:reference` follows the same ownership rule as by id: another account's or a malformed reference → `404 BOOKING_NOT_FOUND`.
- **Concurrency.** Each hold is a single statement. System-picked seats use `SKIP LOCKED` and a count check in the `UPDATE`'s own `WHERE`, so finding fewer seats than passengers writes nothing. Chosen seats are locked **in (row, letter) order, whatever order the request lists them in**, so `[12A, 12B]` and `[12B, 12A]` cannot deadlock (race tests in `postgres-booking-hold-race.integration.test.ts`).
- **Event `booking-held`** replaces `booking-created` for new bookings (`reference`, `holdExpiresAt`, passengers with seats). flight-notifier consumes it and still consumes `booking-created` for messages sent before Day 48A.

Rules: BR-BOOK-01/02/04/05/09, BR-SEAT-02 and Decision 11 in [docs/product/domain-model.md](docs/product/domain-model.md).

## Hold expiry (Day 48B)

A `HELD` booking expires at `holdExpiresAt` (15 minutes after the hold, BR-BOOK-04). Three places care, each in its own way (Decision 12):

- **Reads derive it.** From the deadline on, `GET /api/bookings/:id`, `/by-reference/:reference` and `GET /api/bookings` show the booking as `EXPIRED`, even if the row still says `HELD`.
- **Decisions check it themselves.** `DELETE /api/bookings/:id` on a lapsed hold answers `409 BOOKING_EXPIRED` and writes nothing — before or after the job swept it. Another account still gets `404`. The boundary is exact (BR-BOOK-10): at instant `t` a hold is expired when `holdExpiresAt <= t`; cancel and payment (Day 49B) need `holdExpiresAt > t`.
- **A job frees the seats.** `booking-hold-expiry-job` runs every 60 s: batches of 50 lapsed holds, at most 20 batches per run, each batch one transaction that marks them `EXPIRED`, releases their seats, writes a `BOOKING_EXPIRED` audit entry (actor `system` / `booking-hold-expiry`) and a `booking-expired` event per booking. Batches are taken with `FOR UPDATE SKIP LOCKED`, so several instances can sweep at once without waiting on or double-expiring each other. A run that hits its batch limit logs `booking_hold_expiry_backlog`.

```http
DELETE /api/bookings/:id        (hold lapsed)
→ 409 { "error": { "code": "BOOKING_EXPIRED", "message": "Booking hold has expired" } }
```

- **Cancel vs expiry at the same moment**: each is one conditional `UPDATE` on the booking row, on complementary sides of the boundary; the row lock lets one through and the other matches nothing. Exactly one end, one audit entry, one event, seats released once (race tests in `postgres-booking-expiry-race.integration.test.ts`).
- **Seat lock order**: cancel and expiry lock a booking's seats in `(row, letter)` order before releasing them — the order a chosen-seat hold locks them in — so a release and a hold on the same seats cannot deadlock (race test E forces the interleaving; the reversed order deadlocks every round).
- **Shutdown** waits for a job run in progress: `JobScheduler.stop()` resolves once the run's transaction is done, then the publisher and the database close.

Rules: BR-BOOK-04/10, Decision 12 in [docs/product/domain-model.md](docs/product/domain-model.md).

## Fares and the price snapshot (Day 49A)

```http
POST /api/flights
{ …, "aircraftRegistration": "VN-A321", "fares": { "ECONOMY": 1500000, "BUSINESS": 4200000 } }
→ 201 { …, "fares": { "ECONOMY": { "amount": 1500000, "currency": "VND" },
                      "BUSINESS": { "amount": 4200000, "currency": "VND" } } }

POST /api/flights/:flightId/bookings
{ "passengers": [ { "name": "Bob Tran", "seat": "1A" }, { "name": "An Le", "seat": "3A" } ] }
→ 201 { …, "passengers": [
          { "name": "Bob Tran", "seat": "1A", "fareClass": "BUSINESS", "price": { "amount": 4200000, "currency": "VND" } },
          { "name": "An Le", "seat": "3A", "fareClass": "ECONOMY", "price": { "amount": 1500000, "currency": "VND" } } ],
        "total": { "amount": 5700000, "currency": "VND" } }
```

- **One fare per fare class, in whole VND.** Amounts are đồng, never ×100 (VND has no subunit in use; BR-MONEY-01). The request carries plain numbers; responses carry `Money` (`{ amount, currency }`). Stored in `flight_fares (flight_id, fare_class)` as `bigint`, capped at 2^53 − 1 by a `CHECK` so every amount is exact as a JS number; the adapter converts the string `pg` returns and throws on anything else.
- **Breaking change to the create body.** `fares` is required; `priceInCents` and `currency` answer `422 UNSUPPORTED_FIELD`. A fare must exist for every class the aircraft has seats in and for no other (BR-FLT-09): `422 MISSING_FARE` / `422 FARE_CLASS_NOT_ON_AIRCRAFT`, reported with unknown airports/aircraft. Also `422 INVALID_FARES`, `INVALID_FARE_CLASS`, `INVALID_FARE`.
- **Reads.** `GET /api/flights(/:id)` return `fares` (one query per page for every fare); the seat map carries `fares` once at the top, not on every seat.
- **The price is copied when the seats are held** (BR-BOOK-03, Decision 13). Each passenger stores the fare class and fare of their seat; the booking's `total` is the sum, derived on every read, never stored. A later fare change does not reach existing bookings.
- **Concurrency.** The hold statement reads the flight's fares `FOR SHARE`: a fare change (an `UPDATE flight_fares`) waits for holds in progress, and a hold arriving during an uncommitted change waits for it, then takes the new fares. Without the lock a booking could commit after a fare change with the old fare (race tests B1/B2 in `postgres-fare-snapshot.integration.test.ts`, with controls).
- **No endpoint changes a fare yet.** To try the snapshot: `docker compose exec -T postgres psql -U booking -d booking_db -c "UPDATE flight_fares SET amount_vnd = 2000000 WHERE flight_id = '<id>' AND fare_class = 'ECONOMY'"`, then read an older booking (unchanged) and book again (new fare).
- **Existing data** was migrated expand → backfill → contract: a `VND` flight's `price_in_cents` became its ECONOMY fare unchanged (it already held đồng); BUSINESS fares and `USD` flights could not be derived, so the contract migration refused with the list until they were set by hand. Passengers of earlier bookings were priced at migration time.
- **Events.** `flight-created` gains `fares`; `priceInCents` (the ECONOMY fare, else the lowest) and `currency: "VND"` are still sent and deprecated. `booking-held` gains each passenger's `fareClass`/`price` and the `total`. Both additions are optional in the parsers.

Rules: BR-MONEY-01, BR-FLT-09, BR-BOOK-03 and Decision 13 in [docs/product/domain-model.md](docs/product/domain-model.md).

## Payment with an Idempotency-Key (Day 49B)

```http
POST /api/bookings/:id/payments
Idempotency-Key: 6f1c2a7e-pay-1
{ "paymentMethodToken": "tok_success", "amount": { "amount": 3000000, "currency": "VND" } }
→ 201 { "payment": { "id": "…", "bookingId": "…", "status": "SUCCEEDED",
                     "amount": { "amount": 3000000, "currency": "VND" },
                     "providerReference": "sim_ch_…", "createdAt": "…" },
        "booking": { …, "status": "CONFIRMED" } }

(same key, same body again) → the identical 201, plus  Idempotent-Replayed: true
```

- **Simulated gateway.** `tok_success` is charged; `tok_decline` and any other token are declined (`card_declined` / `unknown_payment_method`). It runs in the process. `PAYMENT_SIMULATOR_DELAY_MS` slows every charge and refund, to watch a race by hand; since Day 49C a call is cut at `PAYMENT_GATEWAY_TIMEOUT_MS`, and four more tokens reproduce failures (see Day 49C below).
- **Three phases, the gateway outside any transaction** ([ADR-009](docs/adr/009-external-calls-outside-transactions.md), Decision 14). Phase 1 (short transaction) claims the key, checks the booking and records a `PROCESSING` payment. Phase 2 calls the gateway with nothing locked. Phase 3 (short transaction) records the outcome and confirms the booking: `HELD → CONFIRMED`, seats `HELD → BOOKED`, `booking-confirmed` through the outbox. Measured (race test E, a 1 s charge): with the charge inside one transaction a cancel waits ~0.9 s and the expiry job skips the locked booking; with three phases the cancel takes 2–11 ms.
- **The race with expiry and cancel.** Confirmation is decided at phase 3 with BR-BOOK-10's `holdExpiresAt > now`. If the booking expired or was cancelled while the gateway charged, the payment becomes `REFUND_PENDING` and the request answers `409 BOOKING_NOT_PAYABLE` at once; since Day 49C the reconciliation job makes the refund (on Day 49B the request did, after its commit). To make that rare, a payment only **starts** while the hold has more than 60 s left (BR-PAY-07).
- **Idempotency-Key.** Required, 1–255 visible ASCII characters, scoped to the account. The final answer (`201`, `402`, `409 BOOKING_NOT_PAYABLE`, `404`) is stored with the key in the same transaction as the outcome, as `json` so a replay is byte for byte the first response. The same key with a different body (fingerprint: SHA-256 of method, path and validated body, keys sorted) is `422 IDEMPOTENCY_KEY_REUSED`; while the first request is still running, `409 IDEMPOTENCY_KEY_IN_PROGRESS`. Validation errors, `PAYMENT_AMOUNT_MISMATCH` and `PAYMENT_IN_PROGRESS` are not stored: the key stays usable.
- **Two keys, one booking** (two tabs): at most one `PROCESSING` and one `SUCCEEDED` payment per booking (partial unique indexes); the second gets `409 PAYMENT_IN_PROGRESS`.

| Answer | When |
|---|---|
| `201` | Charged and confirmed |
| `202` | The gateway's answer is unknown (Day 49C): payment `PROCESSING`, not stored; retry with the same key for the final answer |
| `402 PAYMENT_DECLINED` | Declined; the booking stays `HELD`, pay again with a new key |
| `409 BOOKING_NOT_PAYABLE` | Not `HELD`, hold lapsed, 60 s or less left, or lost to expiry/cancel during the charge (then refunded by the job) |
| `409 IDEMPOTENCY_KEY_IN_PROGRESS` / `409 PAYMENT_IN_PROGRESS` | The same key / another key is paying this booking right now |
| `422 IDEMPOTENCY_KEY_REQUIRED` / `IDEMPOTENCY_KEY_REUSED` / `PAYMENT_AMOUNT_MISMATCH` / `VALIDATION_FAILED` | Key missing / reused with another body / amount ≠ total / malformed key or body |
| `404 BOOKING_NOT_FOUND` / `403` | Another account's booking / an admin |

No `Location` and no `GET` for a payment: no story reads one. Rules: BR-PAY-01..07 and Decision 14 in [docs/product/domain-model.md](docs/product/domain-model.md).

## Payment failures and reconciliation (Day 49C)

```http
POST /api/bookings/:id/payments          (the provider charges, but its answer never arrives)
Idempotency-Key: 6f1c2a7e-pay-2
{ "paymentMethodToken": "tok_lost_response", "amount": { "amount": 3000000, "currency": "VND" } }
→ 202 { "payment": { "id": "…", "status": "PROCESSING", "providerReference": null, … } }   after the timeout

(same key, at once)          → 409 IDEMPOTENCY_KEY_IN_PROGRESS   no second charge
(same key, once reconciled)  → 201 …SUCCEEDED…, Idempotent-Replayed: true
```

- **Three results, not two** ([ADR-010](docs/adr/010-payment-reconciliation.md), Decision 15). A gateway call is charged, declined, or **unknown**: the adapter cuts it at `PAYMENT_GATEWAY_TIMEOUT_MS` and answers `unknown`. Unknown is never `FAILED` (BR-PAY-08): the provider may have taken the money. The payment stays `PROCESSING`, its key `IN_PROGRESS`, the booking `HELD`, and the customer gets `202`.
- **`payment-reconciliation-job`** (every 30 s) finishes every payment a request could not. It takes due payments in batches (`FOR UPDATE SKIP LOCKED`), leases them by moving `next_attempt_at` forward, commits, and only then calls the gateway (ADR-009). A `PROCESSING` payment is due 30 s after the gateway timeout, past the live request; it is **charged again with the same payment id** (the provider's idempotency key), so the first charge's result comes back or the charge is made now — never twice. The answer goes through the request's own phase 3 (`SettlePayment`), which also completes the key. Still unknown: retried 1, 2, 4 … (at most 10) minutes later.
- **Refunds happen only in the job.** `REFUND_PENDING` is due at once; a failed refund is retried 1, 2, 4, 8 minutes later. The fifth failure, or one the provider calls permanent, ends in `REFUND_FAILED`, audited and logged as an error (`payment_refund_needs_attention`) for a person (BR-PAY-09).
- **`idempotency-key-cleanup-job`** (hourly) deletes `COMPLETED` keys older than 24 h, in batches of 500; never one in progress (BR-PAY-10). The same request after that is a new request, and the `CONFIRMED` booking answers `409 BOOKING_NOT_PAYABLE` without a charge.
- **Failure tokens** (simulator): `tok_timeout_before_charge` (the first charge never reaches the provider), `tok_lost_response` (charged, answer lost), `tok_refund_fails_twice`, `tok_refund_fails_permanently`. The provider's memory lives in the api process, so a restart forgets its charges.
- **Measured** (e2e, timeout 4 s, simulator delay 2 s): `tok_lost_response` → `202` in 4.0 s, same key `409` in 7 ms, `CONFIRMED` and the replayed `201` after the job; a booking cancelled during the charge → `409` in 2.0 s (16 s on Day 49B, which waited for the refund) and `REFUNDED` by the job.

## Cancellation and seat change (Day 50)

```http
DELETE /api/bookings/:id                        (CONFIRMED, departure more than 24 h away)
→ 200 { "booking": { …, "status": "CANCELLED" },
        "refund": { "paymentId": "…", "amount": { "amount": 1500000, "currency": "VND" }, "status": "REFUND_PENDING" } }
DELETE /api/bookings/:id                        (CONFIRMED, departure 24 h away or less)
→ 409 CANCELLATION_WINDOW_CLOSED   details[0]: { field: "cancellableUntil", message: "<departure − 24 h>" }

PUT /api/bookings/:id/passengers/1/seat   { "seat": "10C" }
→ 200 the booking, passenger 1 on 10C, same price
PUT … the same seat again                → 200, nothing written, no audit
```

- **The 24 h rule (BR-BOOK-06, Decision 16).** A `CONFIRMED` booking is cancellable while `departure_at − 24 h > now`; at exactly 24 h it is already closed. The cancel statement reads the departure itself, with the flight row share-locked, so a departure change cannot slip between the check and the write. A `HELD` booking is limited only by its hold (BR-BOOK-10).
- **Cancelling a paid booking refunds it in full, through reconciliation.** In the same transaction as the cancel, the `SUCCEEDED` payment becomes `REFUND_PENDING`, due at once; the `payment-reconciliation-job` refunds it on its next run, with its retries and `REFUND_FAILED` (Day 49C). The cancel request never calls the gateway. `refund` is `null` for an unpaid booking. There is no `GET` for a payment yet: `booking-cancelled` says a refund was started, not that it finished.
- **`booking-cancelled` has a contract and a consumer** (`packages/contracts`, flight-notifier `booking_cancelled_consumed`): reference, flight, released seats, `refund` (`paymentId`, amount) or `null`; no names. Messages relayed before Day 50 lack `reference` and go to `booking-cancelled.dlq` (14 on the dev stack, recorded and purged on Day 51).
- **Seat change (US-BOOK-06, BR-BOOK-07).** One passenger per request, `CONFIRMED` bookings only, the same fare class, while the flight is on sale (`OPEN` and more than 1 h before departure). The price snapshot and the total do not move. Answers: `409 SEAT_UNAVAILABLE` (held or booked by anyone, this booking included), `409 FARE_CLASS_MISMATCH`, `409 BOOKING_NOT_CHANGEABLE` (not `CONFIRMED`), `409 SALES_CLOSED`, `422` `UNKNOWN_SEAT` or `INVALID_SEAT`, `404 BOOKING_NOT_FOUND` / `PASSENGER_NOT_FOUND` (position not 1–9 or not in the booking). Audited as `BOOKING_SEAT_CHANGED`; no event.
- **Why `PUT` and no Idempotency-Key.** "Set passenger 1's seat to 10C" is naturally idempotent: the repeat finds the passenger already there and changes nothing. A payment needs a key because "create a payment" twice is two payments.
- **Locks.** The flight `FOR SHARE` and the booking `FOR UPDATE` first, then **both seats together in `(row, letter)` order**, whichever is the passenger's own. Locking the own seat first lets `12A → 14C` and `14C → 12A` deadlock; measured, that control deadlocks 5 rounds out of 5, the real change 0 in 10 (both answer `409 SEAT_UNAVAILABLE`). Cancel now takes the booking's lock in a statement of its own before releasing seats: a one-statement cancel that waited for a seat change released the seats from its older snapshot and left the new seat `BOOKED` for a cancelled booking (race test C, Decision 16).
- **Measured** (e2e on the compose stack): a paid cancel answered in 11 ms with `REFUND_PENDING`; the job refunded it 4 s later; the notifier logged the refund's payment id.

## Flight search and details (Day 51)

```http
GET /api/flights/search?origin=SGN&destination=HAN&departureDateFrom=2026-12-01&departureDateTo=2026-12-03&passengers=2&sort=departure&limit=20
→ 200 { "items": [ { "id", "flightNumber", "origin": { "code", "timeZone" }, "destination": { … },
                     "departureAt", "arrivalAt", "departureLocal": "2026-12-01T06:00:00+07:00",
                     "arrivalLocal", "arrivalDayOffset": 0,
                     "lowestFare": { "amount": 1500000, "currency": "VND" },
                     "availability": [ { "fareClass": "ECONOMY", "availableSeats": 118, "fare": { … } }, … ] } ],
        "page": { "hasNextPage": true, "nextCursor": "eyJ2Ijox…" } }
GET …same search…&cursor=eyJ2Ijox…      → the next page
GET /api/flights/:id                     → the flight as before + availability, departureLocal, arrivalLocal, arrivalDayOffset
```

| Param | Default | Rules |
|-------|---------|-------|
| `origin`, `destination` | required | Three-letter codes, different; an unknown code finds nothing (`200`, empty) |
| `departureDateFrom` | required | `YYYY-MM-DD`, a real date, the **origin airport's local date** |
| `departureDateTo` | `departureDateFrom` | Inclusive, not before `From`, at most 7 dates in all |
| `passengers` | `1` | `1–9`; a flight matches when **one fare class** has that many free seats |
| `sort` | `departure` | `departure` → `(departureAt, id)`; `price` → `(lowestFare, departureAt, id)` |
| `limit` | `20` | `1–50` |
| `cursor` | — | The `nextCursor` of the previous page of **the same search** |

Errors: `422 VALIDATION_FAILED` naming every bad parameter (`INVALID_DATE`, `DATE_RANGE_TOO_LONG`, `INVALID_PASSENGER_COUNT`, …); `400 INVALID_CURSOR` for a cursor that does not decode or belongs to another search. Public, like the seat map. Rules: Decision 17, BR-FLT-10/11.

- **Local dates, sargable.** "1 December from SGN" is 1 December in Vietnam: `[30 Nov 17:00 UTC, 1 Dec 17:00 UTC)`. The query turns the dates into that interval from the parameters (`$date::timestamp AT TIME ZONE origin.time_zone`, so a 23- or 25-hour DST day is right) and compares `departure_at` bare, so `idx_flights_route_departure (origin, destination, departure_at)` serves it.
- **Only flights on sale**, by the same SQL fragment the hold uses (`onSaleSql`: `OPEN` and `departure_at − 1 h > now`). One statement per page, pinned by a test; seats are counted only for the route's flights in the interval.
- **Keyset pages, not `OFFSET`.** A flight on page 1 can sell out before page 2 is read; with `OFFSET` every later flight moves up and one is skipped (shown by a control test). The cursor is base64url JSON with the last item's sort key and a SHA-256 binding it to the search; it is not a secret (a forged key for the same search is only another start in its order) and the server stores nothing. No `total`: `limit + 1` rows say whether a next page exists. `GET /api/flights` (the admin list) keeps `page`/`pageSize` with `totalItems`.
- **A result is a snapshot, not a promise.** "3 seats left" was true when the query ran; the hold decides under its locks. Nothing re-checks a search result.
- **The auto hold takes one class (BR-BOOK-09 changed).** A booking body without seats must name `fareClass` (`422 MISSING_FIELD` / `INVALID_FARE_CLASS`; refused next to chosen seats as `UNSUPPORTED_FIELD`); the hold takes the lowest free seats of that class, `409 NOT_ENOUGH_SEATS` if it has too few, `422 FARE_CLASS_NOT_ON_AIRCRAFT` if the flight has none. Before, it took the lowest seats of any class (business first) and could mix classes in one booking.
- **Local times** come from each airport's IANA zone through `Intl` (`departureLocal` in the origin's, `arrivalLocal` in the destination's); `arrivalDayOffset` is `1` for 23:30 → 01:30.
- **Measured** on 20 400 flights / 3.9 M seats in `booking_test` (`npm run perf:search:seed`, then `perf:search:explain`): SGN→HAN over 3 days, 2 passengers, 4.8 ms with the route index (10.7 ms without); counting only free seats from the fares cut the buffers 3.6×. Numbers and the rejected options in `.cursor/progress/DAY-51.md`, "Evidence for phase E". On the compose stack: search 77 ms cold, details 2 ms.

## Flight cancellation cascade (Day 52)

```http
POST /api/flights/:id/cancel            (admin)
→ 200 { "flight": { …, "status": "CANCELLED" }, "remainingBookings": 3 }
POST /api/flights/:id/cancel            (again, or after a timeout)
→ 200 { "flight": { …, "status": "CANCELLED" }, "remainingBookings": 0 }   ← once the cascade has run
```

`409 INVALID_FLIGHT_STATUS` for a `DEPARTED` flight, `409 FLIGHT_STATUS_CHANGED` if a concurrent open won, `404` for an unknown id, `403` for a user. Rules: Decision 18, BR-FLT-07, [ADR-011](docs/adr/011-flight-cancellation-cascade.md).

- **The request changes only the flight.** One short transaction: a compare-and-set of the stored status to `CANCELLED` and an audit entry (`FLIGHT_CANCELLED`). It touches no seat, booking or payment, so it never waits for a seat a hold has locked. From its commit, every hold is refused (`409 SALES_CLOSED`, the shared on-sale condition) and search no longer lists the flight. A second call answers `200` again with no second audit entry.
- **`remainingBookings`** is the number of live bookings (`CONFIRMED`, or `HELD` with a valid hold) still to cancel: the progress is derived from the bookings, not stored.
- **The cascade is a job** (`flight-cancellation-cascade-job`, every 30 s, up to 500 bookings per run). It claims one live booking of a `CANCELLED` flight with `FOR UPDATE SKIP LOCKED` and runs the same cancel core as `DELETE /api/bookings/:id`, with reason `AIRLINE`: seats `AVAILABLE`, a `SUCCEEDED` payment → `REFUND_PENDING`, audit by `system` / `flight-cancellation`, `booking-cancelled` with `reason: "AIRLINE"`. One booking per transaction. The 24 h window does not apply. The refund itself is the reconciliation job's. A crash midway loses nothing: the next run finds what is left.
- **A lapsed hold is not cancelled** by the cascade: it reads `EXPIRED` already and the expiry job ends it.
- **A payment loses to a cancelled flight.** Payment phase 3 (and reconciliation) confirms a booking only if its flight is not `CANCELLED`, read under a share lock; otherwise the charge is refunded. A booking is never confirmed after its flight was cancelled. A `CLOSED` flight still accepts payment for a valid hold (BR-PAY-06).
- **`cancellationReason`** (`CUSTOMER` | `AIRLINE`) is on every booking response, set exactly when the status is `CANCELLED`; bookings cancelled before Day 52 read `CUSTOMER`.
- **Seats go back to `AVAILABLE`**, not `UNAVAILABLE`: the flight is off sale, so nothing can take them.
- **Measured** (Day 52, 100 paid bookings on a 120-seat test flight in `booking_test`): the cancel's transaction 3–8 ms; the cascade's transactions median 5–9 ms; a hold on the same flight is refused in 19–55 ms. Option A (everything in one transaction, test-only) held the flight row 536–601 ms and made that hold wait as long, and deadlocked with a chosen-seat hold in 3 of 3 forced rounds. Details in `.cursor/progress/DAY-52.md`.
- On the compose stack (e2e): cancel answered in 34 ms with 3 bookings remaining; the cascade had cancelled them 8 s later; both refunds were `REFUNDED` about 18 s after that.

## Admin reports (Day 53)

```http
GET /api/admin/flights/:id/manifest                                   (admin)
→ 200 { "flight": { …, "departureLocal": "…+07:00", "status": "OPEN" },
        "classes": [ { "fareClass": "ECONOMY", "total": 180, "booked": 2, "held": 1, "available": 177 } ],
        "heldBookings": 1,
        "passengers": [ { "reference": "C6A88W", "name": "…", "seat": "5A", "fareClass": "ECONOMY" } ] }

GET /api/admin/reports/load-factor?dateFrom=2027-01-15&dateTo=2027-01-31[&origin=SGN][&limit=50][&cursor=…]
→ 200 { "items": [ { "id": "…", "flightNumber": "…", "departureLocal": "…", "status": "OPEN",
                     "classes": [ { "fareClass": "ECONOMY", "total": 168, "sold": 2, "held": 1, "available": 165, "loadFactor": 0.0119 } ] } ],
        "page": { "hasNextPage": false, "nextCursor": null } }

GET /api/admin/audit-logs?targetType=booking&targetId=…   (or ?from=…&to=…; plus actorType, actorId, action, limit, cursor)
→ 200 { "items": [ { "id", "action", "actor": { "type", "id" }, "target": { "type", "id" }, "requestId", "occurredAt", "metadata" } ],
        "page": { "hasNextPage": true, "nextCursor": "…" } }
```

`401` without a token, `403` for a user, `404 FLIGHT_NOT_FOUND` for an unknown manifest, `422 VALIDATION_FAILED` for bad parameters (more than 31 days, no target and no range: `FILTER_REQUIRED`), `400 INVALID_CURSOR` for a cursor of another filter. Rules: Decision 19, US-ADM-01..03.

- **Personal data is minimal.** The manifest lists `CONFIRMED` passengers only, with exactly `reference`, `name`, `seat` and `fareClass`: no price, owner, email or booking id. A `HELD` booking is counted, never named.
- **Reading a manifest is audited** (`FLIGHT_MANIFEST_VIEWED`, metadata `{ passengerCount }`, no names) in a short transaction of its own after the read. If the audit write fails the request answers `500` and the manifest is not sent. The request log never contains a body, so no passenger name reaches a log line (checked on the compose stack).
- **One snapshot per report.** The manifest is two statements in one `REPEATABLE READ READ ONLY` transaction, so its counts and its list always agree; at READ COMMITTED a cancel between them gave "3 booked" above 1 passenger (Day 53 race test, control). Load factor and audit pages are one statement each.
- **Load factor** reads each flight's departure date in its own origin's zone, at most 31 days, every route or one origin. `held` counts valid holds only; a lapsed hold the job has not swept counts as `available`, so `available + held + sold = total`. `loadFactor = sold ÷ total`, 4 decimals.
- **Audit log** needs a target or a range (at most 31 days) so an index always serves it: `idx_audit_logs_target_occurred` and `idx_audit_logs_occurred` (migration `AddReportIndexes`, built `CONCURRENTLY`). Newest first, keyset pages on `(occurredAt, id)`. Actor and action only narrow a query; they have no index.
- **A read port of its own:** `AdminReports` (`src/reports/`), beside `FlightSearch`.
- **Measured** on `booking_test` (20 400 flights, 3.9 M seats, 300 000 audit rows; one client, warm, median of 7): audit by target 0.6–0.7 ms (48.8 ms before the index), by one day 0.8–1.2 ms, load factor of 50 flights 8 ms, manifest of a full flight 5–9 ms. The read-side evidence table for every read is in `.cursor/progress/DAY-53.md`.

## Audit trail

Every successful write records an audit entry in the `audit_logs` table, in the same Postgres transaction as the write itself. If the audit insert fails, the whole write rolls back.

| Action | Trigger | Actor recorded today |
|---|---|---|
| `FLIGHT_CREATED` | `POST /api/flights` | `account` / admin's JWT `sub` (metadata includes `aircraftRegistration`, `fares` as `ECONOMY:1500000,BUSINESS:4200000`) |
| `FLIGHT_OPENED` | `POST /api/flights/:id/open` | `account` / admin's JWT `sub` (metadata: `previousStatus`) |
| `FLIGHT_CANCELLED` | `POST /api/flights/:id/cancel` (Day 52) | `account` / admin's JWT `sub` (metadata: `flightNumber`, effective `previousStatus`, e.g. `CLOSED`); not recorded again for an already cancelled flight |
| `BOOKING_CREATED` | `POST /api/flights/:flightId/bookings` | `account` / owner's JWT `sub` (metadata: `reference`, `passengerCount`, `seats`, `totalVnd`, `holdExpiresAt` — no passenger names) |
| `BOOKING_CANCELLED` | `DELETE /api/bookings/:id`, or `flight-cancellation-cascade-job` (Day 52) | `account` / owner's JWT `sub`, or `system` / `flight-cancellation` (metadata: `flightId`, `correlationId`, `reason` `CUSTOMER`/`AIRLINE` since Day 52, `refundPaymentId` when paid — Day 50) |
| `BOOKING_SEAT_CHANGED` | `PUT /api/bookings/:id/passengers/:position/seat` | `account` / owner's JWT `sub` (metadata: `position`, `from`, `to`); not recorded when the seat was already set |
| `BOOKING_EXPIRED` | `booking-hold-expiry-job` | `system` / `booking-hold-expiry` (metadata: `reference`, `seats`, `holdExpiresAt`) |
| `BOOKING_CONFIRMED` | `POST /api/bookings/:id/payments` (charged and confirmed), or `payment-reconciliation-job` | `account` / payer's JWT `sub`, or `system` / `payment-reconciliation` (metadata: `reference`, `paymentId`, `amountVnd`) |
| `PAYMENT_FAILED` | same, gateway declined | same actors; target `payment` (metadata: `bookingId`, `reason`) |
| `PAYMENT_REFUND_PENDING` | same, charged but the booking expired or was cancelled, or its flight was cancelled (Day 52); or the cancel of a paid booking (Day 50), by its owner or the cascade | same actors, or whoever cancelled; target `payment` (metadata `reason: "booking-cancelled"` and `cancellationReason` for a cancel) |
| `PAYMENT_REFUNDED` | `payment-reconciliation-job` | `system` / `payment-reconciliation` (Day 49B rows: `payment-refund`); target `payment` |
| `PAYMENT_REFUND_FAILED` | `payment-reconciliation-job`, refund given up (BR-PAY-09) | `system` / `payment-reconciliation`; target `payment` (metadata: `reason`, `attempts`) |
| `AIRPORT_REGISTERED` | `POST /api/airports` | `account` / admin's JWT `sub` |
| `AIRCRAFT_REGISTERED` | `POST /api/aircraft` | `account` / admin's JWT `sub` (metadata: seats per fare class) |
| `FLIGHT_MANIFEST_VIEWED` | `GET /api/admin/flights/:id/manifest` (Day 53) | `account` / admin's JWT `sub`; target `flight` (metadata: `passengerCount` only — reading personal data is recorded, the names are not) |

Stored fields: audit id, action, actor type and id, target type and id, request id, occurred timestamp, metadata (jsonb).

Rows written before Day 44 keep their original `admin_api_key/admin` and `passenger/anonymous` actors — the log is append-only.

## Composition Root (manual DI)

`createApplication()` is the single place that constructs and wires the object graph:

```text
Config + Logger
  → Postgres DataSource (private; migrations run on boot)
  → Flight/Booking repositories, AuditRecorder, OutboxRepository, TransactionRunner, HealthChecks
  → CreateFlight / ListFlights / CreateBooking / CancelBooking / ExpireHolds
  → MessagePublisher (RabbitMQ, private)
  → JobScheduler + flights-summary-job + outbox-relay-job + booking-hold-expiry-job
      + payment-reconciliation-job + idempotency-key-cleanup-job (private; started on boot)
  → Application { ... , close() }
```

The Postgres `DataSource` and job scheduler are not part of the public `Application` type. Consumers use repositories / health checks; shutdown goes through `close()` (stop jobs → close publisher → destroy DataSource).

`index.ts` only parses config, builds the runtime, hands dependencies to Express, and manages process shutdown via `runtime.close()`.

This is constructor-style Dependency Injection without a DI framework. Frameworks such as NestJS / Inversify automate the same wiring later — they do not replace the idea.

## Background jobs

The process runs an in-memory `JobScheduler` alongside HTTP.

Current jobs:

| Job | Interval | Behavior |
|-----|----------|----------|
| `flights-summary-job` | 60s (default) | Logs `flights_summary` with total flight count via `Logger` |
| `outbox-relay-job` | 5s (default) | Publishes unpublished outbox rows (see Messaging) |
| `booking-hold-expiry-job` | 60s (default) | Expires lapsed holds in batches of 50, at most 20 per run (see Hold expiry) |
| `payment-reconciliation-job` | 30s (default) | Finishes `PROCESSING` / `REFUND_PENDING` payments in leased batches of 20, at most 5 per run (see Day 49C) |
| `idempotency-key-cleanup-job` | 1h (default) | Deletes `COMPLETED` Idempotency-Keys older than 24 h, batches of 500, at most 20 per run |
| `flight-cancellation-cascade-job` | 30s (default) | Cancels the live bookings of `CANCELLED` flights, one per transaction, at most 500 per run (Day 52, see Flight cancellation cascade); then marks each cancelled flight with nothing live left `cascade_completed_at`, so later runs skip it (Day 53) |

Design notes:

- Jobs are independent of any HTTP request.
- Failures are logged; they do not crash the process or other jobs.
- Recursive `setTimeout` avoids overlapping runs of the same job.
- `stop()` waits for the run in progress before it resolves (Day 48B), so `close()` never destroys the `DataSource` under a running transaction.
- Multi-instance deployments would duplicate job execution (accepted while a single instance runs — no distributed lock). The expiry, reconciliation, key cleanup and flight cancellation jobs are safe to run twice (`SKIP LOCKED`, and the reconciliation lease; two cascade instances over 100 bookings cancelled each once, Day 52 race test E); the outbox relay is not.
- Flight count reuses `FlightRepository.findPage({ limit: 1 }).totalItems` (`COUNT(*)` in the database), avoiding a new repository method for one consumer.

## Docker

The API ships as a multi-stage image: TypeScript builds in a `build` stage; the `runtime` stage keeps only compiled JS + production dependencies, runs as non-root `appuser`, and probes `GET /live`.

Requires **Node 22+** (`engines` + `FROM node:22-slim`). Day 18 needed it for the built-in `node:sqlite`, removed on Day 41; the floor stays because Node 20 reached end-of-life (2026-04-30) and 22 is the oldest maintained LTS, matching the Docker base image.

```bash
docker build -f api/Dockerfile -t booking-api .

# Git Bash on Windows: prefix with MSYS_NO_PATHCONV=1 so /app/... is not rewritten.
docker run --rm -p 3000:3000 \
  -e JWT_SECRET="replace-with-at-least-32-character-secret!!" \
  -e POSTGRES_HOST=host.docker.internal \
  -e BOOKING_POSTGRES_USER=booking -e BOOKING_POSTGRES_PASSWORD=booking_dev_password \
  booking-api
```

| Concern | How it is handled |
|---------|------------------------|
| Reproducible runtime | Pinned `node:22-slim`, `npm ci`, lockfile |
| Secrets | `.env` is in `.dockerignore` — pass `-e` / compose `env_file` at run time |
| Persistence | None in the image — data lives in Postgres |
| Graceful stop | `CMD ["node", "api/dist/index.js"]` as PID 1; `SIGTERM` → `runtime.close()` |
| Health | Docker `HEALTHCHECK` uses `/live` (process up), not `/ready` (DB ready) |

Docker packages the **runtime environment**. It does not fix multi-instance job duplication — scaling replicas still runs `flights-summary-job` once per process.

## docker-compose

`docker-compose.yml` runs `app`, `flight-notifier`, RabbitMQ and Postgres for local development. Compose reads `.env` next to the compose file (do not commit `.env`).

```bash
# Ensure .env has JWT_SECRET (≥32 chars). Compose loads it automatically.
docker compose up --build

curl http://localhost:3000/live
# RabbitMQ Management UI: http://localhost:15672  (guest / guest — local only)

docker compose down
```

> **Before `docker compose down -v`:** stop every `npm run dev` that is still running (`ps aux | grep tsx`). `-v` wipes the shared Postgres/RabbitMQ volumes out from under those processes, and their restart-on-change makes the resulting errors look like real bugs (Day 40).

| Concern | How it is handled |
|---------|-------------------|
| Topology | One YAML: `app`, `flight-notifier`, `rabbitmq`, `postgres` |
| Startup order | `app` waits until `rabbitmq` and `postgres` are **healthy** (`depends_on` + healthcheck) |
| DNS inside the compose network | Service names (`rabbitmq`, `postgres`) resolve from `app`, not `localhost` |
| Persistence | Named volumes `rabbitmq_data` and `identity_postgres_data` (Postgres holds both `identity_db` and `booking_db`) |
| Restart | `app` and `flight-notifier` use `restart: unless-stopped` |

From the host use `localhost:15672`. From inside the `app` container, connection uses hostname `rabbitmq` via `RABBITMQ_URL`.

Verify internal DNS:

```bash
docker compose exec app sh -c "getent hosts rabbitmq"
```

## Messaging

Every successful write enqueues an outbox row in the same Postgres transaction as the write and its audit entry: `flight-created`, `booking-held` (`booking-created` before Day 48A), `booking-cancelled`, `booking-expired` (written by the expiry job, Day 48B), `booking-confirmed` (a paid booking, Day 49B). `outbox-relay-job` (default every 5s) reads unpublished rows and publishes each to the durable queue named after its event type.

| Decision | Choice | Why |
|----------|--------|-----|
| Payload | Fat event (`eventId`, `correlationId`, `type`, `occurredAt`, full entity) | Consumers need no callback into `api` |
| Publish path | Outbox relay (not direct from the use case) | Write + event intent are atomic in one Postgres transaction; RabbitMQ can be down |
| Delivery | Eventual (relay interval, default 5s) | Trade latency for reliability — no lost events when broker is unavailable |
| Publish failure in relay | Log `outbox_publish_failed`; retry next tick | Row stays unpublished until publish succeeds |
| Order | Relay stops batch on first failure (`break`) | Preserve publish order by `created_at` |
| DLQ | `<queue>.dlq` via a per-queue dead-letter exchange | Poison messages after delivery — manual investigation only: read them without consuming (management API `get` with `ackmode=reject_requeue_true`), record what they were, check the database for damage, then replay or purge (Day 51: 14 pre-Day 50 `booking-cancelled` messages recorded in `DAY-51.md` and purged) |

Startup connects publisher with bounded retry (`connectPublisherWithRetry`, 10 × 2s) then fail-fast. `close()` is async: stop jobs → close publisher → close DB.

After startup, the publisher reconnects lazily: an unexpected connection/channel close (e.g. RabbitMQ restart) drops the session and logs `rabbitmq_connection_lost`; the next `publish()` opens a new connection (`rabbitmq_reconnected`). There is no separate retry timer — a failed reconnect fails that publish, the outbox row stays unpublished, and the relay retries on its next tick. `flight-notifier` recovers differently: it crashes and `restart: unless-stopped` + `connectConsumerWithRetry` bring it back.

### flight-notifier service

`services/flight-notifier/` has its own `package.json`, build, Dockerfile and process. It subscribes to `flight-created`, `booking-held`, `booking-expired`, `booking-confirmed`, `booking-cancelled` (Day 50) and `booking-created` (no longer produced since Day 48A; kept for messages already queued), validates each event against `packages/contracts`, logs `flight_created_consumed` (with `fares` since Day 49A) / `booking_held_consumed` (reference, passenger count and `total`, no names) / `booking_expired_consumed` (reference and seat count) / `booking_created_consumed` with the `correlationId` (for `booking-expired`, the event's own id: no request is behind it), and acks/nacks manually. `booking-cancelled` got its contract and consumer on Day 50 (`booking_cancelled_consumed`: reference, seat count, the refund's payment id). Day 52 added an optional `reason` (`CUSTOMER` | `AIRLINE`), read as `CUSTOMER` when absent so messages already queued still parse, and logged by the consumer. There is no `flight-cancelled` event: each cancelled booking has its own.

`flight-created` evolves additively (Day 46): the payload gained `originAirportId`, `destinationAirportId`, `aircraftId` and `status`, while `origin`/`destination` (IATA codes) and `availableSeats` stay. The new fields are optional in the parser, because old-shape messages may still sit in the outbox, queue or DLQ, and rejected only when present but empty. The producer maps the payload field by field, so a field added to `Flight` is never published by accident. Making them required, or dropping the old fields, is a later contract step. Day 49A added `fares` the same way and marked `priceInCents`/`currency` deprecated (still sent: the ECONOMY fare in whole VND, and `"VND"`).

| Concern | Choice |
|---------|--------|
| Code sharing | `packages/contracts` via npm workspaces ([ADR-003](docs/adr/003-npm-workspaces-shared-contracts.md)) |
| Communication | RabbitMQ only — no HTTP/import between services |
| Health | `restart: unless-stopped`; no fake HTTP healthcheck |
| api role | Publish only; no in-process consumer |

```bash
docker compose up --build
# POST /api/flights → app publishes → flight-notifier logs consume
```

## Database migrations

The application runs TypeORM migrations (`api/src/postgres/migrations/`) on startup, right after the `DataSource` initializes. Applied migrations are tracked in TypeORM's `migrations` table.

| Migration | Purpose |
|---|---|
| `CreateFlights` | `flights` (TIMESTAMPTZ dates, chronological CHECK, unique flight number + departure) |
| `CreateOutbox` | `outbox` (jsonb payload, partial index on unpublished rows) |
| `CreateAuditLogs` | `audit_logs` |
| `CreateBookings` | `bookings` (FK to `flights`, status CHECK) |
| `AddBookingOwner` / `RequireBookingOwner` | `bookings.owner_account_id` (expand, then contract to `NOT NULL`) |
| `CreateAirportsAndAircraft` | `airports` (unique code), `aircraft` (unique registration), `seats` (PK `aircraft_id, row, letter`) |
| `ExpandFlightReferences` / `BackfillFlightReferences` / `ContractFlightReferences` | `flights.origin_airport_id`, `destination_airport_id`, `aircraft_id`, `status`: add nullable, backfill airports from the old codes (status `OPEN`), then refuse with a list of the flights still missing a reference, or make them `NOT NULL` with FKs and CHECKs and drop the text columns |
| `AddAircraftScheduleExclusion` | `btree_gist`, the `IMMUTABLE` `flight_aircraft_occupancy()` range and `EXCL_flights_aircraft_schedule` |
| `MoveBookingsToLifecycle` | booking status `active`/`cancelled` → `CONFIRMED`/`CANCELLED`, CHECK `HELD`/`CONFIRMED`/`CANCELLED`/`EXPIRED`, `hold_expires_at` required while `HELD` |
| `AddBookingReference` | `bookings.reference`: backfilled from `gen_random_uuid()` bytes, then `NOT NULL`, `UQ_bookings_reference` and a format CHECK |
| `CreateBookingPassengers` / `ContractBookingPassengers` | `booking_passengers` (1–9 positions, a seat once per booking), backfilled one per booking; the contract refuses with a list if a `CONFIRMED` booking's seats and passengers disagree, else drops `bookings.passenger_name` |
| `AllowHeldSeats` | seat status `HELD`; `UQ_flight_seats_booking_id` replaced by the partial index `idx_flight_seats_booking_id` (a booking now holds several seats) |
| `AddBookingHoldExpiryIndex` | partial index `idx_bookings_held_expiry` on `(hold_expires_at, id) WHERE status = 'HELD'`: the expiry sweep reads its batch in order and stops at `LIMIT` (no sort of every due hold) |
| `CreateFlightFares` / `BackfillFlightFares` / `ContractFlightFares` | `flight_fares` (PK `flight_id, fare_class`, `amount_vnd bigint` between 1 and 2^53 − 1); a `VND` flight's `price_in_cents` becomes its ECONOMY fare unchanged; the contract refuses with a list while a class with seats has no fare (BUSINESS, `USD` flights) or a fare has no seats, else drops `price_in_cents` and `currency` |
| `AddPassengerFareSnapshot` | `booking_passengers.fare_class`, `price_vnd`, priced from the seat's class at migration time; refuses with a list if a seated passenger cannot be priced; CHECK seat, class and price are NULL together |
| `CreatePayments` / `CreateIdempotencyKeys` | `payments` (status CHECK, partial unique indexes: one `PROCESSING` and one `SUCCEEDED` per booking) and `idempotency_keys` (PK account, operation, key; response stored as `json`) — Day 49B |
| `AddBookingCancellationReason` | `bookings.cancellation_reason` (`CUSTOMER` / `AIRLINE`), existing `CANCELLED` rows backfilled `CUSTOMER`, CHECK that it is set exactly when the status is `CANCELLED` — Day 52 |
| `AddFlightCascadeCompletedAt` | `flights.cascade_completed_at` (set by the cascade job once no live booking is left; CHECK only on a `CANCELLED` flight), backfilled for flights already done, partial index `idx_flights_cascade_pending` on the pending ones (Day 53) |
| `AddReportIndexes` | `idx_audit_logs_target_occurred`, `idx_audit_logs_occurred` (the audit log query, shaped by it) and `idx_flights_departure` (load factor over every route), built `CONCURRENTLY` with `transaction = false` (Day 53) |
| `AddPaymentReconciliation` | `payments.payment_method_token` (only while `PROCESSING`), `attempts`, `next_attempt_at` (only while `PROCESSING`/`REFUND_PENDING`), status `REFUND_FAILED`, partial index `IDX_payments_due`, `UQ_idempotency_keys_payment_id`; refuses with a list while a `PROCESSING` payment exists (it has no token to charge again with) — Day 49C |

Since Day 46 each migration runs in its own transaction (`migrationsTransactionMode: "each"`): a refused contract migration keeps the expand and backfill, so the missing data can be fixed by hand and the migrations re-run. The aircraft of an existing flight cannot be guessed, so it is assigned by hand, e.g. `UPDATE flights SET aircraft_id = (SELECT id FROM aircraft WHERE registration = 'VN-A321') WHERE flight_number = 'VN123';`. A fare cannot be guessed either (no exchange rate belongs in a migration): `INSERT INTO flight_fares (flight_id, fare_class, amount_vnd) VALUES ('<id>', 'BUSINESS', 4200000);`.

Run them without starting the app: `npm run postgres:migration:run --workspace=@booking-flight-system/api`.

For a pending `AddReportIndexes` migration interrupted during a concurrent build, rerun the same
command. It keeps valid indexes with the expected definition and rebuilds matching invalid ones.
For an intentional rollback, pause migration runners (including migrate-on-startup), confirm the
configured booking database, and run:

```sh
npm run postgres:migration:run --workspace=@booking-flight-system/api -- --revert-report-indexes
```

The flag requires `AddReportIndexes` to be the latest applied migration and runs its concurrent
drops outside a transaction. To install the indexes again, use the normal run command. See the
[Day 55 recovery notes](docs/learnings/report-snapshots-and-query-shaped-indexes.md#day-55--resume-and-revert-a-concurrent-index-migration).

## Health endpoints

### GET /live

Liveness check. Returns 200 when the HTTP process is alive.

```json
{
  "status": "ok"
}
```

### GET /health

Backward-compatible alias for `/live`.

### GET /ready

Readiness check. Verifies that the application can query Postgres (`SELECT 1`).

Healthy response:

```json
{
  "status": "ok",
  "checks": {
    "database": {
      "status": "ok"
    }
  }
}
```

If a critical dependency is unavailable, returns `503 Service Unavailable`.

## Application flow

```text
Request
  → observability middleware (requestId + logs)
  → express.json / routes
  → JWT verify + role check (flight and reference-data writes, every booking route)
  → CreateFlight | OpenFlight | ListFlights | GetFlight | CreateBooking | CancelBooking | GetBooking | GetBookingByReference | ListBookings
    (booking reads derive EXPIRED for a lapsed hold)
    | RegisterAirport | ListAirports | RegisterAircraft
  → TransactionRunner (every write)
      ├── Flight / Booking / Airport / Aircraft repositories → Postgres
      ├── AuditRecorder → Postgres audit_logs
      └── OutboxRepository → Postgres outbox (booking-held | booking-cancelled | flight-created)

JobScheduler → booking-hold-expiry-job → ExpireHolds
  → TransactionRunner (one per batch): expire due holds + release seats, audit, outbox (booking-expired)

JobScheduler → payment-reconciliation-job → ReconcilePayments
  → TransactionRunner: claim due payments (SKIP LOCKED, lease) → commit
  → PaymentGateway (no transaction): charge again with the same id | refund
  → SettlePayment / record refund (one short transaction per payment)
```

Every response includes header `x-request-id` (generated or echoed from the client).

### List flights pagination

| Param | Default | Rules |
|-------|---------|-------|
| `page` | `1` | Positive safe integer |
| `pageSize` | `20` | Integer `1–100` |

Response shape:

```json
{
  "items": [],
  "pagination": {
    "page": 1,
    "pageSize": 20,
    "totalItems": 0,
    "totalPages": 0
  }
}
```

Invalid pagination → `422`. Empty page beyond the end → `200` with empty `items`. This is the admin list; the customer search pages by cursor (Day 51).

## Scripts

Run from **repo root** (workspace commands):

```bash
npm install
npm run typecheck
npm run typecheck:test
npm run build
npm test                                                          # unit + HTTP tier, no infrastructure
npm run test:integration --workspace=@booking-flight-system/api   # needs Postgres; TRUNCATEs booking_test tables, never booking_db
npm run seed:reference --workspace=@booking-flight-system/api     # dev airports + aircraft; safe to re-run
npm run dev --workspace=@booking-flight-system/api
npm start --workspace=@booking-flight-system/api
```

**Integration tests run on their own database, `booking_test` (Day 49C).** They `TRUNCATE` every
table they use, so `test:integration` sets `BOOKING_POSTGRES_DB=booking_test` and a preloaded guard
(`api/tests/integration/require-test-database.ts`) stops the run before any test unless the database
name ends in `_test`. The dev stack can keep running meanwhile: its data and its background jobs
never see the test rows. A fresh volume creates `booking_test` from
`docker/postgres-init/02-create-booking-test-db.sh`; an existing volume needs it once by hand:

```bash
docker compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
  -c "CREATE DATABASE booking_test OWNER \"$BOOKING_POSTGRES_USER\";" \
  -c "REVOKE CONNECT ON DATABASE booking_test FROM PUBLIC;"'
```

Identity's integration tests follow the same rule since Day 50: `IDENTITY_POSTGRES_DB=identity_test`,
the guard `services/identity/tests/integration/require-test-database.ts`, and
`docker/postgres-init/03-create-identity-test-db.sh` for a fresh volume. Once by hand otherwise:

```bash
docker compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres \
  -c "CREATE DATABASE identity_test OWNER \"$IDENTITY_POSTGRES_USER\";" \
  -c "REVOKE CONNECT ON DATABASE identity_test FROM PUBLIC;"'
```

## Postman

Import `postman/Booking-microservices.postman_collection.json` and `postman/Booking-microservices.local.postman_environment.json`. See `postman/README.md`.

## Current limitations

- Phase E is planned, not implemented: baseline unit defects and concurrent-index recovery/rollback
  gaps remain open; see [the maintenance entry gate](docs/phase-e-plan.md#maintenance-before-e--separate-changes)
- `owner_account_id` has no foreign key to Identity's accounts (different database by design) — deleting an account does not touch its bookings
- Only the creation of a flight has an event; opening and cancelling are audited only (each cancelled booking has its own `booking-cancelled`)
- A flight's live bookings stay live for up to one cascade interval (~30 s) after the flight is cancelled. Payment phase 1 refuses an already cancelled flight (Day 53), but a cancel committing while a payment is at the gateway still ends in a charge and a refund
- A cancel waits until no hold holds the flight's share lock, and a hold arriving meanwhile is granted the share lock ahead of it (Day 52 race test "A (queue)"); a steady stream of holds could delay a cancel, each hold being milliseconds
- Flight number + departure stays unique for a cancelled flight: the same flight cannot be created again at the same time (`409 FLIGHT_ALREADY_EXISTS`)
- `Flight` is both the write model and the read shape of `GET /api/flights`; search and flight details read through a separate `FlightSearch` port with its own shape (Day 51), the same database
- Two overlapping flights of one aircraft inserted at the same instant can deadlock (`40P01`) instead of failing the exclusion constraint; the loser is answered `409 AIRCRAFT_UNAVAILABLE`, which is safe to retry if the winner also rolled back
- Load factor and the manifest count `flight_seats` rows on every request (about one heap block per seat); fine at 50 flights a page, a per-class counter or a covering index if reports ever span thousands of flights (Day 53 evidence table)
- The audit log filtered by actor alone (no target, a long range) reads every entry of the range: actor has no index until a query needs one
- `REFUND_FAILED` has no endpoint: a person settles it with the provider and psql, and the only alert is an error log line and an audit row until phase G
- The simulated provider remembers charges in the api process: after a restart, reconciliation of a payment whose first charge went through charges it again (a real provider keeps its idempotency keys)
- A request still charging when reconciliation has already settled its payment (it outlived timeout + 30 s) answers `500`; its phase 3 rolls back and the same key then gets the job's answer (Day 49C race test)
- At most `batchSize` (20) gateway calls run at once per api instance: one batch's calls are concurrent, batches follow each other (Day 50). N instances make up to 20·N; a real provider's rate limit would need a shared limiter
- A payment whose first request never reached the provider is charged when reconciliation runs, up to about a minute after the customer pressed "pay"; if the hold lapsed meanwhile, it is refunded
- After a hold lapses, its seats stay `HELD` on the seat map until the expiry job's next run — up to ~60 s plus the run itself. The seat cannot be sold twice in that gap and the booking already reads `EXPIRED`; accepted (Decision 12)
- A failing expiry batch rolls back whole and is retried on the next run: one booking that keeps failing holds back the others of its batch (head-of-line, like the outbox relay). The hold duration (15 min) is a constant, not configuration
- No endpoint changes a fare (only psql); one that is added must keep BR-FLT-09 and go through `UPDATE flight_fares`, so the hold's share lock still orders it against holds. Passengers of bookings made before Day 49A carry the fare at migration time, not the one at their hold (it was never recorded)
- `flight-created` still sends the deprecated `priceInCents`/`currency`; dropping them is a later contract step once no consumer reads them
- A seat change moves one passenger per request; two passengers of one booking cannot swap with each other (the target must be `AVAILABLE`), and nothing crosses fare classes (that would need a payment for the difference or a partial refund)
- A customer cannot ask whether a refund finished: no `GET` for a payment, no `payment-refunded` event (Day 50)
- Two system-picked multi-seat holds racing for the last seats could in theory both find fewer seats than needed (each skips rows the other just locked) and both answer `409 NOT_ENOUGH_SEATS`; not observed in 200 measured rounds (Day 48A race test A)
- The admin flight list counts seats for every row the `OFFSET` skips, so deep pages get slower (measured Day 47: 1.4 ms on page 1, 52 ms on page 100 of 2000 flights); it has no index on `(departure_at, id)`. The search does not have this cost (keyset, route index)
- Search has no fare-class filter, no sort by duration, no total, and no "previous page"; a cursor is valid only for its own search. Availability is counted live from `flight_seats` (no read model): measured fine on 3.9 M seats, and a partial index on free seats per class would halve it again if needed (DAY-51)
- Auto-held seats come from one requested class; passengers of one booking in two classes need chosen seats (each chosen seat keeps its own class and price)
- Seat layouts cannot be edited (BR-REF-05); there are no read routes for a single airport or aircraft
- Roles are a single `user` | `admin` claim — no permission tables, no refresh tokens
- A role change takes effect only at the next login: a token keeps the role it was issued with until it expires, both after promotion (still `403`) and after demotion (still admin)
- Manual DI only (no DI container)
- In-process jobs only — duplicate execution if multiple instances run (the hold expiry job is safe with several thanks to `SKIP LOCKED`; the outbox relay is not); job intervals hardcoded in the Composition Root; no job timeout
- Outbox relay polls every 5s; duplicate delivery possible if `markPublished` fails after a successful publish
- `eventId` is on every event, but consumers have no dedupe store yet
- Dead-letter queues are inspected manually — no auto-retry or alerting; no outbox monitoring
- `/ready` checks Postgres only (`SELECT 1`), not RabbitMQ
- Transactions are local to `booking_db`; no nested transactions (they throw `NestedTransactionError`); no cross-service transactions
- Migrations run in-process at startup (safe only while one instance runs); no down migrations, no zero-downtime strategy
- `guest`/`guest` RabbitMQ credentials are for local compose only
- Logs go to console only; no metrics or distributed tracing
- Two pagination styles on purpose: `page`/`pageSize` for admin lists, a keyset `cursor` for flight search (Day 51)
