import express from "express";
import request from "supertest";
import { jest } from "@jest/globals";
import { randomUUID } from "node:crypto";
import bookingApp from "../../../services/booking/app.js";
import { createPaymentWorkflowRouter } from "../../../services/payment/routes/paymentWorkflowRoutes.js";
import { createPaymentWebhookWorkflowRouter } from "../../../services/payment/routes/paymentWebhookWorkflowRoutes.js";
import { createStripeWebhookRouter } from "../../../services/payment/routes/stripeWebhookRoutes.js";
import {
    planPaymentAttempt,
    executePaymentCheckout
} from "../../../services/payment/services/paymentCheckoutWorkflow.js";
import { buildStripeCheckoutRequest } from "../../../services/payment/services/stripeCheckoutService.js";
import { createPaymentRouter } from "../../routes/paymentRoutes.js";
import {
    createCheckoutSessionForBookings,
    handleStripeWebhook,
    synchronizePendingBookingPayment
} from "../../services/paymentService.js";
import {
    preparePersistedBookingCheckout,
    synchronizeBookingPayment
} from "../../services/bookingPersistenceService.js";
import { stageVerifiedStripeEvent } from "../../services/paymentPersistenceService.js";
import { planVerifiedPaymentEvent } from "../../services/paymentClient.js";

const SESSION = "cs_test_integration";
const CHECKOUT_URL = "https://checkout.stripe.com/example";
const URLS = {
    successUrl: "http://localhost:3000/payment/success?session_id={CHECKOUT_SESSION_ID}",
    cancelUrl: "http://localhost:3000/payment/cancel"
};
const customer = { id: 12, email: "customer@example.test" };
const transaction = operation => operation({});
let bookingServer,
    paymentServer,
    bookingUrl,
    paymentUrl;
let bookings,
    groups,
    events,
    pending,
    createSession,
    verifiedEvent;

async function listen(app) {
    const server = await new Promise(resolve => {
        const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
    });

    return [server, `http://127.0.0.1:${server.address().port}`];
}

beforeAll(async () => {
    [bookingServer, bookingUrl] = await listen(bookingApp);
    const app = express();
    app.use(createStripeWebhookRouter({ service: { verifyEvent: () => verifiedEvent } }));
    app.use(express.json());
    app.use(createPaymentWorkflowRouter({
        plan: payload => planPaymentAttempt(payload, {
            buildRequest: details => buildStripeCheckoutRequest(details, URLS)
        }),
        execute: payload => executePaymentCheckout(payload, { createSession: group => createSession(group) })
    }));
    app.use(createPaymentWebhookWorkflowRouter());
    [paymentServer, paymentUrl] = await listen(app);
});

afterAll(async () => {
    for (const server of [paymentServer, bookingServer]) {
        if (server) {
            await new Promise(resolve => server.close(resolve));
        }
    }
});

beforeEach(() => {
    bookings = new Map([123, 124, 125].map((id, index) => [
        id,
        {
            id,
            screeningId: id + 100,
            userId: customer.id,
            email: customer.email,
            amountCents: index === 1 ? 650 : 1250,
            currency: "eur",
            status: "held",
            holdExpiresAt: new Date(Date.now() + 900000),
            bookingMode: "checkout",
            checkoutAttemptId: null
        }
    ]));
    groups = new Map();
    events = new Map();
    pending = new Map();
    createSession = jest.fn(async group => ({
        paymentGroupId: group.id,
        stripeSessionId: SESSION,
        checkoutUrl: CHECKOUT_URL
    }));
});

function backendApp() {
    const app = express();
    app.use(express.json());
    app.use(createPaymentRouter({
        resolveCustomer: async () => customer,
        checkout: (requests, options) => createCheckoutSessionForBookings(requests, {
            ...options,
            bookingUrl,
            paymentUrl,
            transaction,
            prepare: (items, opts) => preparePersistedBookingCheckout(items, {
                ...opts,
                now: () => Math.floor(Date.now() / 1000) * 1000 + 123,
                findBooking: async id => bookings.get(id),
                lockBooking: async id => bookings.get(id),
                lockScreening: async id => ({ id, startTime: new Date(Date.now() + 86400000) }),
                startCheckout: async ({
                    bookingId,
                    checkoutAttemptId,
                    paymentExpiresAt
                }) => {
                    Object.assign(bookings.get(bookingId), {
                        status: "pending_payment",
                        checkoutAttemptId,
                        paymentExpiresAt
                    });

                    return true;
                }
            }),
            listAttempts: async ids => [...groups.values()].filter(group =>
                group.bookings.some(b => ids.includes(b.bookingId))
            ),
            createGroup: async group => {
                groups.set(group.id, {
                    ...group,
                    bookings: group.bookings.map(b => ({ ...b, paymentId: randomUUID() })),
                    status: "creating",
                    stripeSessionId: null
                });

                return group.id;
            },
            readPayment: async id => groups.get(id),
            storeSession: async (id, stripeSessionId, stripeCheckoutUrl) => {
                Object.assign(groups.get(id), {
                    stripeSessionId,
                    stripeCheckoutUrl,
                    status: "pending_payment"
                });

                return true;
            }
        })
    }));

    return app;
}

