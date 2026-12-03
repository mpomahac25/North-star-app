import { randomUUID } from "node:crypto";
import {
    findPaymentById,
    listPaymentsByBookingIds,
    findPendingBookingPaymentSync
} from "../dao/payment/paymentReadDao.js";
import {
    createPaymentGroup,
    storeCheckoutSession,
    withPaymentTransaction,
    markBookingPaymentSynced,
    markBookingPaymentSyncFailed,
    finalizeSyncedWebhookEvents
} from "../dao/payment/paymentWriteDao.js";
import {
    BookingPersistenceError,
    preparePersistedBookingCheckout,
    synchronizeBookingPayment
} from "./bookingPersistenceService.js";
import { BookingRulesClientError } from "./bookingRulesClient.js";
import {
    PaymentWorkflowClientError,
    planPaymentAttemptRequest,
    executePaymentCheckoutRequest,
    planVerifiedPaymentEvent
} from "./paymentClient.js";
import {
    PaymentStatusError,
    getCheckoutSessionStatus,
    PaymentWebhookError,
    stageVerifiedStripeEvent
} from "./paymentPersistenceService.js";

export { PaymentStatusError, getCheckoutSessionStatus, PaymentWebhookError };

export class PaymentPreparationError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

// The only public request normalization boundary. All internal calls use arrays.
export function normalizeCheckoutRequest(input, guestToken = null) {
    const invalid = () => {
        throw new PaymentPreparationError(
            400,
            "INVALID_BOOKING_ID",
            "Provide one to twenty distinct valid booking IDs."
        );
    };

    if (!input || typeof input !== "object" || Array.isArray(input)) {
        invalid();
    }

    const hasArray = Object.hasOwn(input, "bookings");

    if (hasArray && (Object.hasOwn(input, "bookingId") || guestToken !== null)) {
        invalid();
    }

    const entries = hasArray ? input.bookings : [{ bookingId: input.bookingId, bookingAccessToken: guestToken }];

    if (!Array.isArray(entries) || !entries.length || entries.length > 20) {
        invalid();
    }

    const ids = new Set();
    const normalized = entries.map(entry => {
        if (
            !Number.isSafeInteger(entry?.bookingId) ||
            entry.bookingId < 1 ||
            entry.bookingId > 2147483647 ||
            ids.has(entry.bookingId)
        ) {
            invalid();
        }

        ids.add(entry.bookingId);
        const token = entry.bookingAccessToken ?? null;

        if (
            token !== null &&
            (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token))
        ) {
            throw new PaymentPreparationError(
                403,
                "BOOKING_ACCESS_DENIED",
                "A valid booking access token is required."
            );
        }

        return { bookingId: entry.bookingId, guestToken: token };
    });

    return normalized.sort((a, b) => a.bookingId - b.bookingId);
}

function mapPreparationError(error) {
    if (
        error instanceof BookingPersistenceError ||
        error instanceof BookingRulesClientError ||
        error instanceof PaymentWorkflowClientError
    ) {
        return new PaymentPreparationError(error.status, error.code, error.message);
    }

    if (error.code === "23505" || error.code === "BOOKING_NOT_PAYABLE") {
        return new PaymentPreparationError(
            409,
            "PAYMENT_CONFLICT",
            "A conflicting payment attempt already exists."
        );
    }

    return error;
}

export async function preparePaymentAttempt(bookings, {
    customer = null,
    transaction = withPaymentTransaction,
    prepare = preparePersistedBookingCheckout,
    listAttempts = listPaymentsByBookingIds,
    createGroup = createPaymentGroup,
    readPayment = findPaymentById,
    plan = planPaymentAttemptRequest,
    createId = randomUUID,
    request = fetch,
    bookingUrl = process.env.BOOKING_URL || "http://localhost:3002",
    paymentUrl = process.env.PAYMENT_URL || "http://localhost:3004"
} = {}) {
    try {
        return await transaction(async client => {
            const details = await prepare(bookings, {
                customer,
                transaction: operation => operation(client),
                request,
                bookingUrl
            });

            details.proposedPaymentGroupId = createId();
            const attempts = await listAttempts(details.bookings.map(booking => booking.bookingId), client);
            const decision = await plan(details, attempts, { request, paymentUrl });
            let id;

            if (decision.action === "create") {
                id = await createGroup({
                    id: details.proposedPaymentGroupId,
                    bookings: details.bookings,
                    amountCents: details.amountCents,
                    currency: details.currency,
                    expiresAt: details.paymentExpiresAt,
                    stripeRequest: decision.stripeRequest
                }, client);

                if (id !== details.proposedPaymentGroupId) {
                    throw new Error("Payment group was not persisted.");
                }
            } else if (
                decision.action === "reuse" &&
                attempts.some(attempt => attempt.id === decision.paymentGroupId)
            ) {
                id = decision.paymentGroupId;
            } else {
                throw new PaymentPreparationError(
                    502,
                    "INVALID_PAYMENT_SERVICE_RESPONSE",
                    "Invalid payment preparation instruction."
                );
            }

            const payment = await readPayment(id, client);

            if (!payment || payment.id !== id) {
                throw new Error("Payment group was not found after preparation.");
            }

            return { details, payment };
        });
    } catch (error) {
        throw mapPreparationError(error);
    }
}

