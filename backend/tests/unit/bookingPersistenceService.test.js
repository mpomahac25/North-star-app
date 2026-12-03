import { jest } from "@jest/globals";
import { planBookingCreation, planBookingCheckout } from "../../../services/booking/services/bookingLifecycleService.js";
import {
    createHeldBooking,
    preparePersistedBookingCheckout
} from "../../services/bookingPersistenceService.js";

const NOW = Date.parse("2026-11-26T12:00:00Z");
const SCREENING = {
    id: 7,
    roomId: 3,
    capacity: 100,
    startTime: new Date("2026-11-26T18:00:00Z"),
    priceCents: 1250
};
const BOOKING = {
    screeningId: 7,
    email: "guest@example.com",
    seats: [{ row: 3, number: 25 }, { row: 3, number: 26 }]
};

function createDependencies(overrides = {}) {
    return {
        transaction: jest.fn(async operation => operation({})),
        findScreening: jest.fn(async () => SCREENING),
        expireHolds: jest.fn(async () => undefined),
        listOccupiedSeats: jest.fn(async () => []),
        createOrder: jest.fn(async () => 123),
        createSeats: jest.fn(async () => undefined),
        lockCustomer: jest.fn(async () => true),
        countCustomerTickets: jest.fn(async () => 0),
        plan: jest.fn(async details => planBookingCreation(details, {
            createGuestToken: () => "A".repeat(43)
        })),
        now: () => NOW,
        ...overrides,
    };
}

const CHECKOUT_BOOKING = { id: 123, screeningId: 7, userId: 12, email: "guest@example.com",
    status: "held", amountCents: 2500, currency: "eur", holdExpiresAt: new Date("2026-11-26T12:15:00Z"),
    paymentExpiresAt: null, checkoutAttemptId: null };
const CHECKOUT_REQUEST = [{ bookingId: 123 }];
function createCheckoutDependencies(overrides = {}) {
    return {
        customer: { id: 12 }, transaction: jest.fn(async operation => operation({})),
        findBooking: jest.fn(async () => CHECKOUT_BOOKING), lockBooking: jest.fn(async () => CHECKOUT_BOOKING),
        lockScreening: jest.fn(async () => SCREENING), startCheckout: jest.fn(async () => true),
        now: () => NOW, plan: jest.fn(async details => planBookingCheckout(details)), ...overrides
    };
}

