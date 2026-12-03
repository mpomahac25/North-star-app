import { jest } from "@jest/globals";
import {
    normalizeCheckoutRequest,
    preparePaymentAttempt,
    createCheckoutSessionForBookings
} from "../../services/paymentService.js";
import { BookingRulesClientError } from "../../services/bookingRulesClient.js";
import { PaymentWorkflowClientError } from "../../services/paymentClient.js";
import {
    NOW,
    GROUP_ID,
    DETAILS,
    SESSION,
    group
} from "../../../services/payment/tests/helpers/checkoutFixtures.js";

const requested = [
    { bookingId: 123, guestToken: "A".repeat(43) },
    { bookingId: 124, guestToken: "B".repeat(43) }
];

function deps(overrides = {}) {
    const payment = group();
    const client = {};

    return {
        transaction: jest.fn(async operation => operation(client)),
        prepare: jest.fn(async () => ({ ...DETAILS })),
        listAttempts: jest.fn(async () => []),
        plan: jest.fn(async () => ({
            valid: true,
            action: "create",
            stripeRequest: { metadata: { paymentGroupId: GROUP_ID } }
        })),
        createGroup: jest.fn(async () => GROUP_ID),
        readPayment: jest.fn(async () => payment),
        createId: () => GROUP_ID,
        execute: jest.fn(async () => ({ ...SESSION, reused: false })),
        storeSession: jest.fn(async () => true),
        now: () => NOW,
        ...overrides
    };
}

describe("Unified checkout boundary", () => {
    test("normalizes singular and collection requests without trusting prices", () => {
        expect(
            normalizeCheckoutRequest(
                { bookingId: 123, amountCents: 1 },
                requested[0].guestToken
            )
        ).toEqual([requested[0]]);
        expect(normalizeCheckoutRequest({
            bookings: [
                {
                    bookingId: 124,
                    bookingAccessToken: requested[1].guestToken
                },
                {
                    bookingId: 123,
                    bookingAccessToken: requested[0].guestToken,
                    amountCents: 1
                }
            ]
        })).toEqual(requested);
    });

    test.each([
        {},
        { bookingId: -1 },
        { bookingId: "123" },
        { bookings: [] },
        {
            bookings: [{ bookingId: 123 }, { bookingId: 123 }]
        },
        {
            bookingId: 123,
            bookings: [{ bookingId: 123 }]
        }
    ])
        ("rejects invalid booking collections (%p)", input => {
            expect(() => normalizeCheckoutRequest(input)).toThrow(expect.objectContaining({ status: 400 }));
        });

    test("rejects malformed guest credentials", () => {
        expect(() => normalizeCheckoutRequest(
            { bookingId: 123 },
            "invalid"
        )).toThrow(expect.objectContaining({ status: 403 }));
    });
});

