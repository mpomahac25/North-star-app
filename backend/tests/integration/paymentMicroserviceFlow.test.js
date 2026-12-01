import { jest, afterAll, beforeAll, beforeEach, describe, expect, test } from "@jest/globals";
import express from "express";
import request from "supertest";
import bookingApp from "../../../services/booking/app.js";
import { createPaymentWorkflowRouter } from "../../../services/payment/routes/paymentWorkflowRoutes.js";
import { createPaymentWebhookWorkflowRouter } from "../../../services/payment/routes/paymentWebhookWorkflowRoutes.js";
import { createStripeWebhookRouter } from "../../../services/payment/routes/stripeWebhookRoutes.js";
import {
    planPaymentAttempt, executePaymentCheckout
} from "../../../services/payment/services/paymentCheckoutWorkflow.js";

// No real Stripe keys or PostgreSQL required for this transport integration.
// This also exercises the *actual* backend payment coordinator, not just its client.
const readDao = {
    listPaymentsByBookingId: jest.fn(),
    findPaymentById: jest.fn(),
    listPendingBookingPaymentSync: jest.fn(),
    findPaymentByStripeSessionId: jest.fn(),
    findPaymentByStripeSessionIdForUpdate: jest.fn(),
    findStripeWebhookEventByIdForUpdate: jest.fn(),
    findPaymentByIdForUpdate: jest.fn()
};
const writeDao = {
    createPaymentAttempt: jest.fn(),
    storeCheckoutSession: jest.fn(),
    withPaymentTransaction: jest.fn(),
    insertStripeWebhookEvent: jest.fn(),
    updatePaymentStatus: jest.fn(),
    markStripeWebhookProcessed: jest.fn(),
    queueBookingPaymentSync: jest.fn(),
    markStripeWebhookFailed: jest.fn(),
    markBookingPaymentSynced: jest.fn(),
    markBookingPaymentSyncFailed: jest.fn()
};
jest.unstable_mockModule("../../dao/payment/paymentReadDao.js", () => readDao);
jest.unstable_mockModule("../../dao/payment/paymentWriteDao.js", () => writeDao);

const { createCheckoutSessionForBooking, handleStripeWebhook } = await import("../../services/paymentService.js");
const { stageVerifiedStripeEvent } = await import("../../services/paymentPersistenceService.js");
const { planVerifiedPaymentEvent } = await import("../../services/paymentClient.js");
const { synchronizeBookingPayment } = await import("../../services/bookingPersistenceService.js");
const { createPaymentRouter } = await import("../../routes/paymentRoutes.js");

const PAYMENT_ID = "8f3b3e0b-8a1d-4b82-9fd6-2ef79a809a50";
const ATTEMPT_ID = "b37ed126-fd9a-430c-b9e1-0c82fc3a976e";
const STRIPE_URL = "https://checkout.stripe.com/test-integration";
let bookingServer;
let paymentServer;
let bookingUrl;
let paymentUrl;
let fakeStripe;
let verifiedEvent;

