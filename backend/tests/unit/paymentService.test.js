import { jest } from "@jest/globals";
import { prepareBookingForPayment } from "../../services/paymentService.js";
import { BookingRulesClientError } from "../../services/bookingRulesClient.js";

const CHECKOUT_ID = "b37ed126-fd9a-430c-b9e1-0c82fc3a976e";
const BOOKING = {
    id: 123,
    screeningId: 7,
    userId: 12,
    status: "held",
    holdExpiresAt: new Date("2026-11-26T12:15:00Z"),
    paymentExpiresAt: null
};
const DETAILS = {
    bookingId: 123,
    checkoutAttemptId: CHECKOUT_ID,
    email: "guest@example.com",
    amountCents: 2500,
    currency: "eur",
    paymentExpiresAt: "2026-11-26T12:23:00.000Z"
};

function createDependencies() {
    return {
        findBooking: jest.fn(async () => BOOKING),
        validateAccess: jest.fn(async () => ({ valid: true })),
        validateCheckout: jest.fn(async () => ({ valid: true })),
        prepare: jest.fn(async () => DETAILS),
        customer: { id: 12 },
    };
}

describe("Persistent payment preparation", () => {
    test("validates the booking before preparing Checkout", async () => {
        const dependencies = createDependencies();
        const result = await prepareBookingForPayment(123, dependencies);
        expect(result).toEqual(DETAILS);
        expect(dependencies.validateCheckout).toHaveBeenCalledWith({
            status: "held",
            holdExpiresAt: BOOKING.holdExpiresAt,
            paymentExpiresAt: null
        }, expect.objectContaining({ request: expect.any(Function), bookingUrl: expect.any(String) }));
        expect(dependencies.prepare).toHaveBeenCalledWith(123);
    });

    test("rejects unknown bookings", async () => {
        const dependencies = createDependencies();
        dependencies.findBooking.mockResolvedValue(null);
        await expect(prepareBookingForPayment(123, dependencies)).rejects.toMatchObject({
            status: 404, code: "BOOKING_NOT_FOUND"
        });
        expect(dependencies.validateCheckout).not.toHaveBeenCalled();
        expect(dependencies.prepare).not.toHaveBeenCalled();
    });

    test("preserves booking validation errors", async () => {
        const dependencies = createDependencies();
        dependencies.validateCheckout.mockRejectedValue(new BookingRulesClientError(
            409, "SELECTION_EXPIRED", "The seat selection hold has expired."
        ));
        await expect(prepareBookingForPayment(123, dependencies)).rejects.toMatchObject({
            status: 409, code: "SELECTION_EXPIRED"
        });
        expect(dependencies.prepare).not.toHaveBeenCalled();
    });

    test("rejects malformed persistent payment details", async () => {
        const dependencies = createDependencies();
        dependencies.prepare.mockResolvedValue({ ...DETAILS, amountCents: -100 });
        await expect(prepareBookingForPayment(123, dependencies)).rejects.toMatchObject({
            status: 502, code: "INVALID_BOOKING_RESPONSE"
        });
    });

    test("rejects invalid booking identifiers", async () => {
        const dependencies = createDependencies();
        await expect(prepareBookingForPayment(-1, dependencies)).rejects.toMatchObject({
            status: 400, code: "INVALID_BOOKING_ID"
        });
        expect(dependencies.findBooking).not.toHaveBeenCalled();
    });

    test("rejects guest Checkout without the booking access token", async () => {
        const dependencies = createDependencies();

        dependencies.findBooking.mockResolvedValue({
            ...BOOKING,
            userId: null,
            guestAccessTokenHash: "a".repeat(64)
        });

        dependencies.customer = null;
        dependencies.validateAccess.mockRejectedValue(
            new BookingRulesClientError(403, "BOOKING_ACCESS_DENIED", "The customer cannot access this booking.")
        );

        await expect(
            prepareBookingForPayment(123, dependencies)
        ).rejects.toMatchObject({
            status: 403,
            code: "BOOKING_ACCESS_DENIED"
        });

        expect(dependencies.validateAccess).toHaveBeenCalledWith({
            booking: expect.objectContaining({ id: 123, userId: null }),
            customer: null,
            guestToken: null
        }, expect.objectContaining({ request: expect.any(Function), bookingUrl: expect.any(String) }));
        expect(dependencies.prepare).not.toHaveBeenCalled();
    });
});
