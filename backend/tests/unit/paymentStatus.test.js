import { jest } from "@jest/globals";
import { getCheckoutSessionStatus } from "../../services/paymentService.js";
import { GROUP_ID, SESSION, group } from "../../../services/payment/tests/helpers/checkoutFixtures.js";

describe("Payment status service", () => {
    test("returns payment received separately from all bookings confirmed", async () => {
        const payment = group({
            status: "paid",
            stripeSessionId: SESSION.stripeSessionId,
            completedAt: "2026-11-26T10:04:00Z"
        });
        const findPayment = jest.fn(async () => payment);
        const result = await getCheckoutSessionStatus(SESSION.stripeSessionId, { findPayment });

        expect(result).toMatchObject({
            paymentGroupId: GROUP_ID,
            status: "paid",
            bookingConfirmed: false,
            bookings: [{ bookingId: 123, amountCents: 1250 }, { bookingId: 124, amountCents: 650 }],
            paidAt: "2026-11-26T10:04:00.000Z"
        });
        expect(findPayment).toHaveBeenCalledWith(SESSION.stripeSessionId);
        payment.bookings[0].synchronized = true;

        expect(
            (await getCheckoutSessionStatus(
                SESSION.stripeSessionId,
                { findPayment }
            )).bookingConfirmed
        ).toBe(false);
        payment.bookings[1].synchronized = true;

        expect(
            (await getCheckoutSessionStatus(
                SESSION.stripeSessionId,
                { findPayment }
            )).bookingConfirmed
        ).toBe(true);
        expect(result.bookings[0].checkoutAttemptId).toBeUndefined();
    });

    test("does not report completion while pending", async () => {
        const result = await getCheckoutSessionStatus(SESSION.stripeSessionId, {
            findPayment: async () => group({ status: "pending_payment" })
        });

        expect(result).toMatchObject({
            status: "pending_payment",
            bookingConfirmed: false,
            paidAt: null
        });
    });

    test("rejects unknown sessions", async () => {
        await expect(
            getCheckoutSessionStatus(
                SESSION.stripeSessionId,
                { findPayment: async () => null }
            )
        ).rejects.toMatchObject({ status: 404, code: "PAYMENT_NOT_FOUND" });
    });

    test("rejects malformed session IDs", async () => {
        const findPayment = jest.fn();
        await expect(getCheckoutSessionStatus("invalid", { findPayment })).rejects.toMatchObject({ status: 400 });

        expect(findPayment).not.toHaveBeenCalled();
    });
});