describe("Backend/booking/payment live HTTP Checkout integration", () => {
    beforeAll(async () => {
        bookingServer = await new Promise(resolve => {
            const server = bookingApp.listen(0, "127.0.0.1", () => resolve(server));
        });
        bookingUrl = `http://127.0.0.1:${bookingServer.address().port}`;

        const app = express();
        // Webhook verifier receives raw request bytes, as in production.
        app.use(createStripeWebhookRouter({ service: {
            verifyEvent: (rawBody, signature) => {
                if (!Buffer.isBuffer(rawBody) || signature !== "test-signature") {
                    throw new Error("Invalid test webhook request");
                }
                return verifiedEvent;
            }
        } }));
        app.use(express.json());
        app.use(createPaymentWebhookWorkflowRouter());
        app.use(createPaymentWorkflowRouter({
            plan: planPaymentAttempt,
            execute: payload => executePaymentCheckout(payload, {
                createSession: async details => {
                    fakeStripe(details);
                    return {
                        bookingId: details.bookingId,
                        paymentId: details.paymentId,
                        checkoutAttemptId: details.checkoutAttemptId,
                        stripeSessionId: "cs_test_integration",
                        checkoutUrl: STRIPE_URL
                    };
                }
            })
        }));
        paymentServer = await new Promise(resolve => {
            const server = app.listen(0, "127.0.0.1", () => resolve(server));
        });
        paymentUrl = `http://127.0.0.1:${paymentServer.address().port}`;
    });

    afterAll(async () => {
        for (const server of [paymentServer, bookingServer]) {
            if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        }
    });

    beforeEach(() => {
        fakeStripe = jest.fn();
        let savedPayment;
        readDao.listPaymentsByBookingId.mockReset().mockImplementation(async () => savedPayment ? [savedPayment] : []);
        readDao.findPaymentById.mockReset().mockImplementation(async id => savedPayment?.id === id ? savedPayment : null);
        writeDao.createPaymentAttempt.mockReset().mockImplementation(async details => {
            savedPayment = {
                id: PAYMENT_ID, bookingId: details.bookingId,
                checkoutAttemptId: details.checkoutAttemptId,
                amountCents: details.amountCents,
                currency: details.currency,
                expiresAt: new Date(details.expiresAt), status: "creating"
            };
            return PAYMENT_ID;
        });
        writeDao.storeCheckoutSession.mockReset().mockImplementation(async (id, stripeSessionId, stripeCheckoutUrl) => {
            if (savedPayment?.id !== id) return false;
            Object.assign(savedPayment, { stripeSessionId, stripeCheckoutUrl, status: "pending_payment" });
            return true;
        });
    });

    test("persists a verified payment plan and synchronizes the booking using real service HTTP routes", async () => {
        verifiedEvent = {
            eventId: "evt_live_integration", eventType: "checkout.session.completed",
            ignored: false, stripeSessionId: "cs_test_integration", paymentStatus: "paid",
            stripePaymentIntentId: "pi_test_integration", amountCents: 1250,
            currency: "eur", bookingId: "123", paymentId: PAYMENT_ID, checkoutAttemptId: ATTEMPT_ID
        };
        let savedPayment = {
            id: PAYMENT_ID, bookingId: 123, checkoutAttemptId: ATTEMPT_ID,
            stripeSessionId: verifiedEvent.stripeSessionId,
            amountCents: 1250, currency: "eur", status: "pending_payment"
        };
        let booking = { id: 123, checkoutAttemptId: ATTEMPT_ID, status: "pending_payment" };
        const stageDependencies = {
            transaction: operation => operation({}),
            findPayment: async () => savedPayment,
            findEvent: async () => ({
                eventId: verifiedEvent.eventId, eventType: verifiedEvent.eventType,
                paymentId: PAYMENT_ID, processingStatus: "received"
            }),
            insertEvent: jest.fn(async () => true),
            changePaymentStatus: jest.fn(async ({ status }) => {
                savedPayment = { ...savedPayment, status };
                return true;
            }),
            markProcessed: jest.fn(async () => true),
            queueBookingSync: jest.fn(async () => true),
            plan: (payload) => planVerifiedPaymentEvent(payload, { request: fetch, paymentUrl })
        };
        const bookingDependencies = {
            findBooking: async () => booking,
            lockBooking: async () => booking,
            transaction: operation => operation({}),
            update: jest.fn(async ({ status }) => {
                booking = { ...booking, status };
                return true;
            })
        };
        const markBookingSync = jest.fn(async () => true);
        const markProcessed = jest.fn(async () => true);
        const result = await handleStripeWebhook(
            Buffer.from(JSON.stringify({ id: verifiedEvent.eventId })),
            "test-signature",
            {
                request: fetch, paymentUrl, bookingUrl,
                stage: event => stageVerifiedStripeEvent(event, stageDependencies),
                synchronizeBooking: (payload, options) => synchronizeBookingPayment(payload, {
                    ...options, ...bookingDependencies
                }),
                markBookingSync, markProcessed,
                markFailed: jest.fn()
            }
        );
        expect(result).toEqual({ received: true, duplicate: false });
        expect(stageDependencies.changePaymentStatus).toHaveBeenCalledWith(
            expect.objectContaining({ paymentId: PAYMENT_ID, status: "paid" }),
            expect.anything()
        );
        expect(stageDependencies.queueBookingSync).toHaveBeenCalledWith(PAYMENT_ID, "paid", expect.anything());
        expect(bookingDependencies.update).toHaveBeenCalledWith(
            expect.objectContaining({ bookingId: 123, status: "paid" }),
            expect.anything()
        );
        expect(booking.status).toBe("paid");
        expect(markBookingSync).toHaveBeenCalledWith(PAYMENT_ID, "paid");
        expect(markProcessed).toHaveBeenCalledWith(verifiedEvent.eventId);
    });

    test("routes public Checkout through both microservices and persists one Stripe session", async () => {
        const details = {
            bookingId: 123, checkoutAttemptId: ATTEMPT_ID,
            email: "registered@example.com", amountCents: 1250, currency: "eur",
            paymentExpiresAt: new Date(Date.now() + 8 * 60 * 1000).toISOString()
        };
        const booking = {
            id: 123, userId: 12, status: "held",
            holdExpiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString()
        };
        const backendApp = express();
        backendApp.use(express.json());
        backendApp.use(createPaymentRouter({
            resolveCustomer: async () => ({ id: 12, email: details.email }),
            checkout: (id, options) => createCheckoutSessionForBooking(id, {
                ...options,
                request: fetch, bookingUrl, paymentUrl,
                findBooking: async () => booking,
                prepare: async () => details
            })
        }));

        const first = await request(backendApp)
            .post("/api/payments/checkout-sessions")
            .send({ bookingId: 123 }).expect(201);
        expect(first.body).toMatchObject({
            bookingId: 123, paymentId: PAYMENT_ID,
            stripeSessionId: "cs_test_integration", checkoutUrl: STRIPE_URL,
            status: "pending_payment"
        });
        expect(fakeStripe).toHaveBeenCalledTimes(1);
        expect(writeDao.createPaymentAttempt).toHaveBeenCalledTimes(1);
        expect(writeDao.storeCheckoutSession).toHaveBeenCalledTimes(1);

        const second = await request(backendApp)
            .post("/api/payments/checkout-sessions")
            .send({ bookingId: 123 }).expect(200);
        expect(second.body).toMatchObject({
            bookingId: 123, stripeSessionId: "cs_test_integration", status: "pending_payment"
        });
        expect(fakeStripe).toHaveBeenCalledTimes(1);
        expect(writeDao.createPaymentAttempt).toHaveBeenCalledTimes(1);
        expect(writeDao.storeCheckoutSession).toHaveBeenCalledTimes(1);
    });
});
