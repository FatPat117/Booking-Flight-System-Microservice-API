# Day 55 Step 0 — API unit failure details

- Revision: `26a6be7c9034f5cd51691dd5114da5dd7c4a808f`
- Command: `npm test --workspace=@booking-flight-system/api`
- Runtime: Node `v22.23.5`, npm `10.9.9`
- Run timestamps are recorded in Asia/Ho_Chi_Minh (UTC+07:00).
- Diagnostic blocks are transcribed from the spec reporter. Workspace prefixes and trailing
  line whitespace were removed, and elapsed times and assertion output were preserved.
- The reporter can count a failed parent alongside its failing subtest. The CSV uses its
  counts as emitted. The flights-file flag detects reported failures or cancellations and
  is distinct from whether a run hung.

## Day 55 runs

### Run 1 — 2026-12-14T15:17:37+07:00

Exit 1; 636 passed, 0 failed, 4 cancelled. Wall time 4.478 s.

```text
test at tests/simulated-payment-gateway.test.ts:1:4706
✖ tok_timeout_before_charge: the first charge never reaches the provider, so it takes no money; charging the same id again succeeds (1.175ms)
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5271
✖ tok_lost_response: the provider takes the money but the answer is lost; charging the same id again answers that charge instead of charging twice
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5805
✖ tok_refund_fails_twice: the first two refunds fail as retryable, the third refunds, and a fourth still answers refunded
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:6471
✖ tok_refund_fails_permanently: every refund fails as not retryable
  'Promise resolution is still pending but the event loop has already resolved'
```

### Run 2 — 2026-12-14T15:17:41+07:00

Exit 1; 636 passed, 0 failed, 4 cancelled. Wall time 4.021 s.

```text
test at tests/simulated-payment-gateway.test.ts:1:4706
✖ tok_timeout_before_charge: the first charge never reaches the provider, so it takes no money; charging the same id again succeeds (0.796125ms)
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5271
✖ tok_lost_response: the provider takes the money but the answer is lost; charging the same id again answers that charge instead of charging twice
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5805
✖ tok_refund_fails_twice: the first two refunds fail as retryable, the third refunds, and a fourth still answers refunded
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:6471
✖ tok_refund_fails_permanently: every refund fails as not retryable
  'Promise resolution is still pending but the event loop has already resolved'
```

### Run 3 — 2026-12-14T15:17:45+07:00

Exit 1; 634 passed, 2 failed, 4 cancelled. Wall time 4.491 s.

```text
test at tests/flights.api.test.ts:1:27055
✖ whitespace-only origin (19.083167ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  404 !== 422

      at TestContext.<anonymous> (api/tests/flights.api.test.ts:1008:14)
      at process.processTicksAndRejections (node:internal/process/task_queues:103:5)
      at async Test.run (node:internal/test_runner/test:1054:7)
      at async TestContext.<anonymous> (api/tests/flights.api.test.ts:1003:5)
      at async Test.run (node:internal/test_runner/test:1054:7)
      at async Test.processPendingSubtests (node:internal/test_runner/test:744:7) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: 404,
    expected: 422,
    operator: 'strictEqual',
    diff: 'simple'
  }

test at tests/simulated-payment-gateway.test.ts:1:4706
✖ tok_timeout_before_charge: the first charge never reaches the provider, so it takes no money; charging the same id again succeeds (0.681584ms)
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5271
✖ tok_lost_response: the provider takes the money but the answer is lost; charging the same id again answers that charge instead of charging twice
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5805
✖ tok_refund_fails_twice: the first two refunds fail as retryable, the third refunds, and a fourth still answers refunded
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:6471
✖ tok_refund_fails_permanently: every refund fails as not retryable
  'Promise resolution is still pending but the event loop has already resolved'
```

### Run 4 — 2026-12-14T15:17:50+07:00

Exit 1; 635 passed, 1 failed, 4 cancelled. Wall time 4.501 s.