describe("Persistent booking creation", () => {
    test("creates a booking and reserves selected seats", async () => {
        const dependencies = createDependencies();
        const result = await createHeldBooking(BOOKING, dependencies);

        expect(result).toEqual({
            bookingId: 123,
            bookingAccessToken: "A".repeat(43),
            screeningId: 7,
            email: "guest@example.com",
            seats: BOOKING.seats,
            tickets: BOOKING.seats.map(seat => ({
                ...seat,
                ticketType: "adult",
                discountType: null,
                priceCents: 1250
            })),
            amountCents: 2500,
            currency: "eur",
            status: "held",
            holdExpiresAt: "2026-11-26T12:15:00.000Z"
        });
        expect(dependencies.createOrder).toHaveBeenCalledTimes(1);
        expect(dependencies.createSeats).toHaveBeenCalledTimes(1);
    });

    test("rejects occupied seats", async () => {
        const dependencies = createDependencies({
            listOccupiedSeats: jest.fn(async () => [{ row: 3, number: 25 }])
        });

        await expect(createHeldBooking(BOOKING, dependencies)).rejects.toMatchObject({
            status: 409,
            code: "SEAT_UNAVAILABLE"
        });
        expect(dependencies.createOrder).not.toHaveBeenCalled();
    });

    test("rejects duplicate seat selection", async () => {
        const dependencies = createDependencies();

        await expect(createHeldBooking({
            ...BOOKING,
            seats: [{ row: 3, number: 25 }, { row: 3, number: 25 }]
        }, dependencies)).rejects.toMatchObject({
            status: 400,
            code: "DUPLICATE_SEAT"
        });
        expect(dependencies.createOrder).not.toHaveBeenCalled();
    });

    test("creates a booking containing wheelchair spaces", async () => {
        const dependencies = createDependencies();

        const booking = {
            ...BOOKING,
            seats: [
                { row: 0, number: 1 },
                { row: 0, number: 2 },
                { row: 3, number: 25 }
            ]
        };

        const result = await createHeldBooking(
            booking,
            dependencies
        );

        expect(result.seats).toEqual(booking.seats);
        expect(result.amountCents).toBe(3750);

        expect(dependencies.createSeats).toHaveBeenCalledTimes(1);
    });

    test("rejects invalid wheelchair spaces before persistence", async () => {
        const dependencies = createDependencies();

        await expect(
            createHeldBooking({
                ...BOOKING,
                seats: [
                    { row: 0, number: 11 }
                ]
            }, dependencies)
        ).rejects.toMatchObject({
            status: 400,
            code: "INVALID_WHEELCHAIR_SPACE"
        });

        expect(dependencies.createOrder).not.toHaveBeenCalled();
    });

    test("rejects invalid global seat coordinates before writing", async () => {
        const dependencies = createDependencies();

        await expect(
            createHeldBooking({
                ...BOOKING,
                seats: [
                    { row: 3, number: 5 }
                ]
            }, dependencies)
        ).rejects.toMatchObject({
            status: 400,
            code: "INVALID_SEATS"
        });

        expect(
            dependencies.createOrder
        ).not.toHaveBeenCalled();
    });

    test("persists authoritative discounted prices for a registered customer", async () => {
        const dependencies = createDependencies({
            countCustomerTickets: jest.fn(async () => 9)
        });

        const booking = {
            ...BOOKING,
            userId: 12,
            seats: [
                {
                    row: 3,
                    number: 25,
                    ticketType: "child"
                },
                {
                    row: 3,
                    number: 26,
                    ticketType: "adult"
                }
            ]
        };

        const result = await createHeldBooking(
            booking,
            dependencies
        );

        expect(dependencies.lockCustomer)
            .toHaveBeenCalledWith(12, expect.anything());

        expect(dependencies.countCustomerTickets)
            .toHaveBeenCalledWith(
                12,
                expect.any(Date),
                expect.anything()
            );

        expect(dependencies.plan).toHaveBeenCalledWith(expect.objectContaining({
            booking,
            previousPaidTicketCount: 9,
            screening: SCREENING,
            customerExists: true
        }));

        expect(result.amountCents).toBe(1875);

        expect(dependencies.createOrder).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: 12,
                amountCents: 1875
            }),
            expect.anything()
        );

        expect(dependencies.createSeats).toHaveBeenCalledWith(
            expect.objectContaining({
                tickets: result.tickets
            }),
            expect.anything()
        );
    });

    test("allows a registered customer to reserve seats for later payment", async () => {
        const dependencies = createDependencies();

        const result = await createHeldBooking({
            ...BOOKING,
            userId: 12,
            mode: "pay_later"
        }, dependencies);

        expect(result.status).toBe("reserved");
        expect(result.holdExpiresAt).toBeNull();

        expect(result.reservationExpiresAt).toBe(
            "2026-11-26T16:00:00.000Z"
        );

        expect(dependencies.createOrder).toHaveBeenCalledWith(
            expect.objectContaining({
                status: "reserved",
                bookingMode: "pay_later",
                holdExpiresAt: null
            }),
            expect.anything()
        );
    });

    test("rejects pay-later reservations from guests", async () => {
        const dependencies = createDependencies();

        await expect(createHeldBooking({
            ...BOOKING,
            mode: "pay_later"
        }, dependencies)).rejects.toMatchObject({
            status: 403,
            code: "REGISTRATION_REQUIRED"
        });

        expect(dependencies.createOrder).not.toHaveBeenCalled();
    });

    test("requires immediate payment for reservations exceeding six tickets", async () => {
        const dependencies = createDependencies();

        const seats = Array.from(
            { length: 7 },
            (_, index) => ({
                row: 1,
                number: index + 2
            })
        );

        await expect(createHeldBooking({
            ...BOOKING,
            userId: 12,
            mode: "pay_later",
            seats
        }, dependencies)).rejects.toMatchObject({
            status: 409,
            code: "IMMEDIATE_PAYMENT_REQUIRED"
        });

        expect(dependencies.createOrder).not.toHaveBeenCalled();
    });
});

