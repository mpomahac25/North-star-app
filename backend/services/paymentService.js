import { listPendingBookingPaymentSync } from "../dao/payment/paymentReadDao.js";
import {
    markStripeWebhookProcessed, markStripeWebhookFailed,
    markBookingPaymentSynced, markBookingPaymentSyncFailed
} from "../dao/payment/paymentWriteDao.js";
import { synchronizeBookingPayment } from "./bookingPersistenceService.js";
import {
    PaymentStatusError, getCheckoutSessionStatus,
    PaymentWebhookError, stageVerifiedStripeEvent
} from "./paymentPersistenceService.js";

export { PaymentStatusError, getCheckoutSessionStatus, PaymentWebhookError };

import {
    findPaymentById,
    listPaymentsByBookingId
} from '../dao/payment/paymentReadDao.js';

import {
    createPaymentAttempt,
    storeCheckoutSession
} from '../dao/payment/paymentWriteDao.js';

import { findBookingById } from '../dao/booking/bookingReadDao.js';
import {
    BookingPersistenceError,
    preparePersistedBookingCheckout
} from './bookingPersistenceService.js';
import {
    BookingRulesClientError,
    validateBookingCheckout,
    validateBookingAccess
} from './bookingRulesClient.js';

import {
    PaymentWorkflowClientError,
    planPaymentAttemptRequest,
    executePaymentCheckoutRequest
} from './paymentClient.js';

export class PaymentPreparationError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function prepareBookingForPayment(bookingId, {
    findBooking = findBookingById,
    validateCheckout = validateBookingCheckout,
    validateAccess = validateBookingAccess,
    prepare = preparePersistedBookingCheckout,
    request = fetch,
    bookingUrl = process.env.BOOKING_URL || 'http://localhost:3002',
    customer = null,
    guestToken = null
} = {}) {
    if (!Number.isSafeInteger(bookingId) || bookingId < 1 || bookingId > 2147483647) {
        throw new PaymentPreparationError(400, 'INVALID_BOOKING_ID', 'A valid booking ID is required.');
    }

    const booking = await findBooking(bookingId);

    if (!booking) {
        throw new PaymentPreparationError(404, 'BOOKING_NOT_FOUND', 'The booking was not found.');
    }

    try {
        await validateAccess({ booking, customer, guestToken }, { request, bookingUrl });
    } catch (error) {
        if (error instanceof BookingRulesClientError) {
            throw new PaymentPreparationError(error.status, error.code, error.message);
        }
        throw error;
    }

    try {
        await validateCheckout({
            status: booking.status,
            holdExpiresAt: booking.holdExpiresAt,
            paymentExpiresAt: booking.paymentExpiresAt
        }, { request, bookingUrl });
    } catch (error) {
        if (error instanceof BookingRulesClientError) {
            throw new PaymentPreparationError(error.status, error.code, error.message);
        }
        throw error;
    }

    let data;

    try {
        data = await prepare(bookingId);
    } catch (error) {
        if (
            error instanceof BookingPersistenceError ||
            error instanceof BookingRulesClientError
        ) {
            throw new PaymentPreparationError(error.status, error.code, error.message);
        }
        throw error;
    }

    if (
        data?.bookingId !== bookingId ||
        typeof data.checkoutAttemptId !== 'string' || !UUID_PATTERN.test(data.checkoutAttemptId) ||
        typeof data.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email) ||
        !Number.isSafeInteger(data.amountCents) || data.amountCents < 1 ||
        data.currency !== 'eur' || typeof data.paymentExpiresAt !== 'string' ||
        !Number.isFinite(Date.parse(data.paymentExpiresAt)) ||
        !/(Z|[+-]\d{2}:\d{2})$/i.test(data.paymentExpiresAt)
    ) {
        throw new PaymentPreparationError(502, 'INVALID_BOOKING_RESPONSE', 'Booking preparation returned invalid payment details.');
    }

    return {
        bookingId: data.bookingId,
        checkoutAttemptId: data.checkoutAttemptId,
        email: data.email,
        amountCents: data.amountCents,
        currency: data.currency,
        paymentExpiresAt: data.paymentExpiresAt
    };
}