describe("Payment coordination", () => {
    test("prepares all bookings and creates one group inside the same transaction", async () => {
        const d = deps();
        const result = await preparePaymentAttempt(requested, d);

        expect(result.payment.id).toBe(GROUP_ID);
        expect(d.prepare).toHaveBeenCalledWith(requested, expect.objectContaining({
            transaction: expect.any(Function),
            customer: null
        }));
        expect(d.listAttempts).toHaveBeenCalledWith([123, 124], expect.anything());
        expect(d.createGroup).toHaveBeenCalledWith(expect.objectContaining({
            id: GROUP_ID,
            bookings: DETAILS.bookings,
            amountCents: 1900,
            expiresAt: DETAILS.paymentExpiresAt
        }), expect.anything());
    });

    test("returns one session and all booking references", async () => {
        const d = deps();
        const result = await createCheckoutSessionForBookings(requested, d);

        expect(result).toMatchObject({
            ...SESSION,
            amountCents: 1900,
            bookings: [{ bookingId: 123, amountCents: 1250 }, { bookingId: 124, amountCents: 650 }],
            reused: false
        });
        expect(d.execute).toHaveBeenCalledTimes(1);
        expect(d.storeSession).toHaveBeenCalledWith(GROUP_ID, SESSION.stripeSessionId, SESSION.checkoutUrl);
    });

    test("reuses the payment indicated by the payment service", async () => {
        const previous = group({
            status: "pending_payment",
            stripeSessionId: SESSION.stripeSessionId,
            stripeCheckoutUrl: SESSION.checkoutUrl
        });
        const d = deps({
            listAttempts: jest.fn(async () => [previous]),
            readPayment: jest.fn(async () => previous),
            plan: jest.fn(async () => ({
                valid: true,
                action: "reuse",
                paymentGroupId: GROUP_ID
            })),
            execute: jest.fn(async () => ({ ...SESSION, reused: true }))
        });

        expect(await createCheckoutSessionForBookings(requested, d)).toMatchObject({ reused: true });
        expect(d.createGroup).not.toHaveBeenCalled();
        expect(d.storeSession).not.toHaveBeenCalled();
    });

    test.each([[404, "BOOKING_NOT_FOUND"], [403, "BOOKING_ACCESS_DENIED"], [409, "PAYMENT_WINDOW_EXPIRED"]])
        ("does not create a group when booking preparation rejects %s %s", async (status, code) => {
            const d = deps({
                prepare: jest.fn(async () => {
                    throw new BookingRulesClientError(status, code, "Rejected");
                })
            });

            await expect(createCheckoutSessionForBookings(requested, d)).rejects.toMatchObject({ status, code });

            expect(d.createGroup).not.toHaveBeenCalled();
            expect(d.execute).not.toHaveBeenCalled();
        });

    test("preserves payment rules and Stripe failures", async () => {
        const d = deps({
            plan: jest.fn(async () => {
                throw new PaymentWorkflowClientError(409, "ACTIVE_PAYMENT_EXISTS", "Conflict");
            })
        });

        await expect(preparePaymentAttempt(requested, d)).rejects.toMatchObject({
            status: 409,
            code: "ACTIVE_PAYMENT_EXISTS"
        });

        expect(d.createGroup).not.toHaveBeenCalled();
        const d2 = deps({
            execute: jest.fn(async () => {
                throw new PaymentWorkflowClientError(502, "STRIPE_CHECKOUT_FAILED", "Unavailable");
            })
        });

        await expect(createCheckoutSessionForBookings(requested, d2)).rejects.toMatchObject({
            status: 502,
            code: "STRIPE_CHECKOUT_FAILED"
        });

        expect(d2.storeSession).not.toHaveBeenCalled();
    });

    test("maps database uniqueness conflicts without contacting Stripe", async () => {
        const d = deps({
            createGroup: jest.fn(async () => {
                throw Object.assign(new Error("duplicate"), { code: "23505" });
            })
        });

        await expect(
            createCheckoutSessionForBookings(
                requested,
                d
            )
        ).rejects.toMatchObject({ code: "PAYMENT_CONFLICT" });

        expect(d.execute).not.toHaveBeenCalled();
    });

    test("propagates unexpected database failures", async () => {
        const d = deps({
            createGroup: jest.fn(async () => {
                throw new Error("Database unavailable");
            })
        });

        await expect(preparePaymentAttempt(requested, d)).rejects.toThrow("Database unavailable");
    });

    test("accepts a concurrent write of exactly the same session", async () => {
        const d = deps({
            storeSession: jest.fn(async () => false),
            readPayment: jest.fn().mockResolvedValueOnce(group()).mockResolvedValueOnce(group({
                status: "pending_payment",
                stripeSessionId: SESSION.stripeSessionId,
                stripeCheckoutUrl: SESSION.checkoutUrl
            }))
        });

        expect(await createCheckoutSessionForBookings(requested, d)).toMatchObject({ reused: true });
    });

    test("rejects a conflicting or terminal concurrent write", async () => {
        const d = deps({
            storeSession: jest.fn(async () => false),
            readPayment: jest.fn().mockResolvedValueOnce(group()).mockResolvedValueOnce(group({ status: "paid" }))
        });

        await expect(
            createCheckoutSessionForBookings(
                requested,
                d
            )
        ).rejects.toMatchObject({ code: "PAYMENT_STATE_CHANGED" });
    });

    test("never returns a session after the deadline", async () => {
        await expect(
            createCheckoutSessionForBookings(
                requested,
                deps({ now: () => NOW + 600000 })
            )
        ).rejects.toMatchObject({ code: "PAYMENT_WINDOW_EXPIRED" });
    });
});
