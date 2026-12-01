import { jest } from "@jest/globals";
import { validateBookingCancellation } from "../../../services/booking/services/bookingLifecycleService.js";

import {
    cancelBooking,
    getCustomerBookings
} from "../../services/bookingPersistenceService.js";

const BOOKING = {
    id: 123,
    screeningId: 7,
    userId: 12,
    status: "reserved"
};

function dependencies(overrides = {}) {
    return {
        findBooking: jest.fn(async () => BOOKING),
        lockBooking: jest.fn(async () => BOOKING),
        lockScreening: jest.fn(async () => ({
            id: 7
        })),
        lockCustomer: jest.fn(async () => true),
        transaction: jest.fn(async operation => operation({})),
        cancel: jest.fn(async () => true),
        validate: jest.fn(async details => validateBookingCancellation(details)),
        ...overrides
    };
}

describe("Booking cancellation", () => {
    test("cancels a registered customer's unpaid reservation", async () => {
        const deps = dependencies();

        const result = await cancelBooking(
            123,
            {
                customer: { id: 12 }
            },
            deps
        );

        expect(result).toEqual({
            bookingId: 123,
            status: "cancelled"
        });

        expect(deps.cancel).toHaveBeenCalledWith(
            123,
            expect.anything()
        );
    });

    test("prevents cancellation by another customer", async () => {
        const deps = dependencies();

        await expect(cancelBooking(
            123,
            {
                customer: { id: 15 }
            },
            deps
        )).rejects.toMatchObject({
            status: 403,
            code: "BOOKING_ACCESS_DENIED"
        });

        expect(deps.cancel).not.toHaveBeenCalled();
    });

    test("prevents cancellation after payment", async () => {
        const paid = {
            ...BOOKING,
            status: "paid"
        };

        const deps = dependencies({
            findBooking: jest.fn(async () => paid),
            lockBooking: jest.fn(async () => paid)
        });

        await expect(cancelBooking(
            123,
            {
                customer: { id: 12 }
            },
            deps
        )).rejects.toMatchObject({
            status: 409,
            code: "PAID_BOOKING_CANNOT_BE_CANCELLED"
        });

        expect(deps.cancel).not.toHaveBeenCalled();
    });

    test("prevents cancellation during active payment", async () => {
        const pending = {
            ...BOOKING,
            status: "pending_payment"
        };

        const deps = dependencies({
            findBooking: jest.fn(async () => pending),
            lockBooking: jest.fn(async () => pending)
        });

        await expect(cancelBooking(
            123,
            {
                customer: { id: 12 }
            },
            deps
        )).rejects.toMatchObject({
            status: 409,
            code: "BOOKING_CANNOT_BE_CANCELLED"
        });

        expect(deps.cancel).not.toHaveBeenCalled();
    });
});

describe("Customer booking history", () => {
    test("returns only the authenticated customer's bookings", async () => {
        const list = jest.fn(async () => [
            {
                bookingId: 123,
                status: "paid"
            }
        ]);

        const result = await getCustomerBookings(
            { id: 12 },
            { list }
        );

        expect(list).toHaveBeenCalledWith(12);

        expect(result).toEqual([
            {
                bookingId: 123,
                status: "paid"
            }
        ]);
    });

    test("requires authentication", async () => {
        const list = jest.fn();

        await expect(getCustomerBookings(
            null,
            { list }
        )).rejects.toMatchObject({
            status: 401,
            code: "AUTHENTICATION_REQUIRED"
        });

        expect(list).not.toHaveBeenCalled();
    });
});
