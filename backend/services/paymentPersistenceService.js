import {
    findPaymentByStripeSessionId,
    findStripeWebhookEventByIdForUpdate,
    findPaymentByIdForUpdate
} from "../dao/payment/paymentReadDao.js";
import {
    withPaymentTransaction,
    insertStripeWebhookEvent,
    updatePaymentStatus,
    markStripeWebhookProcessed,
    queueBookingPaymentSync
} from "../dao/payment/paymentWriteDao.js";
import { planVerifiedPaymentEvent, PaymentEventClientError } from "./paymentClient.js";

export class PaymentStatusError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export class PaymentWebhookError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export async function getCheckoutSessionStatus(sessionId, { findPayment = findPaymentByStripeSessionId } = {}) {
    if (
        typeof sessionId !== "string" ||
        !/^cs_test_[A-Za-z0-9_]+$/.test(sessionId) ||
        sessionId.length > 255
    ) {
        throw new PaymentStatusError(400, "INVALID_SESSION_ID", "A valid Stripe Checkout Session ID is required.");
    }

    const payment = await findPayment(sessionId);

    if (!payment) {
        throw new PaymentStatusError(404, "PAYMENT_NOT_FOUND", "The payment was not found.");
    }

    return {
        paymentGroupId: payment.id,
        bookings: payment.bookings.map(({ bookingId, amountCents }) => ({ bookingId, amountCents })),
        amountCents: payment.amountCents,
        currency: payment.currency,
        stripeSessionId: payment.stripeSessionId,
        status: payment.status,
        bookingConfirmed: payment.status === "paid" && payment.bookings.length > 0 &&
            payment.bookings.every(booking => booking.synchronized === true),
        paymentExpiresAt: new Date(payment.expiresAt).toISOString(),
        paidAt: payment.status === "paid" && payment.completedAt ? new Date(payment.completedAt).toISOString() : null
    };
}

// One atomic persistence implementation for verified webhook and worker results.
async function persistOutcome(payment, instruction, client, { changeStatus, queueSync }) {
    if (instruction.shouldUpdate) {
        const updated = await changeStatus({
            paymentGroupId: payment.id,
            expectedStatus: payment.status,
            status: instruction.outcome,
            stripeSessionId: instruction.stripeSessionId,
            stripePaymentIntentId: instruction.stripePaymentIntentId ?? null
        }, client);

        if (!updated) {
            throw new PaymentWebhookError(
                409,
                "PAYMENT_STATE_CHANGED",
                "The payment state changed during processing."
            );
        }
    }

    if (instruction.needsBookingUpdate) {
        if (!payment.bookings.length) {
            throw new Error("Payment group has no allocations.");
        }

        for (const booking of payment.bookings) {
            if (!await queueSync(booking.paymentId, instruction.outcome, client)) {
                throw new Error("Could not queue booking payment synchronization.");
            }
        }
    }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function stageVerifiedStripeEvent(event, {
    transaction = withPaymentTransaction,
    findPayment = findPaymentByIdForUpdate,
    findEvent = findStripeWebhookEventByIdForUpdate,
    insertEvent = insertStripeWebhookEvent,
    changeStatus = updatePaymentStatus,
    markProcessed = markStripeWebhookProcessed,
    queueSync = queueBookingPaymentSync,
    plan = planVerifiedPaymentEvent
} = {}) {
    if (!UUID.test(event?.paymentGroupId ?? "")) {
        throw new PaymentWebhookError(
            422,
            "INVALID_VERIFIED_EVENT",
            "The Stripe event has no valid payment group."
        );
    }

    return transaction(async client => {
        const payment = await findPayment(event.paymentGroupId, client);

        if (!payment) {
            throw new PaymentWebhookError(
                503,
                "PAYMENT_NOT_READY",
                "The payment record is not ready for processing."
            );
        }
        // Validate the signed Stripe evidence against locked state, once, in the
        // payment microservice. The backend enforces only persistence identity.
        let instruction;

        try {
            instruction = await plan({ event, payment });
        } catch (error) {
            if (error instanceof PaymentEventClientError) {
                throw new PaymentWebhookError(error.status, error.code, error.message);
            }

            throw error;
        }

        await insertEvent({
            eventId: event.eventId,
            eventType: event.eventType,
            paymentGroupId: payment.id
        }, client);
        const stored = await findEvent(event.eventId, client);

        if (
            !stored ||
            stored.eventType !== event.eventType ||
            stored.paymentGroupId !== payment.id
        ) {
            throw new PaymentWebhookError(
                422,
                "WEBHOOK_EVENT_CONFLICT",
                "The webhook conflicts with an existing event."
            );
        }

        if (stored.processingStatus === "processed") {
            return { alreadyProcessed: true };
        }

        await persistOutcome(payment, {
            ...instruction,
            stripeSessionId: event.stripeSessionId
        }, client, { changeStatus, queueSync });

        if (!instruction.needsBookingUpdate) {
            await markProcessed(event.eventId, client);
        }

        return {
            alreadyProcessed: false,
            bookingUpdates: instruction.needsBookingUpdate
                ? payment.bookings.map(({
                    paymentId,
                    bookingId,
                    checkoutAttemptId
                }) => ({
                    paymentId,
                    bookingId,
                    checkoutAttemptId,
                    status: instruction.outcome
                }))
                : []
        };
    });
}

export async function applyPaymentReconciliation(decision, {
    transaction = withPaymentTransaction,
    findPayment = findPaymentByIdForUpdate,
    changeStatus = updatePaymentStatus,
    queueSync = queueBookingPaymentSync,
    now = Date.now
} = {}) {
    if (
        !UUID.test(decision?.paymentGroupId ?? "") ||
        !["creating", "pending_payment"].includes(decision.expectedStatus) ||
        !["expired", "paid"].includes(decision.status) ||
        typeof decision.stripeSessionId !== "string" ||
        !decision.stripeSessionId.startsWith("cs_test_") ||
        (
            decision.expectedStatus === "creating" &&
            decision.expectedStripeSessionId !== null
        ) ||
        (
            decision.expectedStatus === "pending_payment" &&
            decision.expectedStripeSessionId !== decision.stripeSessionId
        ) ||
        (
            decision.status === "paid" &&
            (
                typeof decision.stripePaymentIntentId !== "string" ||
                !decision.stripePaymentIntentId.startsWith("pi_")
            )
        ) ||
        (decision.status === "expired" && decision.stripePaymentIntentId != null)
    ) {
        throw new RangeError("Invalid payment reconciliation instruction.");
    }

    return transaction(async client => {
        const current = await findPayment(decision.paymentGroupId, client);

        if (
            !current ||
            current.status !== decision.expectedStatus ||
            current.stripeSessionId !== decision.expectedStripeSessionId ||
            new Date(current.expiresAt).getTime() > now()
        ) {
            return false;
        }

        await persistOutcome(current, {
            shouldUpdate: true,
            needsBookingUpdate: true,
            outcome: decision.status,
            stripeSessionId: decision.stripeSessionId,
            stripePaymentIntentId: decision.stripePaymentIntentId
        }, client, { changeStatus, queueSync });

        return true;
    });
}
