import assert from "node:assert/strict";
import test from "node:test";

import { vnd } from "../src/money/money.js";
import {
  createSimulatedPaymentGateway,
  SIMULATOR_DECLINE_TOKEN,
  SIMULATOR_LOST_RESPONSE_TOKEN,
  SIMULATOR_REFUND_FAILS_PERMANENTLY_TOKEN,
  SIMULATOR_REFUND_FAILS_TWICE_TOKEN,
  SIMULATOR_SUCCESS_TOKEN,
  SIMULATOR_TIMEOUT_BEFORE_CHARGE_TOKEN,
  type SimulatorTimers,
} from "../src/payments/simulated-payment-gateway.js";

const AMOUNT = vnd(3_000_000);
const TEST_TIMEOUT_MS = 30;

function simulator(timers?: SimulatorTimers) {
  return createSimulatedPaymentGateway({
    delayMs: 0,
    timeoutMs: TEST_TIMEOUT_MS,
    ...(timers === undefined ? {} : { timers }),
  });
}

function charge(token: string, paymentId = crypto.randomUUID()) {
  return { paymentId, amount: AMOUNT, paymentMethodToken: token };
}

function refundOf(paymentId: string) {
  return { paymentId, providerReference: `sim_ch_${paymentId}`, amount: AMOUNT };
}

test("tok_success charges and returns a provider reference derived from the payment id", async () => {
  const gateway = simulator();
  const request = charge(SIMULATOR_SUCCESS_TOKEN);

  assert.deepEqual(await gateway.charge(request), {
    outcome: "succeeded",
    providerReference: `sim_ch_${request.paymentId}`,
  });
});

test("tok_decline is declined as card_declined", async () => {
  const gateway = simulator();

  assert.deepEqual(await gateway.charge(charge(SIMULATOR_DECLINE_TOKEN)), {
    outcome: "declined",
    reason: "card_declined",
  });
});

test("a token the simulator never issued is declined as unknown_payment_method", async () => {
  const gateway = simulator();

  assert.deepEqual(await gateway.charge(charge("tok_4242424242424242")), {
    outcome: "declined",
    reason: "unknown_payment_method",
  });
});

test("charging the same payment id twice answers the first result, even with another token (provider-side idempotency)", async () => {
  const gateway = simulator();
  const paymentId = crypto.randomUUID();

  const first = await gateway.charge(charge(SIMULATOR_SUCCESS_TOKEN, paymentId));
  const second = await gateway.charge(charge(SIMULATOR_DECLINE_TOKEN, paymentId));

  assert.deepEqual(second, first);
  assert.equal(first.outcome, "succeeded");
});

test("a succeeded charge can be refunded, and refunding it again still answers refunded", async () => {
  const gateway = simulator();
  const request = charge(SIMULATOR_SUCCESS_TOKEN);
  await gateway.charge(request);

  assert.deepEqual(await gateway.refund(refundOf(request.paymentId)), { outcome: "refunded" });
  assert.deepEqual(await gateway.refund(refundOf(request.paymentId)), { outcome: "refunded" });
});

test("refunding a charge the simulator never made fails unknown_charge, not retryable", async () => {
  const gateway = simulator();
  const declined = charge(SIMULATOR_DECLINE_TOKEN);
  await gateway.charge(declined);

  for (const paymentId of [declined.paymentId, crypto.randomUUID()]) {
    assert.deepEqual(
      await gateway.refund({ paymentId, providerReference: "sim_ch_x", amount: AMOUNT }),
      { outcome: "failed", reason: "unknown_charge", retryable: false },
    );
  }
});

/**
 * The test controls when a simulated delay resolves and when the timeout
 * fires. A charge that never answers cannot rely on AbortSignal.timeout()
 * alone to keep the Node event loop alive (Day 55).
 */
function manualTimers() {
  const waits: number[] = [];
  const timeouts: number[] = [];
  const controllers: AbortController[] = [];
  let releaseWaits = true;

  return {
    waits,
    timeouts,
    holdWaits() {
      releaseWaits = false;
    },
    fireTimeouts() {
      for (const controller of controllers) {
        controller.abort(new DOMException("timed out", "TimeoutError"));
      }
    },
    timers: {
      wait(ms: number, signal: AbortSignal) {
        waits.push(ms);
        if (releaseWaits) {
          return Promise.resolve();
        }
        return new Promise<void>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      },
      timeoutSignal(ms: number) {
        timeouts.push(ms);
        const controller = new AbortController();
        controllers.push(controller);
        return controller.signal;
      },
    },
  };
}

