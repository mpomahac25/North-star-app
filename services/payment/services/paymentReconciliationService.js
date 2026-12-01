// Payment microservice owns reconciliation decisions and the retry worker.
// PostgreSQL is accessed exclusively through the backend coordination API.
import { createStripeSessionLifecycleService } from "./stripeSessionLifecycleService.js";
import { callBackendReconciliation } from "./backendReconciliationClient.js";

export function validateStripeReconciliation(result, payment) {
    if (result?.stripeSessionId !== payment.stripeSessionId ||
        result.paymentId !== payment.id ||
        result.checkoutAttemptId !== payment.checkoutAttemptId ||
        result.bookingId !== String(payment.bookingId) ||
        result.amountCents !== payment.amountCents || result.currency !== payment.currency ||
        !["open", "complete", "expired"].includes(result.sessionStatus) ||
        !["paid", "unpaid", "no_payment_required"].includes(result.paymentStatus)) {
        throw new Error("Stripe reconciliation details do not match the payment.");
    }
}

export async function reconcileDuePaymentAttempt(payment, {
    now = Date.now,
    reconcileSession = sessionId => createStripeSessionLifecycleService().reconcileSession(sessionId),
    apply = instruction => callBackendReconciliation("apply", instruction)
} = {}) {
    if (!["creating", "pending_payment"].includes(payment.status) ||
        new Date(payment.expiresAt).getTime() > now()) return false;

    let status;
    let stripePaymentIntentId = null;
    if (payment.status === "creating" && !payment.stripeSessionId) {
        status = "expired";
    } else if (payment.status === "pending_payment" && payment.stripeSessionId) {
        const session = await reconcileSession(payment.stripeSessionId);
        validateStripeReconciliation(session, payment);
        if (session.sessionStatus === "complete" && session.paymentStatus === "paid") {
            status = "paid";
            stripePaymentIntentId = session.stripePaymentIntentId ?? null;
        } else if (session.sessionStatus === "expired" && session.paymentStatus === "unpaid") {
            status = "expired";
        } else {
            throw new Error("Stripe Checkout has not reached a final supported outcome.");
        }
    } else {
        throw new Error("Payment attempt has an inconsistent Checkout state.");
    }

    const result = await apply({
        paymentId: payment.id,
        checkoutAttemptId: payment.checkoutAttemptId,
        expectedStatus: payment.status,
        stripeSessionId: payment.stripeSessionId ?? null,
        status,
        stripePaymentIntentId
    });
    if (typeof result?.applied !== "boolean") throw new Error("Invalid reconciliation persistence result.");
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
        try { await reconcile(payment); }
        catch (error) { logger.error(`Could not reconcile payment ${payment.id}:`, error); }
    }
    for (const entry of pendingBookings) {
        try { await synchronize(entry); }
        catch (error) { logger.error(`Could not synchronize booking ${entry.bookingId}:`, error); }
    }
    await finalize();
    return { paymentsExamined: duePayments.length, bookingUpdatesExamined: pendingBookings.length };
}

export function startPaymentReconciliationWorker({
    intervalMs = 30000,
    run = runPaymentReconciliationCycle,
    logger = console
} = {}) {
    let running = false;
    let stopped = false;
    let activeRun = Promise.resolve();
    function tick() {
        if (running || stopped) return;
        running = true;
        activeRun = Promise.resolve().then(() => run())
            .catch(error => logger.error("Payment reconciliation cycle failed:", error))
            .finally(() => { running = false; });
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