// Backend: authorize the customer, obtain a booking-approved payment window,
// collect payment records, and execute persistence instructions from the
// payment microservice. All payment decisions and Stripe work run there.
export async function preparePaymentAttempt(bookingId, options = {}) {
    const details = await prepareBookingForPayment(bookingId, options);
    const plan = options.plan ?? planPaymentAttemptRequest;
    const clientOptions = {
        request: options.request ?? fetch,
        paymentUrl: options.paymentUrl ?? process.env.PAYMENT_URL ?? 'http://localhost:3004'
    };

    async function getPlan() {
        const attempts = await listPaymentsByBookingId(details.bookingId);
        try {
            return await plan(details, attempts, clientOptions);
        } catch (error) {
            if (error instanceof PaymentWorkflowClientError) {
                throw new PaymentPreparationError(error.status, error.code, error.message);
            }
            throw error;
        }
    }

    let decision = await getPlan();
    if (decision.action === 'reuse') {
        return {
            ...details,
            paymentId: decision.paymentId,
            status: decision.status,
            reused: true
        };
    }
    if (decision.action !== 'create') {
        throw new PaymentPreparationError(502, 'INVALID_PAYMENT_SERVICE_RESPONSE', 'Invalid payment instruction.');
    }

    try {
        const paymentId = await createPaymentAttempt({
            bookingId: details.bookingId,
            checkoutAttemptId: details.checkoutAttemptId,
            amountCents: details.amountCents,
            currency: details.currency,
            expiresAt: details.paymentExpiresAt
        });
        if (paymentId === null) {
            throw new PaymentPreparationError(409, 'BOOKING_NOT_PAYABLE', 'The booking is no longer available for payment.');
        }
        return { ...details, paymentId, status: 'creating', reused: false };
    } catch (error) {
        if (error.code !== '23505') throw error;
        // Another request may have written the same checkout attempt. The
        // payment microservice decides whether the new state is reusable.
        decision = await getPlan();
        if (decision.action === 'reuse') {
            return {
                ...details,
                paymentId: decision.paymentId,
                status: decision.status,
                reused: true
            };
        }
        throw new PaymentPreparationError(409, 'PAYMENT_CONFLICT', 'A conflicting payment attempt already exists.');
    }
}

export async function createCheckoutSessionForBooking(bookingId, options = {}) {
    const attempt = await preparePaymentAttempt(bookingId, options);
    const readPayment = options.findPayment ?? findPaymentById;
    const storeSession = options.storeSession ?? storeCheckoutSession;
    const execute = options.execute ?? executePaymentCheckoutRequest;
    const clientOptions = {
        request: options.request ?? fetch,
        paymentUrl: options.paymentUrl ?? process.env.PAYMENT_URL ?? 'http://localhost:3004'
    };

    const payment = await readPayment(attempt.paymentId);
    if (!payment || payment.id !== attempt.paymentId) {
        throw new PaymentPreparationError(409, 'PAYMENT_STATE_CHANGED', 'The payment record is no longer available.');
    }
    const details = {
        bookingId: attempt.bookingId,
        checkoutAttemptId: attempt.checkoutAttemptId,
        email: attempt.email,
        amountCents: attempt.amountCents,
        currency: attempt.currency,
        paymentExpiresAt: attempt.paymentExpiresAt
    };

    let result;
    try {
        result = await execute(details, payment, clientOptions);
    } catch (error) {
        if (error instanceof PaymentWorkflowClientError) {
            throw new PaymentPreparationError(error.status, error.code, error.message);
        }
        throw error;
    }
    if (result.bookingId !== details.bookingId || result.paymentId !== payment.id ||
        result.checkoutAttemptId !== details.checkoutAttemptId || result.paymentExpiresAt !== details.paymentExpiresAt ||
        result.status !== 'pending_payment' || typeof result.reused !== 'boolean' ||
        typeof result.stripeSessionId !== 'string' || !result.stripeSessionId.startsWith('cs_') ||
        typeof result.checkoutUrl !== 'string' || !result.checkoutUrl.startsWith('https://')) {
        throw new PaymentPreparationError(502, 'INVALID_PAYMENT_SERVICE_RESPONSE', 'The payment service returned unexpected Checkout information.');
    }

    const publicResult = ({ valid, checkoutAttemptId, ...session }) => session;
    if (result.reused) return publicResult(result);

    const stored = await storeSession(payment.id, result.stripeSessionId, result.checkoutUrl);
    if (stored) return publicResult(result);

    // Another request may have saved the same Stripe Session. The database
    // state, not a second payment decision, determines if that write was safe.
    const concurrent = await readPayment(payment.id);
    if (concurrent?.status === 'pending_payment' &&
        concurrent.checkoutAttemptId === attempt.checkoutAttemptId &&
        concurrent.stripeSessionId === result.stripeSessionId &&
        concurrent.stripeCheckoutUrl === result.checkoutUrl) {
        return { ...publicResult(result), reused: true };
    }
    throw new PaymentPreparationError(409, 'PAYMENT_STATE_CHANGED', 'A different Checkout Session is already associated with this payment.');
}