test("delayMs is waited once per call, under the adapter's timeout", async () => {
  const clock = manualTimers();
  const gateway = createSimulatedPaymentGateway({ delayMs: 40, timeoutMs: 1_000, timers: clock.timers });
  const request = charge(SIMULATOR_SUCCESS_TOKEN);

  await gateway.charge(request);
  await gateway.refund(refundOf(request.paymentId));

  assert.deepEqual(clock.waits, [40, 40]);
  assert.deepEqual(clock.timeouts, [1_000, 1_000]);
});

test("the timeout aborts a slow call and answers unknown instead of waiting for it", async () => {
  const clock = manualTimers();
  const gateway = createSimulatedPaymentGateway({ delayMs: 5_000, timeoutMs: 50, timers: clock.timers });
  const request = charge(SIMULATOR_SUCCESS_TOKEN);
  clock.holdWaits();

  let settled = false;
  const pending = gateway.charge(request).finally(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false, "the call must still be waiting before the timeout fires");

  clock.fireTimeouts();
  assert.deepEqual(await pending, { outcome: "unknown", reason: "timeout" });

  const refund = gateway.refund(refundOf(request.paymentId));
  clock.fireTimeouts();
  assert.deepEqual(await refund, { outcome: "unknown", reason: "timeout" });
});

test("tok_timeout_before_charge: the first charge never reaches the provider, so it takes no money; charging the same id again succeeds", async () => {
  const clock = manualTimers();
  const gateway = simulator(clock.timers);
  const request = charge(SIMULATOR_TIMEOUT_BEFORE_CHARGE_TOKEN);

  const pending = gateway.charge(request);
  // Let the provider path run before firing the timeout, as in the lost-response case.
  await new Promise<void>((resolve) => setImmediate(resolve));
  clock.fireTimeouts();
  assert.deepEqual(await pending, { outcome: "unknown", reason: "timeout" });
  assert.deepEqual(await gateway.refund(refundOf(request.paymentId)), {
    outcome: "failed",
    reason: "unknown_charge",
    retryable: false,
  });

  assert.deepEqual(await gateway.charge(request), {
    outcome: "succeeded",
    providerReference: `sim_ch_${request.paymentId}`,
  });
});

test("tok_lost_response: the provider takes the money but the answer is lost; charging the same id again answers that charge instead of charging twice", async () => {
  const clock = manualTimers();
  const gateway = simulator(clock.timers);
  const request = charge(SIMULATOR_LOST_RESPONSE_TOKEN);

  const pending = gateway.charge(request);
  await new Promise<void>((resolve) => setImmediate(resolve));
  clock.fireTimeouts();
  assert.deepEqual(await pending, { outcome: "unknown", reason: "timeout" });

  // A different token would be declined if the provider had not stored the first charge.
  assert.deepEqual(await gateway.charge({ ...request, paymentMethodToken: SIMULATOR_DECLINE_TOKEN }), {
    outcome: "succeeded",
    providerReference: `sim_ch_${request.paymentId}`,
  });
  assert.deepEqual(await gateway.refund(refundOf(request.paymentId)), { outcome: "refunded" });
});

test("tok_refund_fails_twice: the first two refunds fail as retryable, the third refunds, and a fourth still answers refunded", async () => {
  const gateway = simulator();
  const request = charge(SIMULATOR_REFUND_FAILS_TWICE_TOKEN);
  await gateway.charge(request);
  const transient = { outcome: "failed", reason: "provider_unavailable", retryable: true };

  assert.deepEqual(await gateway.refund(refundOf(request.paymentId)), transient);
  assert.deepEqual(await gateway.refund(refundOf(request.paymentId)), transient);
  assert.deepEqual(await gateway.refund(refundOf(request.paymentId)), { outcome: "refunded" });
  assert.deepEqual(await gateway.refund(refundOf(request.paymentId)), { outcome: "refunded" });
});

test("tok_refund_fails_permanently: every refund fails as not retryable", async () => {
  const gateway = simulator();
  const request = charge(SIMULATOR_REFUND_FAILS_PERMANENTLY_TOKEN);
  await gateway.charge(request);
  const permanent = { outcome: "failed", reason: "card_account_closed", retryable: false };

  assert.deepEqual(await gateway.refund(refundOf(request.paymentId)), permanent);
  assert.deepEqual(await gateway.refund(refundOf(request.paymentId)), permanent);
});
