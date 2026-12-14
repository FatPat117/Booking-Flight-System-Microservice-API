import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { createApp } from "../src/app.js";
import type { AuditRecorder } from "../src/audit/audit-recorder.js";
import { createCreateBooking } from "../src/bookings/create-booking.js";
import { createCreateFlight } from "../src/flights/create-flight.js";
import { createNoopOutboxRepository } from "../src/outbox/noop-outbox-repository.js";
import { createGetFlight } from "../src/flights/get-flight.js";
import { createListFlights } from "../src/flights/list-flights.js";
import type { BookingRepository } from "../src/bookings/booking-repository.js";
import type { HealthChecks } from "../src/health/health-checks.js";
import type { Logger } from "../src/observability/logger.js";
import type { TransactionRunner } from "../src/transactions/transaction-runner.js";
import {
  createInMemoryAircraftRepository,
  createInMemoryAirportRepository,
  createInMemoryBookingRepository,
  createInMemoryFlightRepository,
  createInMemoryFlightSearch,
  createInMemoryFlightStore,
  createInMemoryHealthChecks,
  createUnusedBookingReads,
  createUnusedFlightSeatMap,
  createUnusedOpenFlight,
  createUnusedPayForBooking,
  createUnusedAdminReports,
  createUnusedReferenceData,
} from "./fakes/in-memory.js";
import { createHttpClient } from "./fixtures/http-client.js";
import { TEST_AIRPORTS } from "./fixtures/flights.js";


function createNoopAuditRecorder(): AuditRecorder {
  return {
    async record() {},
  };
}

function createPassthroughTransactionRunner(): TransactionRunner {
  return {
    async run(operation) {
      return operation();
    },
  };
}

function createMemoryLogger(): Logger {
  return {
    info() {},
    warn() {},
    error() {},
  };
}

function createTestCreateBooking(
  bookingRepository: BookingRepository,
) {
  return createCreateBooking({
    bookingRepository,
    auditRecorder: createNoopAuditRecorder(),
    outboxRepository: createNoopOutboxRepository(),
    transactionRunner: createPassthroughTransactionRunner(),
    generateId: () => "fixed-booking-id",
    generateReference: () => "K7Q4PZ",
    generateAuditId: () => "fixed-audit-id",
    generateOutboxId: () => "fixed-outbox-id",
    getRequestId: () => "fixed-request-id",
    getCurrentTime: () => new Date("2026-07-20T00:00:00.000Z"),
  });
}

async function createTestContext(t: TestContext) {
  const flights = createInMemoryFlightStore();

  const flightRepository = createInMemoryFlightRepository(flights);
  const bookingRepository = createInMemoryBookingRepository({ flights });

  const createFlight = createCreateFlight({
    flightRepository,
    airportRepository: createInMemoryAirportRepository(),
    aircraftRepository: createInMemoryAircraftRepository(),
    auditRecorder: createNoopAuditRecorder(),
    outboxRepository: createNoopOutboxRepository(),
    transactionRunner: createPassthroughTransactionRunner(),
    generateId: () => "fixed-flight-id",
    generateAuditId: () => "fixed-audit-id",
    generateOutboxId: () => "fixed-outbox-id",
    getRequestId: () => "fixed-request-id",
    getCurrentTime: () => new Date("2026-07-20T00:00:00.000Z"),
  });

  const listFlights = createListFlights({
    flightRepository,
    getCurrentTime: () => new Date("2026-07-20T00:00:00.000Z"),
  });

  const healthChecks = createInMemoryHealthChecks();

  const app = createApp({
    getFlight: createGetFlight({
      flightSearch: createInMemoryFlightSearch(flights, TEST_AIRPORTS),
      getCurrentTime: () => new Date("2026-07-20T00:00:00.000Z"),
    }),
    createFlight,
    ...createUnusedOpenFlight(),
    ...createUnusedFlightSeatMap(),
    createBooking: createTestCreateBooking(bookingRepository),
    cancelBooking: async () => ({ outcome: "not-found" as const }),
    changeSeat: async () => ({ outcome: "not-found" as const }),
    searchFlights: async () => ({ outcome: "success" as const, items: [], page: { hasNextPage: false, nextCursor: null } }),
    ...createUnusedBookingReads(),
    ...createUnusedPayForBooking(),
    ...createUnusedReferenceData(),
    ...createUnusedAdminReports(),
    listFlights,
    logger: createMemoryLogger(),
    healthChecks,
    jwtSecret: "test-jwt-secret-at-least-32-chars!!",
  });

  return {
    client: await createHttpClient(t, app),
  };
}

