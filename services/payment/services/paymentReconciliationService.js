import { createStripeSessionLifecycleService } from "./stripeSessionLifecycleService.js";
import { createStripeCheckoutService } from "./stripeCheckoutService.js";
import { planStripeOutcome } from "./paymentWebhookWorkflow.js";
import { callBackendReconciliation } from "./backendReconciliationClient.js";

// Stripe API v1 can prune idempotency keys at 24 hours. Never blindly replay a
// creation after that window: keep the booking protected for manual recovery.
const SAFE_REPLAY_WINDOW_MS = 23 * 60 * 60 * 1000;

export async function reconcileDuePaymentAttempt(payment, {
    now = Date.now,
    recoverSession = group => createStripeCheckoutService().createCheckoutSession(group),
    reconcileSession = (sessionId, group) => createStripeSessionLifecycleService().reconcileSession(
        sessionId,
        group
    ),
    apply = instruction => callBackendReconciliation("apply", instruction)
} = {}) {
    if (
        !["creating", "pending_payment"].includes(payment.status) ||
        Date.parse(payment.expiresAt) > now()
    ) {
        return false;
    }

    let sessionId = payment.stripeSessionId;

    if (payment.status === "creating" && !sessionId) {
        const age = now() - Date.parse(payment.createdAt);

        if (
            !payment.stripeRequest ||
            !Number.isFinite(age) ||
            age < 0 ||
            age >= SAFE_REPLAY_WINDOW_MS
        ) {
            throw new Error(
                "Unresolved Stripe creation requires manual recovery; refusing to release seats or create another session."
            );
        }

        const recovered = await recoverSession(payment);

        if (
            recovered?.paymentGroupId !== payment.id ||
            !recovered.stripeSessionId?.startsWith("cs_test_")
        ) {
            throw new Error("Stripe recovery returned an invalid session.");
        }

        sessionId = recovered.stripeSessionId;
    }

    if (!sessionId) {
        throw new Error("Payment group has an inconsistent Checkout state.");
    }

    const session = await reconcileSession(sessionId, payment);

    if (session.stripeSessionId !== sessionId) {
        throw new Error("Stripe returned a different Checkout Session.");
    }

    let outcome;

    if (session.sessionStatus === "complete" && session.paymentStatus === "paid") {
        outcome = "paid";
    }
    else if (session.sessionStatus === "expired" && session.paymentStatus === "unpaid") {
        outcome = "expired";
    }
    else {
        throw new Error("Stripe Checkout has not reached a final supported outcome.");
    }

    const instruction = planStripeOutcome(session, payment, outcome);
    const result = await apply({
        paymentGroupId: payment.id,
        expectedStatus: payment.status,
        expectedStripeSessionId: payment.stripeSessionId ?? null,
        stripeSessionId: sessionId,
        status: instruction.outcome,
        stripePaymentIntentId: instruction.stripePaymentIntentId
    });

    if (typeof result?.applied !== "boolean") {
        throw new Error("Invalid reconciliation persistence result.");
    }

    return result.applied;
}

export async function runPaymentReconciliationCycle({
    fetchWork = limit => callBackendReconciliation("work", { limit }),
    reconcile = reconcileDuePaymentAttempt,
    synchronize = entry => callBackendReconciliation("synchronize", entry),
    finalize = () => callBackendReconciliation("finalize"),
    logger = console,
    limit = 25
} = {}) {
    const { duePayments, pendingBookings } = await fetchWork(limit);

    for (const payment of duePayments) {
        try {
            await reconcile(payment);
        } catch (error) {
            logger.error(`Could not reconcile payment ${payment.id}:`, error);
        }
    }

    for (const entry of pendingBookings) {
        try {
            await synchronize(entry);
        } catch (error) {
            logger.error(`Could not synchronize booking ${entry.bookingId}:`, error);
        }
    }

    await finalize();

    return {
        paymentsExamined: duePayments.length,
        bookingUpdatesExamined: pendingBookings.length
    };
}

export function startPaymentReconciliationWorker({
    intervalMs = 30000,
    run = runPaymentReconciliationCycle,
    logger = console
} = {}) {
    let running = false,
        stopped = false,
        activeRun = Promise.resolve();

    function tick() {
        if (running || stopped) {
            return;
        }

        running = true;
        activeRun = Promise.resolve().then(() => run())
            .catch(error => logger.error("Payment reconciliation cycle failed:", error))
            .finally(() => {
                running = false;
            });
    }

    const timer = setInterval(tick, intervalMs);
    timer.unref?.();
    tick();

    return async () => {
        stopped = true;
        clearInterval(timer);
        await activeRun;
    };
}