describe("Persistent Checkout preparation", () => {
    test("prepares an existing held booking", async () => {
        const d = createCheckoutDependencies();
        const result = await preparePersistedBookingCheckout(CHECKOUT_REQUEST, d);
        expect(result).toMatchObject({ action: "start", bookings: [{ bookingId: 123, amountCents: 2500 }],
            email: "guest@example.com", currency: "eur", amountCents: 2500, paymentExpiresAt: "2026-11-26T12:10:00.000Z" });
        expect(d.startCheckout).toHaveBeenCalledTimes(1);
    });
    test("grants a full ten-minute window near hold expiration", async () => {
        const d = createCheckoutDependencies({ now: () => Date.parse("2026-11-26T12:13:00Z") });
        const result = await preparePersistedBookingCheckout(CHECKOUT_REQUEST, d);
        expect(result.paymentExpiresAt).toBe("2026-11-26T12:23:00.000Z");
        expect(d.startCheckout).toHaveBeenCalledWith({ bookingId: 123, checkoutAttemptId: result.bookings[0].checkoutAttemptId,
            paymentExpiresAt: new Date(result.paymentExpiresAt) }, expect.anything());
    });
    test("reuses the existing deadline and attempt without a write", async () => {
        const booking = { ...CHECKOUT_BOOKING, status: "pending_payment",
            paymentExpiresAt: new Date("2026-11-26T12:23:00Z"), checkoutAttemptId: "b37ed126-fd9a-430c-b9e1-0c82fc3a976e" };
        const d = createCheckoutDependencies({ now: () => Date.parse("2026-11-26T12:16:00Z"),
            findBooking: async () => booking, lockBooking: async () => booking });
        const result = await preparePersistedBookingCheckout(CHECKOUT_REQUEST, d);
        expect(result).toMatchObject({ action: "reuse", paymentExpiresAt: "2026-11-26T12:23:00.000Z",
            bookings: [{ bookingId: 123, checkoutAttemptId: booking.checkoutAttemptId }] });
        expect(d.startCheckout).not.toHaveBeenCalled();
    });
    test("allows active pay-later reservations but rejects the elapsed cutoff", async () => {
        const booking = { ...CHECKOUT_BOOKING, bookingMode: "pay_later", status: "reserved", holdExpiresAt: null };
        const d = createCheckoutDependencies({ findBooking: async () => booking, lockBooking: async () => booking });
        expect((await preparePersistedBookingCheckout(CHECKOUT_REQUEST, d)).action).toBe("start");
        const expired = createCheckoutDependencies({ findBooking: async () => booking, lockBooking: async () => booking,
            now: () => Date.parse("2026-11-26T16:01:00Z") });
        await expect(preparePersistedBookingCheckout(CHECKOUT_REQUEST, expired)).rejects.toMatchObject({ status: 409, code: "RESERVATION_DEADLINE_PASSED" });
        expect(expired.startCheckout).not.toHaveBeenCalled();
    });
    test("preserves the original deadline of a migrated checkout started before cutoff", async () => {
        const booking = { ...CHECKOUT_BOOKING, bookingMode: "pay_later", status: "pending_payment", holdExpiresAt: null,
            paymentExpiresAt: new Date("2026-11-26T16:08:00Z"), checkoutAttemptId: "b37ed126-fd9a-430c-b9e1-0c82fc3a976e" };
        const d = createCheckoutDependencies({ findBooking: async () => booking, lockBooking: async () => booking,
            now: () => Date.parse("2026-11-26T16:03:00Z") });
        const result = await preparePersistedBookingCheckout(CHECKOUT_REQUEST, d);
        expect(result).toMatchObject({ action: "reuse", paymentExpiresAt: "2026-11-26T16:08:00.000Z",
            bookings: [{ bookingId: 123, checkoutAttemptId: booking.checkoutAttemptId }] });
        expect(d.startCheckout).not.toHaveBeenCalled();
    });
    test("locks screenings in order, validates all owners and starts every booking together", async () => {
        const bookings = new Map([[123, { ...CHECKOUT_BOOKING, screeningId: 8 }], [124, { ...CHECKOUT_BOOKING, id: 124, screeningId: 7 }]]);
        const d = createCheckoutDependencies({ findBooking: async id => bookings.get(id), lockBooking: async id => bookings.get(id) });
        const result = await preparePersistedBookingCheckout([{ bookingId: 124 }, { bookingId: 123 }], d);
        expect(d.lockScreening.mock.calls.map(call => call[0])).toEqual([7, 8]);
        expect(result.bookings.map(booking => booking.bookingId)).toEqual([123, 124]);
        expect(d.startCheckout).toHaveBeenCalledTimes(2);
        bookings.get(124).userId = 99;
        d.startCheckout.mockClear();
        await expect(preparePersistedBookingCheckout([{ bookingId: 123 }, { bookingId: 124 }], d)).rejects.toMatchObject({ code: "BOOKING_ACCESS_DENIED" });
        expect(d.startCheckout).not.toHaveBeenCalled();
    });
});
