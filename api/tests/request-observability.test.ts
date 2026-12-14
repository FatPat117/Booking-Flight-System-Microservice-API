import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { createApp } from "../src/app.js";
import type { AuditRecorder } from "../src/audit/audit-recorder.js";
import { createCreateBooking } from "../src/bookings/create-booking.js";
import { createCreateFlight } from "../src/flights/create-flight.js";
import { createNoopOutboxRepository } from "../src/outbox/noop-outbox-repository.js";
import type { FlightRepository } from "../src/flights/flight-repository.js";
import { createGetFlight } from "../src/flights/get-flight.js";
import { createListFlights } from "../src/flights/list-flights.js";
import type { Logger, LogFields } from "../src/observability/logger.js";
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

type MemoryLogEntry = {
  level: "info" | "warn" | "error";
  message: string;
  fields?: LogFields;
};

function createMemoryLogger() {
  const entries: MemoryLogEntry[] = [];

  const logger: Logger = {
    info(message, fields) {
      entries.push(
        fields === undefined
          ? { level: "info", message }
          : { level: "info", message, fields },
      );
    },
    warn(message, fields) {
      entries.push(
        fields === undefined
          ? { level: "warn", message }
          : { level: "warn", message, fields },
      );
    },
    error(message, fields) {
      entries.push(
        fields === undefined
          ? { level: "error", message }
          : { level: "error", message, fields },
      );
    },
  };

  return {
    logger,
    entries,
  };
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

  const createBooking = createCreateBooking({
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

  const listFlights = createListFlights({
    flightRepository,
    getCurrentTime: () => new Date("2026-07-20T00:00:00.000Z"),
  });

  const { logger, entries } = createMemoryLogger();

  const app = createApp({
    getFlight: createGetFlight({
      flightSearch: createInMemoryFlightSearch(flights, TEST_AIRPORTS),
      getCurrentTime: () => new Date("2026-07-20T00:00:00.000Z"),
    }),
    createFlight,
    ...createUnusedOpenFlight(),
    ...createUnusedFlightSeatMap(),
    createBooking,
    cancelBooking: async () => ({ outcome: "not-found" as const }),
    changeSeat: async () => ({ outcome: "not-found" as const }),
    searchFlights: async () => ({ outcome: "success" as const, items: [], page: { hasNextPage: false, nextCursor: null } }),
    ...createUnusedBookingReads(),
    ...createUnusedPayForBooking(),
    ...createUnusedReferenceData(),
    ...createUnusedAdminReports(),
    listFlights,
    logger,
    healthChecks: createInMemoryHealthChecks(),
    jwtSecret: "test-jwt-secret-at-least-32-chars!!",
  });

  return {
    client: await createHttpClient(t, app),
    logs: entries,
  };
}

test("adds x-request-id when client does not provide one", async (t) => {
  const { client } = await createTestContext(t);

  const response = await client.get("/health");

  assert.equal(response.status, 200);

  const requestId = response.headers["x-request-id"];
  assert.equal(typeof requestId, "string");
  assert.ok(typeof requestId === "string" && requestId.length > 0);
  assert.equal(response.headers["x-correlation-id"], requestId);
});

test("reuses client-provided x-request-id", async (t) => {
  const { client } = await createTestContext(t);

  const response = await client
    .get("/health")
    .set("x-request-id", "client-req-123");

  assert.equal(response.status, 200);
  assert.equal(response.headers["x-request-id"], "client-req-123");
  assert.equal(response.headers["x-correlation-id"], "client-req-123");
});

test("logs request started and finished events", async (t) => {
  const { client, logs } = await createTestContext(t);

  const response = await client.get("/api/flights");

  assert.equal(response.status, 200);

  const started = logs.find(
    (entry) => entry.message === "request_started",
  );
  const finished = logs.find(
    (entry) => entry.message === "request_finished",
  );

  assert.ok(started);
  assert.ok(finished);

  assert.equal(started.fields?.method, "GET");
  assert.equal(started.fields?.path, "/api/flights");
  assert.equal(finished.fields?.statusCode, 200);
  assert.equal(typeof finished.fields?.durationMs, "number");
  assert.ok(Number(finished.fields?.durationMs) >= 0);

  assert.equal(
    started.fields?.requestId,
    response.headers["x-request-id"],
  );
  assert.equal(
    finished.fields?.requestId,
    response.headers["x-request-id"],
  );
  assert.equal(
    started.fields?.correlationId,
    response.headers["x-correlation-id"],
  );
  assert.equal(
    finished.fields?.correlationId,
    response.headers["x-correlation-id"],
  );
  assert.equal(
    response.headers["x-correlation-id"],
    response.headers["x-request-id"],
  );
});

test("logs unexpected errors with request id without leaking them to client", async (t) => {
  const failingRepository: FlightRepository = {
    async findPage() {
      throw new Error("sensitive database failure");
    },
    async findById() {
      return undefined;
    },
    async findSeats() {
      return undefined;
    },
    async changeStatus() {
      return { outcome: "not-found" };
    },
    async create() {
      return {
        outcome: "created",
      };
    },
  };

  const flights = createInMemoryFlightStore();
  const bookingRepository = createInMemoryBookingRepository({ flights });

  const createFlight = createCreateFlight({
    flightRepository: failingRepository,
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
    flightRepository: failingRepository,
    getCurrentTime: () => new Date("2026-07-20T00:00:00.000Z"),
  });

  const createBooking = createCreateBooking({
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

  const { logger, entries } = createMemoryLogger();

  const app = createApp({
    getFlight: createGetFlight({
      flightSearch: createInMemoryFlightSearch(createInMemoryFlightStore(), TEST_AIRPORTS),
      getCurrentTime: () => new Date("2026-07-20T00:00:00.000Z"),
    }),
    createFlight,
    ...createUnusedOpenFlight(),
    ...createUnusedFlightSeatMap(),
    createBooking,
    cancelBooking: async () => ({ outcome: "not-found" as const }),
    changeSeat: async () => ({ outcome: "not-found" as const }),
    searchFlights: async () => ({ outcome: "success" as const, items: [], page: { hasNextPage: false, nextCursor: null } }),
    ...createUnusedBookingReads(),
    ...createUnusedPayForBooking(),
    ...createUnusedReferenceData(),
    ...createUnusedAdminReports(),
    listFlights,
    logger,
    healthChecks: {
      async checkReadiness() {
        return {
          status: "ok",
          checks: {
            database: {
              status: "ok",
            },
          },
        };
      },
    },
    jwtSecret: "test-jwt-secret-at-least-32-chars!!",
  });

  const client = await createHttpClient(t, app);
  const response = await client
    .get("/api/flights")
    .set("x-request-id", "req-error-1");

  assert.equal(response.status, 500);
  assert.equal(response.body.error.code, "INTERNAL_SERVER_ERROR");
  assert.ok(
    !JSON.stringify(response.body).includes("sensitive database failure"),
  );

  const errorLog = entries.find(
    (entry) =>
      entry.level === "error" && entry.message === "unexpected_error",
  );

  assert.ok(errorLog);
  assert.equal(errorLog.fields?.requestId, "req-error-1");
  assert.equal(
    errorLog.fields?.errorMessage,
    "sensitive database failure",
  );
});
