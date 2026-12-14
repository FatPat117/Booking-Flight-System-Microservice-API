# Day 55 Step C — Intermittent HTTP test failures

## Check the fixture time first

The [booking tests](../../../api/tests/bookings.api.test.ts) start the business clock at
`2026-07-20T00:00:00Z`. The seed flight departs at `2026-12-10T01:00:00Z`. The one-hour
sales cutoff (`2026-12-10T00:00:00Z`) and 24-hour cancellation cutoff (`2026-12-09T01:00:00Z`)
are evaluated against that injected clock. Tests that exercise a lapsed hold or the 60-second
payment margin set it to `00:15:00Z` or `00:14:00Z`, respectively, on July 20. The
[flight tests](../../../api/tests/flights.api.test.ts) inject July 1. Both files sign test
JWTs relative to the process clock. In a control with the wall clock set first to December 8
and then to December 15, both booking runs passed 45/45 with the same fixture dates and rules.

## Reproduce and capture

The [Step 0 record](day-55-step-0-unit-failures.md#recovered-day-54-booking-assertions)
contains the original 401, 404 and unexpected 201 stack traces. The
[Step B record](day-55-step-b-simulator.md#verification-after-the-repair) contains the flight
422/404 failure and file timeout. Those reports lack response bodies and socket details.

The Step C diagnostic marked responses with a server ID and recorded method, route, bound
address, status, error body and request ID. It ran on Node v22.23.5 and npm 10.9.9 on
2026-12-14. Booking, flight and full-suite series ran concurrently for diagnosis. Each
invocation in a series was sequential and used the existing 60-second test-runner timeout.
The full-series command was `npm test --workspace=@booking-flight-system/api`.

| Pre-repair series on `b559509` | Green | Reported observations |
|---|---:|---|
| Booking file alone | 30/35 | Three HTTP 404 assertions, one transport error, one file timeout |
| Flight file alone | 35/35 | No failure in this sample |
| Full API unit | 12/12 | No failure in this sample |

| Booking run | Request and expected response | Captured response |
|---:|---|---|
| 8 | Owner `DELETE /api/bookings/:id`, 200 | 404 without test-server marker. A socket snapshot identified a separate process listening on IPv4 loopback port 52847 |
| 10 | `POST /api/flights/:id/bookings`, held booking | Last HTTP event was request start. The file timed out at 60 seconds and printed 18 passes and one cancellation |
| 12 | `POST /api/bookings/:id/payments`, validation check | `ETIMEDOUT: Operation timed out` before an HTTP response was available. Test listener was bound to `::`, port 51433 |
| 23 | `GET /api/flights/:id/seats`, 200 | 404 with body `not found` and `Content-Type: text/plain;charset=utf-8`. IPv4 peer at `127.0.0.1:58074`, test listener at `[::]:58074`, no test-server marker |
| 26 | Seed `POST /api/flights`, 201 | 404 with HTML body containing `Cannot POST /api/flights`. IPv4 peer at `127.0.0.1:59759`, test listener at `[::]:59759`, no test-server marker |

The three recorded 404s came from outside the expected test server. The cause of run 12's
transport error could not be confirmed without a response. Booking can reproduce without
any other test file in the same runner.

## Toggle the cause

Supertest's `request(app)` opens an HTTP server with `listen(0)` and builds a URL with
`127.0.0.1`. On this macOS host Node chose an IPv6 wildcard listener (`::`). In the control,
a second server bound `127.0.0.1` on the same port **after** the wildcard listener was up.
Only synthetic servers participated in the control.

| Control | Result |
|---|---|
| Original wildcard listener alone | Flight request returns 422 from the test server |
| Same test listener with the IPv4 peer bound | Same request returns the peer's 404 |
| Close the IPv4 peer | Same request returns 422 from the test server again |
| IPv4 peer accepts the request and withholds its response | Peer confirms receipt and the request remains pending until the control aborts it |
| Repaired test listener binds IPv4 loopback | Peer bind fails with `EADDRINUSE`. The request returns 422 from the test server |

The unexpected 201 has a second link. The original confirmed-booking test ignored the status
of its first payment request. The control ran that exact historical test in isolation. With the
peer disabled, first payment returned 201, the setup confirmed the booking, and the test passed.
With the peer answering the first payment with 401 and then closing, the booking stayed HELD.
The next payment reached the test server, legitimately returned 201, and reproduced the
historical `201 !== 409` assertion. The repaired case now asserts 201 on its setup payment.

The control explains how a misrouted request can also hang. No socket trace is available for
the historical Day 53 or Step B flight hangs, so their exact cause is unverified. Likewise,
the historical 401 is consistent with the control, but its original responder is unknown.

## Repair and verify

The [test-only client](../../../api/tests/fixtures/http-client.ts) opens one ephemeral server
bound to `127.0.0.1` per test context, waits for `listening`, and gives the bound server to
Supertest. Each test closes its own server and active connections in `t.after`. All seven API
files using Supertest use this fixture. No API source or product rule changed.

With the repaired fixture, booking passed **35/35 runs × 45 tests** and flight passed
**35/35 runs × 79 tests**. Every one of the 8,960 booking and 4,235 flight HTTP responses
carried the expected test-server identity. All runs had zero cancellations and skips. The
unit inventory remains **640 − 0 + 0 = 640**. The R0 run series uses the ordinary npm command
without the diagnostic preload.

Temporary records are under `/private/tmp/day55-step-c-*-series.out`,
`/private/tmp/day55-step-c-*-fixed.out`, and `/private/tmp/day55-c-payment.P8BMf9/`.