export async function createCheckoutSessionForBookings(bookings, options = {}) {
    const { details, payment } = await preparePaymentAttempt(bookings, options);
    const execute = options.execute ?? executePaymentCheckoutRequest;
    const storeSession = options.storeSession ?? storeCheckoutSession;
    const readPayment = options.readPayment ?? findPaymentById;
    let result;

    try {
        result = await execute(details, payment, {
            request: options.request ?? fetch,
            paymentUrl: options.paymentUrl ?? process.env.PAYMENT_URL ?? "http://localhost:3004"
        });
    } catch (error) {
        throw mapPreparationError(error);
    }

    let reused = result.reused;

    if (
        !reused &&
        !await storeSession(payment.id, result.stripeSessionId, result.checkoutUrl)
    ) {
        const concurrent = await readPayment(payment.id);

        if (
            concurrent?.status !== "pending_payment" ||
            concurrent.stripeSessionId !== result.stripeSessionId ||
            concurrent.stripeCheckoutUrl !== result.checkoutUrl
        ) {
            throw new PaymentPreparationError(
                409,
                "PAYMENT_STATE_CHANGED",
                "The payment is no longer available for Checkout."
            );
        }

        reused = true;
    }
    // Never return a URL after its local payment window has expired.
    if (Date.parse(details.paymentExpiresAt) <= (options.now ?? Date.now)()) {
        throw new PaymentPreparationError(409, "PAYMENT_WINDOW_EXPIRED", "The payment window has expired.");
    }

    return {
        paymentGroupId: payment.id,
        bookings: details.bookings.map(({ bookingId, amountCents }) => ({ bookingId, amountCents })),
        amountCents: details.amountCents,
        currency: details.currency,
        stripeSessionId: result.stripeSessionId,
        checkoutUrl: result.checkoutUrl,
        status: "pending_payment",
        paymentExpiresAt: details.paymentExpiresAt,
        reused
    };
}

// Webhook verification remains in the payment microservice. Both webhooks and
// reconciliation queue the same durable per-booking outbox entries.
export async function handleStripeWebhook(rawBody, signature, {
    request = fetch,
    paymentUrl = process.env.PAYMENT_URL || "http://localhost:3004",
    stage = event => stageVerifiedStripeEvent(event, {
        plan: payload => planVerifiedPaymentEvent(payload, { request, paymentUrl })
    }),
    synchronize = synchronizePendingBookingPayment,
    finalize = finalizeSyncedWebhookEvents,
    ...syncOptions
} = {}) {
    if (
        !Buffer.isBuffer(rawBody) ||
        !rawBody.length ||
        typeof signature !== "string" ||
        !signature
    ) {
        throw new PaymentWebhookError(400, "INVALID_WEBHOOK_REQUEST", "A signed webhook payload is required.");
    }

    let response;

    try {
        response = await request(new URL("/internal/stripe/webhooks/verify", paymentUrl), {
            method: "POST",
            headers: { "Content-Type": "application/json", "Stripe-Signature": signature },
            body: rawBody,
            signal: AbortSignal.timeout(5000)
        });
    } catch {
        throw new PaymentWebhookError(
            503,
            "PAYMENT_SERVICE_UNAVAILABLE",
            "Webhook verification is temporarily unavailable."
        );
    }

    if (!response.ok) {
        if (response.status === 400) {
            throw new PaymentWebhookError(400, "INVALID_STRIPE_WEBHOOK", "Stripe webhook verification failed.");
        }

        throw new PaymentWebhookError(
            503,
            "WEBHOOK_VERIFICATION_UNAVAILABLE",
            "Webhook verification could not be completed."
        );
    }

    let event;

    try {
        event = await response.json();
    } catch {
        throw new PaymentWebhookError(
            503,
            "INVALID_VERIFICATION_RESPONSE",
            "The payment service returned an invalid response."
        );
    }

    if (event?.ignored === true) {
        return { received: true, ignored: true };
    }

    const staged = await stage(event);

    if (staged.alreadyProcessed) {
        return { received: true, duplicate: true };
    }
    // Attempt immediate fulfillment; failed entries remain in the outbox for
    // the existing worker. Never mark the webhook processed after partial sync.
    const results = await Promise.allSettled(
        (staged.bookingUpdates ?? []).map(entry => synchronize(
            entry,
            syncOptions
        ))
    );

    if (results.some(result => result.status === "rejected")) {
        throw new PaymentWebhookError(
            503,
            "BOOKING_SYNCHRONIZATION_FAILED",
            "Payment was recorded, but booking synchronization is incomplete."
        );
    }

    if (staged.bookingUpdates?.length) {
        await finalize();
    }

    return { received: true, duplicate: false };
}

export async function synchronizePendingBookingPayment(entry, {
    findPending = findPendingBookingPaymentSync,
    synchronize = synchronizeBookingPayment,
    markSynced = markBookingPaymentSynced,
    markFailed = markBookingPaymentSyncFailed
} = {}) {
    const current = await findPending(entry?.paymentId);

    if (
        !current ||
        current.bookingId !== entry.bookingId ||
        current.checkoutAttemptId !== entry.checkoutAttemptId ||
        current.status !== entry.status
    ) {
        return false;
    }

    try {
        await synchronize(current);

        if (!await markSynced(current.paymentId, current.status)) {
            throw new Error("Booking synchronization state changed.");
        }

        return true;
    } catch (error) {
        await markFailed(current.paymentId, current.status, error.message);
        throw error;
    }
}