```text
test at tests/bookings.api.test.ts:1:21791
✖ DELETE a HELD booking returns 200 with the cancelled booking and no refund, then 409 on the owner's second cancel, and releases every seat once (32.163041ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  404 !== 200

      at TestContext.<anonymous> (api/tests/bookings.api.test.ts:719:10)
      at process.processTicksAndRejections (node:internal/process/task_queues:103:5)
      at async Test.run (node:internal/test_runner/test:1054:7)
      at async Test.processPendingSubtests (node:internal/test_runner/test:744:7) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: 404,
    expected: 200,
    operator: 'strictEqual',
    diff: 'simple'
  }

test at tests/simulated-payment-gateway.test.ts:1:4706
✖ tok_timeout_before_charge: the first charge never reaches the provider, so it takes no money; charging the same id again succeeds (0.866583ms)
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5271
✖ tok_lost_response: the provider takes the money but the answer is lost; charging the same id again answers that charge instead of charging twice
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5805
✖ tok_refund_fails_twice: the first two refunds fail as retryable, the third refunds, and a fourth still answers refunded
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:6471
✖ tok_refund_fails_permanently: every refund fails as not retryable
  'Promise resolution is still pending but the event loop has already resolved'
```

### Run 5 — 2026-12-14T15:17:54+07:00

Exit 1; 636 passed, 0 failed, 4 cancelled. Wall time 4.578 s.

```text
test at tests/simulated-payment-gateway.test.ts:1:4706
✖ tok_timeout_before_charge: the first charge never reaches the provider, so it takes no money; charging the same id again succeeds (0.930334ms)
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5271
✖ tok_lost_response: the provider takes the money but the answer is lost; charging the same id again answers that charge instead of charging twice
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5805
✖ tok_refund_fails_twice: the first two refunds fail as retryable, the third refunds, and a fourth still answers refunded
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:6471
✖ tok_refund_fails_permanently: every refund fails as not retryable
  'Promise resolution is still pending but the event loop has already resolved'
```

### Run 6 — 2026-12-14T15:17:59+07:00

Exit 1; 636 passed, 0 failed, 4 cancelled. Wall time 4.665 s.

```text
test at tests/simulated-payment-gateway.test.ts:1:4706
✖ tok_timeout_before_charge: the first charge never reaches the provider, so it takes no money; charging the same id again succeeds (0.99925ms)
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5271
✖ tok_lost_response: the provider takes the money but the answer is lost; charging the same id again answers that charge instead of charging twice
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5805
✖ tok_refund_fails_twice: the first two refunds fail as retryable, the third refunds, and a fourth still answers refunded
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:6471
✖ tok_refund_fails_permanently: every refund fails as not retryable
  'Promise resolution is still pending but the event loop has already resolved'
```

### Run 7 — 2026-12-14T15:18:03+07:00

Exit 1; 636 passed, 0 failed, 4 cancelled. Wall time 4.447 s.

```text
test at tests/simulated-payment-gateway.test.ts:1:4706
✖ tok_timeout_before_charge: the first charge never reaches the provider, so it takes no money; charging the same id again succeeds (0.717959ms)
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5271
✖ tok_lost_response: the provider takes the money but the answer is lost; charging the same id again answers that charge instead of charging twice
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5805
✖ tok_refund_fails_twice: the first two refunds fail as retryable, the third refunds, and a fourth still answers refunded
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:6471
✖ tok_refund_fails_permanently: every refund fails as not retryable
  'Promise resolution is still pending but the event loop has already resolved'
```

### Run 8 — 2026-12-14T15:18:08+07:00

Exit 1; 636 passed, 0 failed, 4 cancelled. Wall time 4.507 s.

```text
test at tests/simulated-payment-gateway.test.ts:1:4706
✖ tok_timeout_before_charge: the first charge never reaches the provider, so it takes no money; charging the same id again succeeds (0.720125ms)
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5271
✖ tok_lost_response: the provider takes the money but the answer is lost; charging the same id again answers that charge instead of charging twice
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5805
✖ tok_refund_fails_twice: the first two refunds fail as retryable, the third refunds, and a fourth still answers refunded
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:6471
✖ tok_refund_fails_permanently: every refund fails as not retryable
  'Promise resolution is still pending but the event loop has already resolved'
```

