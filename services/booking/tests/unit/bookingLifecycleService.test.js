import { createHash } from "node:crypto";
import {
    planBookingCreation,
    planBookingCheckout,
    validateBookingCancellation,
    planSeatChange
} from "../../services/bookingLifecycleService.js";

const now = "2026-11-26T12:00:00.000Z";
const screening = { capacity: 100, priceCents: 1250, startTime: "2026-11-26T18:00:00.000Z" };
const booking = { screeningId: 7, email: "guest@example.com", seats: [{ row: 3, number: 25 }] };

function create(options = {}) {
    return planBookingCreation({ booking, screening, now, ...options }, {
        createGuestToken: () => "A".repeat(43)
    });
}

describe("Booking lifecycle decisions", () => {
    test("creates held guest booking with 15 minute deadline and access token", () => {
        const result = create();
        expect(result).toMatchObject({
            valid: true,
            status: "held",
            amountCents: 1250,
            currency: "eur",
            holdExpiresAt: "2026-11-26T12:15:00.000Z",
            guestAccessToken: "A".repeat(43)
        });
    });

    test("rejects already occupied seats", () => {
        expect(() => create({ occupiedSeats: [{ row: 3, number: 25 }] })).toThrow(
            expect.objectContaining({ code: "SEAT_UNAVAILABLE", status: 409 })
        );
    });

    test("rejects duplicate seats", () => {
        expect(() => create({ booking: {
            ...booking,
            seats: [{ row: 3, number: 25 }, { row: 3, number: 25 }]
        } })).toThrow(expect.objectContaining({ code: "DUPLICATE_SEAT" }));
    });

    test("permits registered pay-later reservations with the two-hour deadline", () => {
        const result = create({ booking: { ...booking, userId: 12, mode: "pay_later" } });
        expect(result.status).toBe("reserved");
        expect(result.holdExpiresAt).toBeNull();
        expect(result.reservationExpiresAt).toBe("2026-11-26T16:00:00.000Z");
        expect(result.guestAccessToken).toBeNull();
    });

    test("blocks guest pay-later reservations", () => {
        expect(() => create({ booking: { ...booking, mode: "pay_later" } }))
            .toThrow(expect.objectContaining({ code: "REGISTRATION_REQUIRED" }));
    });

    test("calculates child and registered loyalty discounts", () => {
        const result = create({
            booking: { ...booking, userId: 12, seats: [
                { row: 3, number: 25, ticketType: "adult" },
                { row: 3, number: 26, ticketType: "child" }
            ] },
            previousPaidTicketCount: 9
        });
        expect(result.tickets.map(ticket => ticket.discountType)).toEqual(["loyalty", "child"]);
        expect(result.amountCents).toBe(1250);
    });

    const checkoutBooking = { id: 123, userId: 12, email: "guest@example.com", currency: "eur", amountCents: 1250,
        status: "held", holdExpiresAt: "2026-11-26T12:15:00.000Z" };
    function checkout(bookings, options = {}) {
        return planBookingCheckout({ bookings: bookings.map(booking => ({ booking, screeningStartTime: screening.startTime })),
            customer: { id: 12 }, now, ...options });
    }

    test("reuses active checkout without extending its deadline", () => {
        const checkoutAttemptId = "b37ed126-fd9a-430c-b9e1-0c82fc3a976e";
        const result = checkout([{ ...checkoutBooking, status: "pending_payment", checkoutAttemptId,
            paymentExpiresAt: "2026-11-26T12:20:00.000Z" }]);
        expect(result).toMatchObject({ action: "reuse", bookings: [{ bookingId: 123, checkoutAttemptId }],
            paymentExpiresAt: "2026-11-26T12:20:00.000Z" });
    });

    test("prepares one shared ten-minute window and distinct attempt IDs for multiple bookings", () => {
        const result = checkout([checkoutBooking, { ...checkoutBooking, id: 124, amountCents: 650 }]);
        expect(result).toMatchObject({ action: "start", paymentExpiresAt: "2026-11-26T12:10:00.000Z", amountCents: 1900 });
        expect(new Set(result.bookings.map(item => item.checkoutAttemptId)).size).toBe(2);
    });

    test("checks every booking owner, including the last item", () => {
        expect(() => checkout([checkoutBooking, { ...checkoutBooking, id: 124, userId: 13 }]))
            .toThrow(expect.objectContaining({ code: "BOOKING_ACCESS_DENIED", status: 403 }));
    });

    test("does not mix existing payment attempts with new bookings", () => {
        expect(() => checkout([checkoutBooking, { ...checkoutBooking, id: 124, status: "pending_payment",
            checkoutAttemptId: "b37ed126-fd9a-430c-b9e1-0c82fc3a976e", paymentExpiresAt: "2026-11-26T12:08:00.000Z" }]))
            .toThrow(expect.objectContaining({ code: "ACTIVE_PAYMENT_EXISTS" }));
    });

    test("requires every guest token and rejects different contact emails", () => {
        const token = "A".repeat(43), hash = createHash("sha256").update(token).digest("hex");
        const guest = { ...checkoutBooking, userId: null, guestAccessTokenHash: hash };
        const snapshot = booking => ({ booking, guestToken: token, screeningStartTime: screening.startTime });
        expect(planBookingCheckout({ bookings: [snapshot(guest), snapshot({ ...guest, id: 124 })], now }).amountCents).toBe(2500);
        expect(() => planBookingCheckout({ bookings: [snapshot(guest), { ...snapshot({ ...guest, id: 124 }), guestToken: "B".repeat(43) }], now }))
            .toThrow(expect.objectContaining({ code: "BOOKING_ACCESS_DENIED" }));
        expect(() => checkout([checkoutBooking, { ...checkoutBooking, id: 124, email: "different@example.com" }]))
            .toThrow(expect.objectContaining({ code: "BOOKING_CUSTOMER_MISMATCH" }));
    });

    test("limits a new reservation payment to its earliest two-hour cutoff", () => {
        const result = planBookingCheckout({ customer: { id: 12 }, now, bookings: [
            { booking: checkoutBooking, screeningStartTime: screening.startTime },
            { booking: { ...checkoutBooking, id: 124, status: "reserved", bookingMode: "pay_later" }, screeningStartTime: "2026-11-26T14:04:00Z" }
        ] });
        expect(result.paymentExpiresAt).toBe("2026-11-26T12:04:00.000Z");
    });

    test("prevents cancellation of paid bookings", () => {
        expect(() => validateBookingCancellation({
            booking: { userId: 12, status: "paid" },
            customer: { id: 12 }
        })).toThrow(expect.objectContaining({ code: "PAID_BOOKING_CANNOT_BE_CANCELLED" }));
    });

    test("authenticates guest cancellation by token hash", () => {
        const token = "A".repeat(43);
        const hash = createHash("sha256").update(token).digest("hex");
        expect(validateBookingCancellation({ booking: {
            userId: null,
            status: "held",
            guestAccessTokenHash: hash
        }, guestToken: token })).toEqual({ valid: true });
        expect(() => validateBookingCancellation({ booking: {
            userId: null, status: "held", guestAccessTokenHash: hash
        }, guestToken: "B".repeat(43) })).toThrow(expect.objectContaining({ code: "BOOKING_ACCESS_DENIED" }));
    });

    test("allows registered customers to move paid seats before screening starts", () => {
        const result = planSeatChange({
            booking: { id: 123, screeningId: 7, email: "registered@example.com", userId: 12, status: "paid" },
            customer: { id: 12 },
            selectedSeats: [{ reservationId: 501, row: 4, number: 35 }],
            activeSeats: [{ id: 501, row: 3, number: 25, ticketType: "adult", discountType: "loyalty", priceCents: 625 }],
            occupiedSeats: [{ row: 3, number: 25 }],
            capacity: 100,
            screeningStartTime: screening.startTime,
            now
        });
        expect(result).toMatchObject({ valid: true, changed: true, tickets: [{
            row: 4, number: 35, ticketType: "adult", discountType: "loyalty", priceCents: 625
        }] });
    });

    test("rejects guest changes to paid bookings", () => {
        expect(() => planSeatChange({
            booking: { id: 123, screeningId: 7, email: "guest@example.com", userId: null, status: "paid" },
            customer: { id: 12 }, selectedSeats: [{ reservationId: 501, row: 4, number: 35 }],
            activeSeats: [{ id: 501, row: 3, number: 25 }], capacity: 100,
            screeningStartTime: screening.startTime, now
        })).toThrow(expect.objectContaining({ code: "BOOKING_ACCESS_DENIED" }));
    });

    test("rejects paid seat changes after the screening starts", () => {
        expect(() => planSeatChange({
            booking: { id: 123, screeningId: 7, email: "registered@example.com", userId: 12, status: "paid" },
            customer: { id: 12 }, selectedSeats: [{ reservationId: 501, row: 4, number: 35 }],
            activeSeats: [{ id: 501, row: 3, number: 25 }], capacity: 100,
            screeningStartTime: screening.startTime, now: screening.startTime
        })).toThrow(expect.objectContaining({ code: "SCREENING_STARTED" }));
    });

    test("rejects seat changes while payment is pending", () => {
        expect(() => planSeatChange({
            booking: { id: 123, screeningId: 7, email: "registered@example.com", userId: 12, status: "pending_payment" },
            customer: { id: 12 }, selectedSeats: [{ reservationId: 501, row: 4, number: 35 }],
            activeSeats: [{ id: 501, row: 3, number: 25 }], capacity: 100,
            screeningStartTime: screening.startTime, now
        })).toThrow(expect.objectContaining({ code: "BOOKING_NOT_MODIFIABLE" }));
    });

    test("preserves ticket metadata on seat changes", () => {
        const result = planSeatChange({
            booking: { id: 123, screeningId: 7, email: "guest@example.com", userId: 12, status: "reserved" },
            customer: { id: 12 },
            selectedSeats: [{ reservationId: 501, row: 4, number: 35 }],
            activeSeats: [{ id: 501, row: 3, number: 25, ticketType: "adult", discountType: "loyalty", priceCents: 625 }],
            occupiedSeats: [{ row: 3, number: 25 }],
            capacity: 100,
            screeningStartTime: screening.startTime,
            now
        });
        expect(result).toEqual({
            valid: true,
            changed: true,
            tickets: [{ row: 4, number: 35, ticketType: "adult", discountType: "loyalty", priceCents: 625 }]
        });
    });

    test("rejects pay-later reservations exceeding six tickets across the cart", () => {
        expect(() => create({
            booking: {
                ...booking,
                userId: 12,
                mode: "pay_later",
                cartTicketCount: 7
            }
        })).toThrow(expect.objectContaining({
            code: "IMMEDIATE_PAYMENT_REQUIRED",
            status: 409
        }));
    });
});