test("GET /live returns liveness status", async (t) => {
  const { client } = await createTestContext(t);

  const response = await client.get("/live");

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    status: "ok",
  });
  assert.equal(typeof response.headers["x-request-id"], "string");
});

test("GET /health remains a liveness alias", async (t) => {
  const { client } = await createTestContext(t);

  const response = await client.get("/health");

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    status: "ok",
  });
});

test("GET /ready returns ok when database is available", async (t) => {
  const { client } = await createTestContext(t);

  const response = await client.get("/ready");

  assert.equal(response.status, 200);
  assert.deepEqual(response.body, {
    status: "ok",
    checks: {
      database: {
        status: "ok",
      },
    },
  });
});

test("GET /ready returns 503 when database is unavailable", async (t) => {
  const flights = createInMemoryFlightStore();

  const flightRepository = createInMemoryFlightRepository(flights);
  const bookingRepository = createInMemoryBookingRepository({ flights });

  const createFlight = createCreateFlight({
    flightRepository,
    airportRepository: createInMemoryAirportRepository(),
    aircraftRepository: createInMemoryAircraftRepository(),
    auditRecorder: createNoopAuditRecorder(),
    outboxRepository: createNoopOutboxRepository(),
    transactionRunner: createPassthroughTransactionRunner(),
    generateId: () => "fixed-flight-id",
    generateAuditId: () => "fixed-audit-id",
    generateOutboxId: () => "fixed-outbox-id",
    getRequestId: () => "fixed-request-id",
    getCurrentTime: () => new Date("2026-07-20T00:00:00.000Z"),
  });

  const listFlights = createListFlights({
    flightRepository,
    getCurrentTime: () => new Date("2026-07-20T00:00:00.000Z"),
  });

  const unhealthyHealthChecks: HealthChecks = {
    async checkReadiness() {
      return {
        status: "unavailable",
        checks: {
          database: {
            status: "unavailable",
          },
        },
      };
    },
  };

  const app = createApp({
    getFlight: createGetFlight({
      flightSearch: createInMemoryFlightSearch(flights, TEST_AIRPORTS),
      getCurrentTime: () => new Date("2026-07-20T00:00:00.000Z"),
    }),
    createFlight,
    ...createUnusedOpenFlight(),
    ...createUnusedFlightSeatMap(),
    createBooking: createTestCreateBooking(bookingRepository),
    cancelBooking: async () => ({ outcome: "not-found" as const }),
    changeSeat: async () => ({ outcome: "not-found" as const }),
    searchFlights: async () => ({ outcome: "success" as const, items: [], page: { hasNextPage: false, nextCursor: null } }),
    ...createUnusedBookingReads(),
    ...createUnusedPayForBooking(),
    ...createUnusedReferenceData(),
    ...createUnusedAdminReports(),
    listFlights,
    logger: createMemoryLogger(),
    healthChecks: unhealthyHealthChecks,
    jwtSecret: "test-jwt-secret-at-least-32-chars!!",
  });

  const client = await createHttpClient(t, app);
  const response = await client.get("/ready");

  assert.equal(response.status, 503);
  assert.deepEqual(response.body, {
    status: "unavailable",
    checks: {
      database: {
        status: "unavailable",
      },
    },
  });
});
