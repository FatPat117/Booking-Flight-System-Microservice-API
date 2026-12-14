# Postman

Import these files into Postman (or re-import if you already had an older collection):

1. `Booking-microservices.postman_collection.json`
2. `Booking-microservices.local.postman_environment.json`

Select the **Booking Microservices — Local** environment before sending requests.

## Run the whole collection (Day 53)

```bash
docker compose up -d                                         # postgres, rabbitmq, app, flight-notifier
npm run seed:reference --workspace=@booking-flight-system/api  # once per database
./postman/run-all.sh                                         # any number of times, on any booking_db
```

The script starts identity on `:3001` if nothing answers there (and stops it afterwards), registers and
promotes `alice@example.com`, then runs the collection with newman in two parts. Between them it moves
the Day 48B hold past its deadline with psql (a hold lasts 15 minutes and that is not configurable).
Expect about 4 minutes: the expiry, reconciliation and cascade jobs are waited for.

Day 54's static inventory counts **206 request definitions**: 90 in the first part and 116 in
the second. Setup's `pm.sendRequest` calls for airport paging add HTTP executions, so a Newman
summary can show 91 + 116 (or more with extra pages). Full-run acceptance checks both parts and
all selected folders with zero failures, not an execution counter forced to equal 206. No request
or collection behavior changed on Day 54.

**Why it runs again on the same database.** The first folder, **Setup — run data (Day 53)**, draws a
run code (4 characters) and stores in the environment:

| Variable | Value | Used for |
|----------|-------|----------|
| `run` | e.g. `K7QM` | suffix of every flight number (`VN461` → `{{fn_VN461}}` = `VN461K7QM`) |
| `reg_A321`, `reg_A323`, `reg_A632`, `reg_A588`, `reg_B210` | `VN-A` + run, `VN-B` + run, … | a copy of each seeded aircraft's layout, registered by Setup, so no earlier run's flight makes the aircraft unavailable |
| `origin`, `destination` | two unused airport codes | every flight that was SGN → HAN; the Day 51 and Day 52 searches see this run's flights only |
| `day45Airport`, `day45AirportLower`, `reg_A322`, `reg_A322_lower` | unused codes | what Day 45 registers (201) and then registers again (409) |
| `date_2026_11_20` … `date_2027_02_16` | the written date + a whole-day shift | the first date lands 30 days after today in Vietnam; times of day and the UTC/local pairs Day 51 checks are unchanged |

Environment scope, not collection: newman exports the environment between the two parts, but not
variables a script set on the collection. In Postman's app the same Setup folder works by hand: run it
first, then any folder.

alice must be `admin` (Setup checks with `GET /api/whoami`); `run-all.sh` promotes her, or once by hand:
`npm run promote-to-admin --workspace=@booking-flight-system/identity -- alice@example.com`.

## Variables

| Variable | Default | Notes |
|----------|---------|-------|
| `baseUrl` | `http://localhost:3000` | Match `PORT` in `.env` |
| `identityBaseUrl` | `http://localhost:3001` | Identity register/login |
| `accessToken` | empty | Auto-set after Identity login (`role=admin` needed for create flight) |
| `userAccessToken` | empty | Auto-set after login as `bob` (`role=user`) — owner of the bookings you create; also the 403 example on `POST /api/flights` |
| `userBAccessToken` | empty | Auto-set after login as `carol` (`role=user`) — the second account for the Day 44 BOLA folder |
| `flightId` | empty | Auto-set after successful `POST /api/flights` |
| `bookingId` | empty | Auto-set after successful `POST .../bookings` |
| `requestId` | `investigate-001` | Sent as `x-request-id` → becomes Day 29 `correlationId` |
| `day46FlightId`, `day46ScheduledFlightId` | empty | Auto-set by the Day 46 folder: the flight it opens and the one it leaves `SCHEDULED` |
| `day47FlightId`, `day47BookingId`, `day47Seat` | empty | Auto-set by the Day 47 folder: VN471, bob's booking on it and the seat it got |
| `day48FlightId`, `day48BookingId`, `day48Reference` | empty | Auto-set by the Day 48A folder: VN481, bob's 3-passenger booking and its reference |
| `day48bFlightId`, `day48bBookingId`, `day48bReference` | empty | Auto-set by the Day 48B folders: VN482 and bob's hold on 10C + 10D (folder 2 re-reads them from bob's newest booking) |

## Auth reminder

`POST /api/flights` uses **Authorization: Bearer {{accessToken}}** with `role=admin` — not an API key.

Since Day 44 every booking route needs a JWT: create and cancel need `role=user` (an admin token gets `403`), `GET /api/bookings` and `GET /api/bookings/:id` accept either role (users see their own, admins see all). Another account's booking answers `404`, exactly like a missing one.

