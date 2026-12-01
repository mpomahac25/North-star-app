import {
    findPaymentByStripeSessionId, findPaymentByStripeSessionIdForUpdate,
    findStripeWebhookEventByIdForUpdate, findPaymentByIdForUpdate
} from "../dao/payment/paymentReadDao.js";
import {
    withPaymentTransaction, insertStripeWebhookEvent,
    updatePaymentStatus, markStripeWebhookProcessed,
    queueBookingPaymentSync
} from "../dao/payment/paymentWriteDao.js";
import { planVerifiedPaymentEvent } from "./paymentClient.js";

export class PaymentStatusError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export async function getCheckoutSessionStatus(
    sessionId,
    {
        findPayment = findPaymentByStripeSessionId
    } = {}
) {
    if (
        typeof sessionId !== "string" ||
        !/^cs_[A-Za-z0-9_]+$/.test(sessionId) ||
        sessionId.length > 255
    ) {
        throw new PaymentStatusError(
            400,
            "INVALID_SESSION_ID",
            "A valid Stripe Checkout Session ID is required."
        );
    }

    const payment = await findPayment(sessionId);

    if (!payment) {
        throw new PaymentStatusError(
            404,
            "PAYMENT_NOT_FOUND",
            "The payment was not found."
        );
    }

    return {
        bookingId: payment.bookingId,
        paymentId: payment.id,
        stripeSessionId: payment.stripeSessionId,
        status: payment.status,
        paymentExpiresAt: new Date(
            payment.expiresAt
        ).toISOString(),
        paidAt:
            payment.status === "paid" && payment.completedAt
                ? new Date(payment.completedAt).toISOString()
                : null
    };
}

export class PaymentWebhookError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export async function stageVerifiedStripeEvent(event, {
    transaction = withPaymentTransaction,
    findPayment = findPaymentByStripeSessionIdForUpdate,
    findEvent = findStripeWebhookEventByIdForUpdate,
    insertEvent = insertStripeWebhookEvent,
    changePaymentStatus = updatePaymentStatus,
    markProcessed = markStripeWebhookProcessed,
    queueBookingSync = queueBookingPaymentSync,
    plan = planVerifiedPaymentEvent
} = {}) {
    return transaction(async (client) => {
        const payment = await findPayment(
            event.stripeSessionId,
            client
        );

        if (!payment) {
            throw new PaymentWebhookError(
                503,
                "PAYMENT_NOT_READY",
                "The payment record is not ready for processing."
            );
        }

        if (
            payment.id !== event.paymentId ||
            payment.bookingId !== Number(event.bookingId) ||
            payment.checkoutAttemptId !== event.checkoutAttemptId ||
            payment.amountCents !== event.amountCents ||
            payment.currency !== event.currency
        ) {
            throw new PaymentWebhookError(
                422,
                "PAYMENT_DETAILS_MISMATCH",
                "The Stripe event does not match the stored payment."
            );
        }

        await insertEvent({
            eventId: event.eventId,
            eventType: event.eventType,
            paymentId: payment.id
        }, client);

        const storedEvent = await findEvent(
            event.eventId,
            client
        );

        if (
            !storedEvent ||
            storedEvent.eventType !== event.eventType ||
            storedEvent.paymentId !== payment.id
        ) {
            throw new PaymentWebhookError(
                422,
                "WEBHOOK_EVENT_CONFLICT",
                "The webhook conflicts with an existing event."
            );
        }

        if (storedEvent.processingStatus === "processed") {
            return {
                alreadyProcessed: true,
                needsBookingUpdate: false
            };
        }

        // Business interpretation is delegated to the payment service.
        // The stored record is locked until the instruction is persisted.
        const instruction = await plan({ event, payment });
        const outcome = instruction.outcome;
        const needsBookingUpdate = instruction.needsBookingUpdate;

        if (instruction.shouldUpdate) {
            const updated = await changePaymentStatus({
                paymentId: payment.id,
                expectedStatus: payment.status,
                status: outcome,
                ...(outcome === "paid" && {
                    stripePaymentIntentId: instruction.stripePaymentIntentId
                })
            }, client);
            if (!updated) {
                throw new PaymentWebhookError(
                    409,
                    "PAYMENT_STATE_CHANGED",
                    "The payment state changed during processing."
                );
            }
        }

        if (!needsBookingUpdate) {
            await markProcessed(event.eventId, client);

            return {
                alreadyProcessed: false,
                needsBookingUpdate: false
            };
        }

        await queueBookingSync(
            payment.id,
            outcome,
            client
        );

        return {
            alreadyProcessed: false,
            needsBookingUpdate: true,
            paymentId: payment.id,
            bookingId: payment.bookingId,
            checkoutAttemptId: payment.checkoutAttemptId,
            bookingStatus: outcome
        };
    });
}



const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Atomic compare-and-set: no stale Stripe reconciliation may overwrite a new
// payment state or session. The service supplies the verified outcome.
export async function applyPaymentReconciliation(decision, {
    transaction = withPaymentTransaction,
    findPayment = findPaymentByIdForUpdate,
    changeStatus = updatePaymentStatus,
    queueSync = queueBookingPaymentSync,
    now = Date.now
} = {}) {
    if (!decision || typeof decision.paymentId !== "string" || !UUID.test(decision.paymentId) ||
        typeof decision.checkoutAttemptId !== "string" || !UUID.test(decision.checkoutAttemptId) ||
        !["creating", "pending_payment"].includes(decision.expectedStatus) ||
        !["expired", "paid"].includes(decision.status) ||
        (decision.expectedStatus === "creating" && (decision.status !== "expired" || decision.stripeSessionId != null)) ||
        (decision.expectedStatus === "pending_payment" &&
            (typeof decision.stripeSessionId !== "string" || !decision.stripeSessionId.startsWith("cs_"))) ||
        (decision.stripePaymentIntentId != null &&
            (decision.status !== "paid" || typeof decision.stripePaymentIntentId !== "string" ||
             !decision.stripePaymentIntentId.startsWith("pi_")))) {
        throw new RangeError("Invalid payment reconciliation instruction.");
    }

    return transaction(async client => {
        const current = await findPayment(decision.paymentId, client);
        if (!current || current.status !== decision.expectedStatus ||
            current.checkoutAttemptId !== decision.checkoutAttemptId ||
            current.stripeSessionId !== (decision.stripeSessionId ?? null) ||
            new Date(current.expiresAt).getTime() > now()) {
            return false;
        }
        const updated = await changeStatus({
            paymentId: current.id,
            expectedStatus: current.status,
            status: decision.status,
            stripePaymentIntentId: decision.stripePaymentIntentId ?? null
        }, client);
        if (!updated) return false;
        await queueSync(current.id, decision.status, client);
        return true;
    });
}
