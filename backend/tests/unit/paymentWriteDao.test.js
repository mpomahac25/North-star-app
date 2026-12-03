import { jest } from "@jest/globals";
import {
    createPaymentGroup,
    storeCheckoutSession,
    updatePaymentStatus
} from "../../dao/payment/paymentWriteDao.js";
import { GROUP_ID, DETAILS, SESSION } from "../../../services/payment/tests/helpers/checkoutFixtures.js";
const input = {
    id: GROUP_ID,
    bookings: DETAILS.bookings,
    amountCents: 1900,
    currency: "eur",
    expiresAt: DETAILS.paymentExpiresAt,
    stripeRequest: {}
};
const database = (rowCount = 1) => ({ query: jest.fn(async () => ({ rows: [{ id: GROUP_ID }], rowCount })) });

describe("Payment group write DAO", () => {
    test("inserts one group and one allocation per prepared order using the supplied transaction", async () => {
        const db = database();

        expect(await createPaymentGroup(input, db)).toBe(GROUP_ID);
        expect(db.query).toHaveBeenCalledTimes(3);
        expect(db.query.mock.calls[0][0]).toContain("INSERT INTO payment_checkout_groups");
        expect(db.query.mock.calls[1][0]).toContain("INSERT INTO payment_attempts");
        expect(db.query.mock.calls[2][1]).toEqual([
            expect.any(String),
            GROUP_ID,
            124,
            DETAILS.bookings[1].checkoutAttemptId,
            650,
            "eur",
            DETAILS.paymentExpiresAt
        ]);
    });

    test("rejects inconsistent totals", async () => {
        const db = database();
        await expect(createPaymentGroup({ ...input, amountCents: 1 }, db)).rejects.toThrow();

        expect(db.query).not.toHaveBeenCalled();
    });

    test("rejects an allocation whose booking is no longer payable", async () => {
        const db = database();
        db.query.mockResolvedValueOnce({ rowCount: 1 }).mockResolvedValueOnce({ rowCount: 0 });
        await expect(createPaymentGroup(input, db)).rejects.toMatchObject({ code: "BOOKING_NOT_PAYABLE" });

        expect(db.query.mock.calls[1][0]).toContain("o.payment_expires_at > NOW()");
    });

    test("preserves database constraint violations", async () => {
        const db = database();
        db.query.mockRejectedValue(Object.assign(new Error("duplicate"), { code: "23505" }));
        await expect(createPaymentGroup(input, db)).rejects.toMatchObject({ code: "23505" });
    });

    test("stores a session only on a live creating group", async () => {
        const db = database();

        expect(await storeCheckoutSession(GROUP_ID, SESSION.stripeSessionId, SESSION.checkoutUrl, db)).toBe(true);
        const [sql, args] = db.query.mock.calls[0];

        expect(sql).toContain("status = 'creating'");
        expect(sql).toContain("expires_at > NOW()");
        expect(args).toEqual([GROUP_ID, SESSION.stripeSessionId, SESSION.checkoutUrl]);
        expect(
            await storeCheckoutSession(
                GROUP_ID,
                SESSION.stripeSessionId,
                SESSION.checkoutUrl,
                database(0)
            )
        ).toBe(false);
    });

    test("compares and sets the group status, preserving existing Stripe identity", async () => {
        const db = database();
        const decision = {
            paymentGroupId: GROUP_ID,
            expectedStatus: "pending_payment",
            status: "paid",
            stripePaymentIntentId: "pi_test_example",
            stripeSessionId: SESSION.stripeSessionId
        };

        expect(await updatePaymentStatus(decision, db)).toBe(true);
        expect(db.query.mock.calls[0][1]).toEqual(
            [GROUP_ID, "pending_payment", "paid", "pi_test_example", SESSION.stripeSessionId]
        );
        expect(db.query.mock.calls[0][0]).toContain("status = $2");
        expect(await updatePaymentStatus(decision, database(0))).toBe(false);
        await updatePaymentStatus({
            ...decision,
            status: "expired",
            stripePaymentIntentId: null
        }, db);

        expect(db.query.mock.calls[1][1][3]).toBeNull();
        expect(db.query.mock.calls[1][0]).toContain("COALESCE");
    });
});