## Start servers (dev)

```bash
docker compose up -d rabbitmq postgres   # RabbitMQ :5672 (UI :15672) + Postgres :5432 (identity_db + booking_db)
npm run dev --workspace=@booking-flight-system/api               # :3000
npm run dev --workspace=@booking-flight-system/identity          # :3001
npm run dev --workspace=@booking-flight-system/flight-notifier
```

`api` and `identity` run their Postgres migrations on startup. Requires a root `.env` (see `.env.example`).

## Suggested flow

*Since Day 53:* run the **Setup** folder first (or `run-all.sh`). The flight numbers, dates and aircraft named below are what the requests were written with; each run now sends `<number><run>` on this run's aircraft copies and shifted dates, so the conditions "on a database without VNxxx on <date>" no longer apply, and neither does the cleanup SQL of earlier versions.

1. **Identity** → `POST /api/identity/register` then promote:
   `npm run promote-to-admin --workspace=@booking-flight-system/identity -- your@email.com`
2. **Identity** → `POST /api/identity/login` (saves `accessToken`)
3. **JWT** → `GET /api/whoami` (optional probe; returns `userId`, `email`, `role`)
4. **Flights (Write)** → `POST /api/flights` (saves `flightId`), then `POST /api/flights/:id/open`. Since Day 46 the body names an `aircraftRegistration` instead of `availableSeats` (run the seed first, see step 11), and a new flight is `SCHEDULED`: until it is opened, every booking answers `409 SALES_CLOSED`
5. **Identity** → register + login `bob` and `carol` (saves `userAccessToken`, `userBAccessToken`)
6. **Bookings** → `POST /api/flights/:flightId/bookings` as bob (saves `bookingId`; the body is `HELD` with a `reference` and each passenger's `seat`); `GET /api/bookings/:id` follows the `Location`. **Flights (Read)** → `GET /api/flights/:id/seats` shows that seat `HELD`
7. Wait ~5s → check flight-notifier for `booking_held_consumed` + same `correlationId` as `x-request-id`
8. Folder **Day 44 — Booking ownership (BOLA)** → carol and admin are refused without learning whether bob's booking exists
9. **Bookings** → `DELETE /api/bookings/:id` twice as bob → `204` then `409`; the seat is `AVAILABLE` again in the seat map
10. Folder **Day 29 — Correlation investigate** → auto-generates a fresh `requestId` for log grep; creates VN29 (admin), opens it (`1b`), then books it as bob. VN29 can be created once per database
11. Folder **Day 45 — Reference data** → register an airport and an aircraft as admin; run it on a fresh database (the first requests answer `409` on a second run). `npm run seed:reference --workspace=@booking-flight-system/api` adds 25 airports (12 in Vietnam, 13 abroad incl. DST zones) and 8 aircraft (A320neo to A350, plus an ATR 72) and can run any number of times
12. Folder **Day 46 — Flight lifecycle** → needs the seed, alice's `accessToken` and bob's `userAccessToken`; run top to bottom on a database without VN461/VN462 on 2026-11-20
13. Folder **Day 47 — Seat inventory** → same prerequisites; run top to bottom on a database without VN471 on 2026-12-01. Also runs headless: `npx newman run postman/Booking-microservices.postman_collection.json -e postman/Booking-microservices.local.postman_environment.json --folder "Day 47 — Seat inventory" --env-var accessToken=… --env-var userAccessToken=…`
14. Folder **Day 48A — Multi-passenger hold** → same prerequisites plus carol's `userBAccessToken`; run top to bottom on a database without VN481 on 2026-12-05. Headless like step 13, adding `--env-var userBAccessToken=…`
15. Folders **Day 48B — Hold expiry (1 of 2: hold)** and **(2 of 2: after the deadline)** → same prerequisites, a database without VN482 on 2026-12-06, and the app's expiry job running (docker compose `app` or `npm run dev`). A hold lasts 15 minutes and that is not configurable, so between the two folders move the deadline into the past — folder 1's last request prints the exact command:
    ```bash
    docker compose exec -T postgres psql -U booking -d booking_db \
      -c "UPDATE bookings SET hold_expires_at = now() - interval '1 second' WHERE reference = '<reference>'"
    ```
    Folder 2 reads `EXPIRED` at once, gets `409 BOOKING_EXPIRED` on cancel, then waits 65 s for the job (every 60 s) and checks the seats are back. Headless: two `newman run … --folder "<name>"` calls with the psql line between them
16. Folder **Day 49A — Fares** → the seed, alice's `accessToken` and bob's `userAccessToken`; run top to bottom on a database without VN491 on 2026-12-07
17. Folder **Day 49B — Payment** → the seed, alice's `accessToken`, bob's `userAccessToken` and carol's `userBAccessToken`; run top to bottom on a database without VN493 on 2026-12-08 (each run draws its own Idempotency-Key prefix). Headless like step 14. To watch a payment lose to expiry by hand, see README, Day 49B (`PAYMENT_SIMULATOR_DELAY_MS`)
18. Folder **Day 49C — Payment failures** → the seed, alice's `accessToken`, bob's `userAccessToken`, and the app's reconciliation job running (docker compose `app` or `npm run dev`); run top to bottom on a database without VN496 on 2026-12-11. `tok_lost_response` answers `202` after the gateway timeout (`PAYMENT_GATEWAY_TIMEOUT_MS`, default 10 s); request 7 waits 75 s for the job, so the folder takes about 1.5 min. Headless like step 13
19. Folder **Day 50 — Cancellation and seat change** → the seed (VN-A321, rows 1–2 BUSINESS), alice's `accessToken`, bob's `userAccessToken` and carol's `userBAccessToken`; run top to bottom on a database without VN501 on 2026-12-14. It pays, changes bob's seat 10A → 10C, repeats the change (the same `200`, nothing written), tries a BUSINESS seat (`409 FARE_CLASS_MISMATCH`) and carol's access (`404`), then cancels the paid booking (`200`, refund `REFUND_PENDING`). The 24 h window needs `departure_at` moved with psql: see README, Day 50. Headless like step 13. Since Day 50 a first cancel answers `200` with `{ booking, refund }`, not `204` (the Bookings, Day 47 and Day 48A requests were updated)
20. Folder **Day 51 — Flight search and details** → the seed (VN-A321/A632/A323 with business rows 1–2, VN-A588 economy only), alice's `accessToken` and bob's `userAccessToken`; run top to bottom on a database without VN511–VN514 on 12–13 January 2027. It searches 12–13 January SGN→HAN for 2 passengers without a token (VN511 at 06:00 local is 23:00 UTC the day before and is still on the 12th; the `SCHEDULED` VN514 is left out; VN513 lands `+1`), sorts by price, follows a `nextCursor`, refuses the cursor with 3 passengers (`400 INVALID_CURSOR`) and an 8-day range with 10 passengers (`422`), reads VN511's details per class, and shows the auto hold's `fareClass` (`422 MISSING_FIELD`, `422 FARE_CLASS_NOT_ON_AIRCRAFT`, `201` on 3A + 3B). Headless like step 13. Since Day 51 every booking body without seats names `fareClass` (the older folders were updated: `BUSINESS` where they expected row 1, `ECONOMY` on VN-B210)
21. Folder **Day 52 — Flight cancellation cascade** → the seed (VN-A588, 180 economy seats), alice's `accessToken` and bob's `userAccessToken`; run top to bottom on a database without VN522 on 2027-02-16 (flight number + departure stays unique for a cancelled flight: a second run gets `409 FLIGHT_ALREADY_EXISTS`). It holds 11A, holds and pays 11B, refuses the cancel to a user (`403`), cancels the flight (`200`, `remainingBookings: 2`) and cancels again (`200`), shows the flight `CANCELLED` and out of search, refuses a new hold (`409 SALES_CLOSED`), waits 32 s once for the cascade job, then finds both bookings `CANCELLED` with `cancellationReason: "AIRLINE"`, the seat map empty and `remainingBookings: 0`. The refund of 11B is made by the reconciliation job about 30 s later (check `payments` with psql). Headless like step 13.

22. Folder **Day 53 — Admin reports** → after Setup (it builds its own flight on this run's A588 copy, on the shifted `date_2027_02_16` at 14:00 local), alice's `accessToken` and bob's `userAccessToken`. It books 5A + 5B (paid) and 6C (held), then: manifest `403` for bob, `200` for alice with only 5A and 5B (four fields each, the hold counted as `heldBookings: 1`, never named), `404` for an unknown flight; load factor for the flight's local date (`sold 2, held 1, available 177` of 180, `loadFactor 0.0111`) and `422` over 31 days; audit log `422 FILTER_REQUIRED` without a target or range, the manifest view audited with `{ passengerCount: 2 }` only, the paid booking's entries one per page through a `nextCursor`, `400 INVALID_CURSOR` for that cursor with another filter, `401` without a token. Part of `run-all.sh`.

**Booking body since Day 48A:** `{ "passengers": [{ "name": "…", "seat": "12A" }] }` — 1 to 9 passengers, `seat` on every passenger or on none; without seats, `"fareClass": "ECONOMY"` or `"BUSINESS"` as well (Day 51). The old `{ "passengerName": … }` answers `422 UNSUPPORTED_FIELD`. A new booking is `HELD` (seats `HELD` on the map) and the notifier logs `booking_held_consumed`.

## Coverage (through Day 49C)

- Health: `/live`, `/health`, `/ready` (booking api `:3000`; `/ready` checks Postgres)
- Flights / bookings / cancel / correlation probes
- **Identity** (`identityBaseUrl` `:3001`): `/live`, register (+ validation / duplicate), JWT login with `role`
- **Admin write**: `POST /api/flights` with admin JWT; `GET /api/whoami`
- **Error examples**: 401 (no token), 403 (non-admin: register + login `bob`, **don't** promote), 404 (flight / booking / route), 409, 422
- **Booking ownership (Day 44)**: my bookings list, get by id, BOLA checks (404 for another account, 403 for admin create/cancel, 401 without token)
- **Reference data (Day 45)**: `POST /api/airports` (code normalized, 409, IANA time zone 422, 403 for users), public `GET /api/airports`, `POST /api/aircraft` (seat counts, overlapping cabins 422 naming the seat, size limit 422); `GET /api/flights/not-a-uuid` → 404
- **Flight lifecycle (Day 46)**: create with IATA codes + `aircraftRegistration` (seats from the aircraft, `SCHEDULED`), `409 AIRCRAFT_UNAVAILABLE` inside arrival + 45 min and `201` exactly at it, `422 UNSUPPORTED_FIELD` for `availableSeats`, `422` unknown airports/aircraft at once, `POST /api/flights/:id/open` (`200`, `409 INVALID_FLIGHT_STATUS`, `403` for users), booking a `SCHEDULED` flight → `409 SALES_CLOSED`
- **Seat inventory (Day 47)**: a new flight's `availableSeats` = its aircraft's seats; public `GET /api/flights/:id/seats` (all `AVAILABLE`, 8 business + 168 economy, only seat-map keys at any depth); booking answers its seat (`1A`, since Day 48A in `passengers[0].seat`), the map shows it `HELD` and `availableSeats` drops by 1; cancel makes it `AVAILABLE` again, the count returns, the cancelled booking reads `CANCELLED` and keeps the seat it had as history; malformed id → `404`
- **Multi-passenger hold (Day 48A)**: 3 passengers without seats → `201 HELD` on `1A 1C 1D` with a 6-character reference and a 15-minute `holdExpiresAt`; chosen `[12B, 12A]` paired in order; an overlapping request → `409 SEATS_UNAVAILABLE` naming only `12B`, and `12C` stays `AVAILABLE`; `99K` → `422 UNKNOWN_SEAT`; 10 passengers → one `INVALID_PASSENGER_COUNT` issue; mixed → `MIXED_SEAT_SELECTION`; `passengerName` → `UNSUPPORTED_FIELD`; `GET /api/bookings/by-reference/:reference` (`200` owner, `404` another account); cancelling the `HELD` booking releases all three seats
- **Hold expiry (Day 48B)**: a fresh hold reads `HELD` with its seats `HELD`; once its deadline has passed (psql) the list and by-reference read `EXPIRED` before the job runs; `DELETE` → `409 BOOKING_EXPIRED` for the owner, `404` for another account; after the job the seats are `AVAILABLE` and another account holds exactly them; the old booking still answers `409 BOOKING_EXPIRED`
- **Fares (Day 49A)**: `422 MISSING_FARE` / `FARE_CLASS_NOT_ON_AIRCRAFT` / `UNSUPPORTED_FIELD` for the old `priceInCents` body; a two-class flight answers one `Money` per class; a booking copies each passenger's fare and sums the `total`
- **Payment (Day 49B)**: `POST /api/bookings/:id/payments` without `Idempotency-Key` → `422 IDEMPOTENCY_KEY_REQUIRED`; amount ≠ total → `422 PAYMENT_AMOUNT_MISMATCH`; another account → `404`, admin → `403`; `tok_decline` → `402 PAYMENT_DECLINED`; a new key with `tok_success` → `201` (`SUCCEEDED`, booking `CONFIRMED`, no `Location`); the same key and body → the identical response byte for byte with `Idempotent-Replayed: true`; the same key with another body → `422 IDEMPOTENCY_KEY_REUSED`; a third key → `409 BOOKING_NOT_PAYABLE`; the seat map shows exactly the booking's seats `BOOKED`
- **Payment failures (Day 49C)**: `tok_lost_response` (the provider charges, the answer is lost) → `202` with the `PROCESSING` payment after the gateway timeout, only the six public fields, no `Idempotent-Replayed`; the same key at once → `409 IDEMPOTENCY_KEY_IN_PROGRESS` and the booking stays `HELD`; after the reconciliation job, the same key → the final `201` replayed (`SUCCEEDED`, booking `CONFIRMED`)
