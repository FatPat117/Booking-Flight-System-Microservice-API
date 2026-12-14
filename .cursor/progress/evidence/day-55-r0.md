# Day 55 — R0 certification

**R0 passed on `bcf8847`** on 2026-12-14. The tested revision includes
the report-index repair (`ca7e4cb`), the simulator timeout repair (`b559509`)
and the IPv4 HTTP test fixture (`bcf8847`).

## Runtime and results

Node `v22.23.5`, npm `10.9.9`, PostgreSQL 16.15, Vietnam time (UTC+07:00).
The 30 API unit runs used the unmodified npm entry point, the spec reporter, the configured
60-second runner timeout and a separate 120-second process watchdog. There was no diagnostic
preload or force-exit flag for unit. API integration used the repository's existing sequential
runner and configured 120-second runner timeout. The API and identity integration commands target
`booking_test` and `identity_test`, respectively.

| Suite | Command from repository root | Green runs | Passed per run |
|---|---|---:|---:|
| API unit | `npm test --workspace=@booking-flight-system/api` | 30/30 | 640/640 |
| API integration | `npm run test:integration --workspace=@booking-flight-system/api` | 3/3 | 310/310 |
| Flight notifier unit | `npm test --workspace=@booking-flight-system/flight-notifier` | 1/1 | 20/20 |
| Identity unit | `npm test --workspace=@booking-flight-system/identity` | 1/1 | 12/12 |
| Identity integration | `npm run test:integration --workspace=@booking-flight-system/identity` | 1/1 | 7/7 |

All reported tests passed with zero cancellations and skips. Source typecheck passed in API,
flight notifier, identity and contracts. Test typecheck passed in API, flight notifier and identity,
the three workspaces that define it. The flight notifier workspace defines a unit suite only.
Postman was optional and was not run for this checkpoint.

## Timing and count reconciliation

The [30-run CSV](day-55-r0-api-unit-runs.csv) uses the same columns as
[Day 54](day-54-step-0-unit-runs.csv). Run starts ranged from 16:22:53
to 16:24:56. Including npm, wall times ranged from 3.473
to 4.757 s, with a median of 4.370 s and a
total of 126.931 s. There were no runner or process watchdog timeouts. The 30 runs
reported 19,200 API unit passes.

| API integration run | Local start | Wall s | Result |
|---:|---|---:|---:|
| 1 | 16:25:11 | 116.381 | 310/310 |
| 2 | 16:27:08 | 122.028 | 310/310 |
| 3 | 16:29:10 | 122.854 | 310/310 |

### Test inventory

| Suite | Day 54 reference | Removed | Added | R0 |
|---|---:|---:|---:|---:|
| API unit | 640 | 0 | 0 | 640 |
| API integration | 309 | 0 | 1 | 310 |
| Flight notifier unit | 20 | 0 | 0 | 20 |
| Identity unit | 12 | 0 | 0 | 12 |
| Identity integration | 7 | 0 | 0 | 7 |
| Total per pass through the matrix | 988 | 0 | 1 | 989 |

## Repair checks

- The interrupted-index recovery, rerun and rollback regression passed in all three API integration
  runs. Step A also exercised the CLI rollback and apply against the guarded test database.
- All API unit runs contained the 12 simulator cases, including both controlled timeout paths.
- Booking and flight passed 35 focused runs each before the full API certification. No flight file
  hang occurred in the 30 R0 runs. An IPv4 peer could reproduce a pending request in the Step C
  control. The original Day 53 and Step B flight hangs lack traces that identify their causes.

Details are in the [Day 55 progress log](../DAY-55.md), the [Step B control](day-55-step-b-simulator.md)
and the [Step C control](day-55-step-c-http.md). Raw execution logs are under
`/private/tmp/day55-r0-20261214-162253/`.
