# Day 55 Step B — Simulator cancellation evidence

## Historical runs

Each revision was extracted with `git archive` and tested three times with
`npm test --workspace=@booking-flight-system/api`. Both used Node `v22.23.5`, npm `10.9.9`,
the same installed dependencies and built contracts, and a 120-second process watchdog.
The simulator implementation and its test file are identical across the two revisions.
The API unit script gains `--test-timeout=60000` on Day 53.

| Revision | Run | Start on 2026-12-14 (UTC+07:00) | Total | Pass | Fail | Cancelled | Skip | Exit | Wall s |
|---|---:|---|---:|---:|---:|---:|---:|---:|---:|
| Day 52 `2cc10af` | 1 | 16:02:46 | 614 | 610 | 0 | 4 | 0 | 1 | 6.297 |
| Day 52 `2cc10af` | 2 | 16:02:52 | 614 | 610 | 0 | 4 | 0 | 1 | 5.872 |
| Day 52 `2cc10af` | 3 | 16:02:58 | 614 | 610 | 0 | 4 | 0 | 1 | 4.289 |
| Day 53 `5195ea7` | 1 | 16:03:02 | 640 | 636 | 0 | 4 | 0 | 1 | 6.098 |
| Day 53 `5195ea7` | 2 | 16:03:08 | 640 | 636 | 0 | 4 | 0 | 1 | 5.594 |
| Day 53 `5195ea7` | 3 | 16:03:14 | 640 | 635 | 1 | 4 | 0 | 1 | 4.327 |

Every cancellation reported `Promise resolution is still pending but the event loop has already resolved`.
No run hit its watchdog. The extra Day 53 run 3 assertion came from the [lapsed-hold booking test](../../../api/tests/bookings.api.test.ts#L770)
with actual `undefined` and expected `EXPIRED`. The [Day 53 report](../DAY-53.md) lists 640/640
passed. The original test output and exact Node version were unavailable, so the conditions of
that result remain unknown.

## Isolated file and timer control

From `api`, the direct invocation was `node --import tsx --test --test-reporter=spec --test-timeout=60000 tests/simulated-payment-gateway.test.ts`.
Removing only the 60-second flag gives the first row. For the timer control, the same command
ran a temporary test wrapper in place of the file argument. The wrapper imports the original
file, creates a referenced interval, and clears it in `after()`. The `unref` row calls
`handle.unref()` on that same interval before the import.

| Original test condition | Total | Pass | Assertion fail | Cancelled | Skip | Exit |
|---|---:|---:|---:|---:|---:|---:|
| File alone, no runner timeout flag | 12 | 8 | 0 | 4 | 0 | 1 |
| File alone, 60-second runner timeout | 12 | 8 | 0 | 4 | 0 | 1 |
| Wrapper with `unref()` | 12 | 8 | 0 | 4 | 0 | 1 |
| Same wrapper with a referenced interval | 12 | 12 | 0 | 0 | 0 | 0 |

The first cancelled test is `tok_timeout_before_charge`. The runner also cancels the next test,
`tok_lost_response`, and the two queued refund tests, `tok_refund_fails_twice` and
`tok_refund_fails_permanently`. The exact runtime source shows the timer's [`unref()` call](https://github.com/nodejs/node/blob/v22.23.5/lib/internal/abort_controller.js#L139-L152)
and the test harness's [cancellation on `beforeExit`](https://github.com/nodejs/node/blob/v22.23.5/lib/internal/test_runner/harness.js#L202-L226).
The interval was used only for the experiment.

## Verification after the repair

On the same Node version, all ten direct runs with the 60-second runner flag returned exit 0
and 12 passed, with zero failures, cancellations or skips. The same 12 simulator tests passed
by name in **each** of ten full API unit runs. The full runs used the historical npm command
and process watchdog, on `ca7e4cb` plus the Step B test changes. `npm run typecheck:test --workspace=@booking-flight-system/api`
exited 0.

| Run | Start on 2026-12-14 (UTC+07:00) | Reported total | Pass | Fail | Cancelled | Skip | Exit | Wall s |
|---:|---|---:|---:|---:|---:|---:|---:|---:|
| 1 | 16:05:32 | 640 | 640 | 0 | 0 | 0 | 0 | 4.180 |
| 2 | 16:05:36 | 640 | 640 | 0 | 0 | 0 | 0 | 4.318 |
| 3 | 16:05:40 | 640 | 638 | 2 | 0 | 0 | 1 | 5.026 |
| 4 | 16:05:45 | 640 | 640 | 0 | 0 | 0 | 0 | 4.620 |
| 5 | 16:05:50 | 626 | 625 | 0 | 1 | 0 | 1 | 62.915 |
| 6 | 16:06:53 | 640 | 640 | 0 | 0 | 0 | 0 | 6.064 |
| 7 | 16:06:59 | 640 | 640 | 0 | 0 | 0 | 0 | 8.876 |
| 8 | 16:07:08 | 640 | 640 | 0 | 0 | 0 | 0 | 7.554 |
| 9 | 16:07:15 | 640 | 640 | 0 | 0 | 0 | 0 | 5.776 |
| 10 | 16:07:21 | 640 | 640 | 0 | 0 | 0 | 0 | 5.591 |

- Run 3 counted `calendar date validation` and its [failing subtest `rejects Feb 30`](../../../api/tests/flights.api.test.ts#L1119).
  The assertion reported `404 !== 422`. The response body was not captured.
- Run 5 reported `tests/flights.api.test.ts:1:1` with `test timed out after 60000ms`.
  The final named flight test reported before the timeout was `repository unexpected failure returns generic 500 without leaking internals`.
  Compared with a green run, the reporter omitted 15 named flight tests and counted one file-level
  cancellation, giving `640 − 15 + 1 = 626` reported results. The report does not identify a
  particular blocked request or establish whether this is the same hang recorded on Day 53.
- All runs finished within the process watchdog. Only run 5 reported a Node test-runner timeout.

Raw records are in `/private/tmp/day55-step-b-history-20261214-160245/` and
`/private/tmp/day55-step-b-unit-20261214-160531/`.