export async function handleStripeWebhook(
    rawBody,
    signature,
    {
        request = fetch,
        paymentUrl = process.env.PAYMENT_URL || "http://localhost:3004",
        bookingUrl = process.env.BOOKING_URL || "http://localhost:3002",
        stage = stageVerifiedStripeEvent,
        markProcessed = markStripeWebhookProcessed,
        markFailed = markStripeWebhookFailed,
        markBookingSync = markBookingPaymentSynced,
        synchronizeBooking = synchronizeBookingPayment,
    } = {}
) {
    if (
        !Buffer.isBuffer(rawBody) ||
        rawBody.length === 0 ||
        typeof signature !== "string" ||
        !signature
    ) {
        throw new PaymentWebhookError(
            400,
            "INVALID_WEBHOOK_REQUEST",
            "A signed webhook payload is required."
        );
    }

    let verificationResponse;

    try {
        verificationResponse = await request(
            new URL("/internal/stripe/webhooks/verify", paymentUrl),
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Stripe-Signature": signature
                },
                body: rawBody,
                signal: AbortSignal.timeout(5000)
            }
        );
    } catch {
        throw new PaymentWebhookError(
            503,
            "PAYMENT_SERVICE_UNAVAILABLE",
            "Webhook verification is temporarily unavailable."
        );
    }

    if (!verificationResponse.ok) {
        if (verificationResponse.status === 400) {
            throw new PaymentWebhookError(
                400,
                "INVALID_STRIPE_WEBHOOK",
                "Stripe webhook verification failed."
            );
        }

        throw new PaymentWebhookError(
            503,
            "WEBHOOK_VERIFICATION_UNAVAILABLE",
            "Webhook verification could not be completed."
        );
    }

    let event;

    try {
        event = await verificationResponse.json();
    } catch {
        throw new PaymentWebhookError(
            503,
            "INVALID_VERIFICATION_RESPONSE",
            "The payment service returned an invalid response."
        );
    }

    if (event?.ignored === true) {
        return {
            received: true,
            ignored: true
        };
    }

    const staged = await stage(event);

    if (staged.alreadyProcessed || !staged.needsBookingUpdate) {
        return {
            received: true,
            duplicate: staged.alreadyProcessed
        };
    }

    try {
        await synchronizeBooking(
            {
                bookingId: staged.bookingId,
                checkoutAttemptId: staged.checkoutAttemptId,
                status: staged.bookingStatus
            },
            {
                request,
                bookingUrl
            }
        );

        const synchronized = await markBookingSync(
            staged.paymentId,
            staged.bookingStatus
        );

        if (!synchronized) {
            throw new Error(
                "Booking synchronization state changed during processing."
            );
        }

        await markProcessed(event.eventId);
    } catch (error) {
        try {
            await markFailed(event.eventId, error.message);
        } catch (markError) {
            console.error(
                "Could not record webhook processing failure:",
                markError
            );
        }

        throw new PaymentWebhookError(
            503,
            "BOOKING_SYNCHRONIZATION_FAILED",
            "Payment was recorded, but booking synchronization is incomplete."
        );
    }

    return {
        received: true,
        duplicate: false
    };
}

// Coordination between the payment outbox and the booking service stays in the backend.
export async function synchronizePendingBookingPayment(entry, {
    listPending = listPendingBookingPaymentSync,
    synchronize = synchronizeBookingPayment,
    markSynced = markBookingPaymentSynced,
    markFailed = markBookingPaymentSyncFailed
} = {}) {
    const pending = await listPending(100);
    const current = pending.find(item =>
        item.paymentId === entry?.paymentId &&
        item.bookingId === entry.bookingId &&
        item.checkoutAttemptId === entry.checkoutAttemptId &&
        item.status === entry.status);
    if (!current) return false;
    try {
        await synchronize(current);
        const marked = await markSynced(current.paymentId, current.status);
        if (!marked) throw new Error("Booking synchronization state changed.");
        return true;
    } catch (error) {
        await markFailed(current.paymentId, current.status, error.message);
        throw error;
    }
}