const checkout = (app, ids) => request(app).post("/api/payments/checkout-sessions")
    .send({ bookings: ids.map(bookingId => ({ bookingId })) });

test("one real HTTP booking plan and payment plan produce one Stripe session for two orders", async () => {
    const app = backendApp();
    const first = await checkout(app, [124, 123]).expect(201);

    expect(first.body).toMatchObject({
        amountCents: 1900,
        currency: "eur",
        stripeSessionId: SESSION,
        bookings: [{ bookingId: 123, amountCents: 1250 }, { bookingId: 124, amountCents: 650 }]
    });
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(
        createSession.mock.calls[0][0].stripeRequest.line_items.map(item => item.price_data.unit_amount)
    ).toEqual([1250, 650]);
    const repeat = await checkout(app, [123, 124]).expect(200);

    expect(repeat.body).toEqual(first.body);
    await checkout(app, [123]).expect(409);
    await checkout(app, [123, 125]).expect(409);

    expect(bookings.get(125).status).toBe("held");
    expect(groups.size).toBe(1);
    expect(createSession).toHaveBeenCalledTimes(1);
});

test("singular public input uses the same group pipeline", async () => {
    const app = backendApp();
    const first = await request(app).post("/api/payments/checkout-sessions").send({ bookingId: 123 }).expect(201);

    expect(first.body.bookings).toEqual([{ bookingId: 123, amountCents: 1250 }]);
    expect((await checkout(app, [123]).expect(200)).body).toEqual(first.body);
});

test("verified payment outcome synchronizes every order and ignores duplicate events", async () => {
    const first = await checkout(backendApp(), [123, 124]).expect(201);
    const group = groups.get(first.body.paymentGroupId);
    verifiedEvent = {
        eventId: "evt_integration",
        eventType: "checkout.session.completed",
        ignored: false,
        paymentGroupId: group.id,
        stripeSessionId: SESSION,
        stripePaymentIntentId: "pi_test_integration",
        amountCents: 1900,
        currency: "eur",
        paymentStatus: "paid",
        sessionStatus: "complete"
    };
    const sync = entry => synchronizePendingBookingPayment(entry, {
        findPending: async id => pending.get(id),
        synchronize: item => synchronizeBookingPayment(item, {
            transaction,
            bookingUrl,
            lockBooking: async id => bookings.get(id),
            update: async ({ bookingId, status }) => {
                bookings.get(bookingId).status = status;

                return true;
            }
        }),
        markSynced: async id => {
            pending.delete(id);

            return true;
        }
    });
    const stage = event => stageVerifiedStripeEvent(event, {
        transaction,
        findPayment: async id => groups.get(id),
        plan: payload => planVerifiedPaymentEvent(payload, { paymentUrl }),
        insertEvent: async event => {
            if (!events.has(event.eventId)) {
                events.set(event.eventId, { ...event, processingStatus: "received" });
            }

            return true;
        },
        findEvent: async id => events.get(id),
        changeStatus: async ({ status }) => {
            group.status = status;

            return true;
        },
        queueSync: async (id, status) => {
            const item = group.bookings.find(b => b.paymentId === id);
            pending.set(id, {
                paymentId: id,
                bookingId: item.bookingId,
                checkoutAttemptId: item.checkoutAttemptId,
                status
            });

            return true;
        },
        markProcessed: async id => {
            events.get(id).processingStatus = "processed";

            return true;
        }
    });
    const finalize = async () => {
        if (!pending.size) {
            events.get(verifiedEvent.eventId).processingStatus = "processed";
        }
    };
    const deliver = () => handleStripeWebhook(Buffer.from("{}"), "test-signature", {
        paymentUrl,
        stage,
        synchronize: sync,
        finalize
    });

    expect(await deliver()).toEqual({ received: true, duplicate: false });
    expect([...bookings.values()].slice(0, 2).map(b => b.status)).toEqual(["paid", "paid"]);
    expect(group.status).toBe("paid");
    expect(await deliver()).toEqual({ received: true, duplicate: true });
});
