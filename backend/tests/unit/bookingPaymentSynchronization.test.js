import { jest } from "@jest/globals";
import { synchronizeBookingPayment } from "../../services/bookingPersistenceService.js";

const CHECKOUT_ID = "b37ed126-fd9a-430c-b9e1-0c82fc3a976e";
const DETAILS = { bookingId: 123, checkoutAttemptId: CHECKOUT_ID, status: "paid" };
const BOOKING = { id: 123, status: "pending_payment", checkoutAttemptId: CHECKOUT_ID };

function createDependencies() {
    return {
        findBooking: jest.fn(async () => BOOKING),
        lockBooking: jest.fn(async () => BOOKING),
        validate: jest.fn(async () => ({ valid: true })),
        transaction: jest.fn(async operation => operation({})),
        update: jest.fn(async () => true)
    };
}

describe("Persistent booking payment synchronization", () => {
    test("confirms a booking after successful payment", async () => {
        const dependencies = createDependencies();
        const result = await synchronizeBookingPayment(DETAILS, dependencies);

        expect(result).toEqual({ bookingId: 123, status: "paid" });
        expect(dependencies.validate).toHaveBeenCalledWith({
            currentStatus: "pending_payment", status: "paid"
        }, expect.objectContaining({ request: expect.any(Function), bookingUrl: expect.any(String) }));
        expect(dependencies.update).toHaveBeenCalledWith({
            bookingId: 123,
            checkoutAttemptId: CHECKOUT_ID,
            expectedStatus: "pending_payment",
            status: "paid"
        }, expect.anything());
    });

    test("handles duplicate payment confirmations", async () => {
        const dependencies = createDependencies();
        const paid = { ...BOOKING, status: "paid" };
        dependencies.findBooking.mockResolvedValue(paid);
        dependencies.lockBooking.mockResolvedValue(paid);

        const result = await synchronizeBookingPayment(DETAILS, dependencies);
        expect(result.status).toBe("paid");
        expect(dependencies.update).not.toHaveBeenCalled();
    });

    test("rejects mismatched checkout attempts", async () => {
        const dependencies = createDependencies();
        await expect(synchronizeBookingPayment({
            ...DETAILS,
            checkoutAttemptId: "48a11913-ec83-487f-a3fb-3fae0d6f9df8"
        }, dependencies)).rejects.toThrow("The checkout attempt does not match the booking.");
        expect(dependencies.validate).not.toHaveBeenCalled();
        expect(dependencies.update).not.toHaveBeenCalled();
    });

    test("does not overwrite a concurrent booking transition", async () => {
        const dependencies = createDependencies();
        dependencies.lockBooking.mockResolvedValue({ ...BOOKING, status: "expired" });

        await expect(synchronizeBookingPayment(DETAILS, dependencies)).rejects.toThrow(
            "The booking cannot transition to the requested status."
        );
        expect(dependencies.update).not.toHaveBeenCalled();
    });

    test("rejects failed database updates", async () => {
        const dependencies = createDependencies();
        dependencies.update.mockResolvedValue(false);
        await expect(synchronizeBookingPayment(DETAILS, dependencies)).rejects.toThrow(
            "The booking state changed during payment synchronization."
        );
    });
});
