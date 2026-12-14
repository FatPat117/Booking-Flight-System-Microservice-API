# Debugging deterministic and intermittent test failures

## Start with the failure signature

Preserve the revision, runner command, runtime version, local start time, test name, assertion or
cancellation text, and the runner's exit code and counts. For an HTTP assertion, capture the method,
route, response status and body, and enough request context to identify the responding server.
Day 54's suite discovered 640 tests in every run and passed in 0/30. The four simulator cancellations
were repeatable. Three runs also had a booking assertion failure. Those signatures called for
different experiments. [Day 55 baseline and original failures](../../.cursor/progress/DAY-55.md#step-0--remeasure-the-api-unit-baseline)

| Failure pattern | First comparison | What the comparison tells you |
|---|---|---|
| Same failure every time | Run the old and new revisions under the same runtime and dependencies, then run the suspect file alone | A green-to-red transition gives a history range to narrow. If both fail, compare the earlier report's environment and available evidence. |
| Failure moves between assertions or runs | Repeat the isolated file and the full suite. Check clock sources, shared state and resource lifetime at the failing operation | An isolated failure narrows the search to that file and resources it can reach. A clean sample bounds what was observed under those conditions. |

Fix one variable in the experiment and record both outcomes. A timeout identifies when the runner
stopped waiting. A passing rerun records an observation. A controlled failure followed by a passing
control establishes which condition changes the outcome.

## Case 1 — A Promise can outlive the Node event loop

On Node v22.23.5, Day 52 and Day 53 each reproduced the same four cancellations in three out of
three runs. The simulator file alone reproduced them with both configurations of the 60-second
runner flag. The first simulated charge was awaiting an abort, and the timer created by
`AbortSignal.timeout()` calls `unref()`. When the event loop became idle, the runner cancelled the
pending test and the three queued behind it. [Historical runs](../../.cursor/progress/evidence/day-55-step-b-simulator.md#historical-runs), [Node timer source](https://github.com/nodejs/node/blob/v22.23.5/lib/internal/abort_controller.js#L131-L152)

The original file passed 12/12 while a temporary referenced interval kept the event loop active.
Calling `unref()` on the same interval brought back the four cancellations. The repair injects the
existing test timer and explicitly fires abort after the simulator enters the provider path. One
case verifies that a timeout before charging leaves nothing refundable. The lost-response case
tries a decline token on the same payment ID and receives the stored successful charge. All 12
tests passed in every one of ten focused and ten full API unit runs after this repair.
[Simulator tests](../../api/tests/simulated-payment-gateway.test.ts), [timer control](../../.cursor/progress/evidence/day-55-step-b-simulator.md#isolated-file-and-timer-control)

## Case 2 — Identify the HTTP responder

Booking failed five times in 35 isolated runs before the repair. Some 404s returned plain text
or HTML with no test-server marker. The test listener bound the IPv6 wildcard `::`, while
Supertest used `127.0.0.1` for requests. On this macOS host a separate IPv4 listener could bind
the same port number. Adding a synthetic peer changed the same request from the expected 422
to the peer's 404. Removing it restored the expected response. The explicit IPv4 bind in the
repaired fixture made a competing bind fail with `EADDRINUSE`.
[Captured responses and toggle](../../.cursor/progress/evidence/day-55-step-c-http.md)

For the unexpected 201, a separate control sent the first payment to a peer that returned 401.
The setup ignored the response, leaving the booking `HELD`. The following payment reached the
intended API and succeeded with 201 where the test expected 409 on a confirmed booking. The test
now asserts the setup payment before testing the refusal. The shared client waits for its own
ephemeral `127.0.0.1` server to listen and closes it with `t.after`. Booking and flight each passed
35/35 isolated runs with the new fixture. The historical flight hangs lack traces that identify
their original responder. [HTTP fixture](../../api/tests/fixtures/http-client.ts), [payment control](../../.cursor/progress/evidence/day-55-step-c-http.md#toggle-the-cause)

## Close with the normal suite

Remove diagnostic instrumentation from the certification run. Keep the full suite count, track
skips and cancellations, and check the repair-specific case under the ordinary runner. R0 on
`bcf8847` passed all five suites, including 30 consecutive API unit runs at 640/640 and three API
integration runs at 310/310. The added integration test exercised concurrent-index recovery and
rollback. [Certification and inventory](../../.cursor/progress/evidence/day-55-r0.md), [rule for concurrent migrations](report-snapshots-and-query-shaped-indexes.md#day-55--resume-and-revert-a-concurrent-index-migration)

## Interview questions

- **Both revisions are red. What comes next?** Compare the exact runner and runtime, isolate the
  file, and make one testable hypothesis about the resource it is waiting on. Keep a historical
  green claim qualified when its original conditions are missing.
- **What makes the HTTP diagnosis stronger than repeated 404s?** The route and payload stayed
  fixed. The test-server marker, peer address, response body and controlled bind showed that the
  responding process changed.
- **How do you rule out a fixture date crossing a deadline?** Trace the clock supplied to each use
  case, then repeat on both sides of the supposed wall-clock cutoff. The booking control passed
  on both sides of its December departure because the business clock was injected.
