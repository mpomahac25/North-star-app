import {
    createHash
} from "node:crypto";

import {
    assertBookingAccess
} from "../../services/bookingLifecycleService.js";

const TOKEN = "A".repeat(43);

const GUEST_BOOKING = {
    id: 123,
    userId: null,
    guestAccessTokenHash: createHash("sha256")
        .update(TOKEN)
        .digest("hex")
};

describe("Booking access", () => {
    test("allows the owner of a registered booking", () => {
        expect(() => assertBookingAccess(
            { userId: 12 },
            { customer: { id: 12 } }
        )).not.toThrow();
    });

    test("rejects another registered customer", () => {
        expect(() => assertBookingAccess(
            { userId: 12 },
            { customer: { id: 15 } }
        )).toThrow(
            expect.objectContaining({
                code: "BOOKING_ACCESS_DENIED"
            })
        );
    });

    test("allows the correct guest token", () => {
        expect(() => assertBookingAccess(
            GUEST_BOOKING,
            { guestToken: TOKEN }
        )).not.toThrow();
    });

    test("rejects an incorrect guest token", () => {
        expect(() => assertBookingAccess(
            GUEST_BOOKING,
            { guestToken: "B".repeat(43) }
        )).toThrow(
            expect.objectContaining({
                code: "BOOKING_ACCESS_DENIED"
            })
        );
    });

    test("rejects guest bookings without a token", () => {
        expect(() => assertBookingAccess(
            GUEST_BOOKING
        )).toThrow(
            expect.objectContaining({
                code: "BOOKING_ACCESS_DENIED"
            })
        );
    });
});