### Run 9 — 2026-12-14T15:18:12+07:00

Exit 1; 636 passed, 0 failed, 4 cancelled. Wall time 4.549 s.

```text
test at tests/simulated-payment-gateway.test.ts:1:4706
✖ tok_timeout_before_charge: the first charge never reaches the provider, so it takes no money; charging the same id again succeeds (0.862708ms)
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5271
✖ tok_lost_response: the provider takes the money but the answer is lost; charging the same id again answers that charge instead of charging twice
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5805
✖ tok_refund_fails_twice: the first two refunds fail as retryable, the third refunds, and a fourth still answers refunded
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:6471
✖ tok_refund_fails_permanently: every refund fails as not retryable
  'Promise resolution is still pending but the event loop has already resolved'
```

### Run 10 — 2026-12-14T15:18:17+07:00

Exit 1; 636 passed, 0 failed, 4 cancelled. Wall time 4.296 s.

```text
test at tests/simulated-payment-gateway.test.ts:1:4706
✖ tok_timeout_before_charge: the first charge never reaches the provider, so it takes no money; charging the same id again succeeds (0.779917ms)
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5271
✖ tok_lost_response: the provider takes the money but the answer is lost; charging the same id again answers that charge instead of charging twice
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:5805
✖ tok_refund_fails_twice: the first two refunds fail as retryable, the third refunds, and a fourth still answers refunded
  'Promise resolution is still pending but the event loop has already resolved'

test at tests/simulated-payment-gateway.test.ts:1:6471
✖ tok_refund_fails_permanently: every refund fails as not retryable
  'Promise resolution is still pending but the event loop has already resolved'
```

## Recovered Day 54 booking assertions

Three booking assertions from the original Day 54 logs are reproduced below for Step C.
The saved output identifies assertion sites and values. It does not include response bodies,
so it cannot establish why those HTTP statuses were returned.

### Day 54 run 8

```text
test at tests/bookings.api.test.ts:1:30154
✖ DELETE a paid CONFIRMED booking answers 200 with the cancelled booking and the refund REFUND_PENDING, the seat free (Day 50) (17.310833ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  401 !== 200

      at seedFlight (api/tests/bookings.api.test.ts:207:12)
      at process.processTicksAndRejections (node:internal/process/task_queues:103:5)
      at async TestContext.<anonymous> (api/tests/bookings.api.test.ts:940:20)
      at async Test.run (node:internal/test_runner/test:1054:7)
      at async Test.processPendingSubtests (node:internal/test_runner/test:744:7) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: 401,
    expected: 200,
    operator: 'strictEqual',
    diff: 'simple'
  }
```

### Day 54 run 19

```text
test at tests/bookings.api.test.ts:1:25410
✖ another account's lapsed hold is 404 on DELETE; the owner 1 ms before the deadline still cancels with 200 (13.730042ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  404 !== 201

      at seedFlight (api/tests/bookings.api.test.ts:200:10)
      at process.processTicksAndRejections (node:internal/process/task_queues:103:5)
      at async TestContext.<anonymous> (api/tests/bookings.api.test.ts:809:20)
      at async Test.run (node:internal/test_runner/test:1054:7)
      at async Test.processPendingSubtests (node:internal/test_runner/test:744:7) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: 404,
    expected: 201,
    operator: 'strictEqual',
    diff: 'simple'
  }
```

### Day 54 run 27

```text
test at tests/bookings.api.test.ts:1:37938
✖ a CONFIRMED booking, or a hold with 60 s or less left, is 409 BOOKING_NOT_PAYABLE without a charge (52.688958ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

  201 !== 409

      at TestContext.<anonymous> (api/tests/bookings.api.test.ts:1159:12)
      at process.processTicksAndRejections (node:internal/process/task_queues:103:5)
      at async Test.run (node:internal/test_runner/test:1054:7)
      at async Test.processPendingSubtests (node:internal/test_runner/test:744:7) {
    generatedMessage: true,
    code: 'ERR_ASSERTION',
    actual: 201,
    expected: 409,
    operator: 'strictEqual',
    diff: 'simple'
  }
```
