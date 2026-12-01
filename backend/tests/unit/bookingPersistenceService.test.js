import { jest } from "@jest/globals";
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
        createGuestToken: jest.fn(() => "A".repeat(43)),

        quote: jest.fn(async ({ unitPriceCents, seats }) => ({
            valid: true,
            currency: "eur",
            amountCents: unitPriceCents * seats.length,
            tickets: seats.map(seat => ({
                row: seat.row,
                number: seat.number,
                ticketType: seat.ticketType ?? "adult",
                discountType: null,
                priceCents: unitPriceCents
            }))
        })),
        now: () => NOW,
        ...overrides,
    };
}

function createCheckoutDependencies(overrides = {}) {
    const booking = {
        id: 123,
        screeningId: 7,
        email: "guest@example.com",
        status: "held",
        amountCents: 2500,
        currency: "eur",
        holdExpiresAt: new Date("2026-11-26T12:15:00Z"),
        paymentExpiresAt: null,
        checkoutAttemptId: null
    };

    return {
        transaction: jest.fn(async operation => operation({})),
        findBooking: jest.fn(async () => booking),
        lockBooking: jest.fn(async () => booking),
        lockScreening: jest.fn(async () => SCREENING),
        expireHolds: jest.fn(async () => undefined),
        startCheckout: jest.fn(async () => true),
        now: () => NOW,
        createId: () => "b37ed126-fd9a-430c-b9e1-0c82fc3a976e",
        ...overrides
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
        expect(dependencies.transaction).not.toHaveBeenCalled();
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

        expect(dependencies.transaction).not.toHaveBeenCalled();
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
            countCustomerTickets: jest.fn(async () => 9),

            quote: jest.fn(async () => ({
                valid: true,
                currency: "eur",
                amountCents: 1875,
                tickets: [
                    {
                        row: 3,
                        number: 25,
                        ticketType: "child",
                        discountType: "child",
                        priceCents: 625
                    },
                    {
                        row: 3,
                        number: 26,
                        ticketType: "adult",
                        discountType: null,
                        priceCents: 1250
                    }
                ]
            }))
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

        expect(dependencies.quote).toHaveBeenCalledWith({
            unitPriceCents: 1250,
            seats: booking.seats,
            isRegistered: true,
            previousPaidTicketCount: 9
        });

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
        const dependencies = createCheckoutDependencies();
        const result = await preparePersistedBookingCheckout(123, dependencies);

        expect(result).toEqual({
            bookingId: 123,
            checkoutAttemptId: "b37ed126-fd9a-430c-b9e1-0c82fc3a976e",
            email: "guest@example.com",
            amountCents: 2500,
            currency: "eur",
            paymentExpiresAt: "2026-11-26T12:10:00.000Z"
        });
        expect(dependencies.startCheckout).toHaveBeenCalledTimes(1);
    });

    test("grants a full 10-minute payment window near hold expiration", async () => {
        const dependencies = createCheckoutDependencies({
            now: () => Date.parse("2026-11-26T12:13:00Z")
        });
        const result = await preparePersistedBookingCheckout(123, dependencies);

        expect(result.paymentExpiresAt).toBe("2026-11-26T12:23:00.000Z");
        expect(dependencies.startCheckout).toHaveBeenCalledWith({
            bookingId: 123,
            checkoutAttemptId: "b37ed126-fd9a-430c-b9e1-0c82fc3a976e",
            paymentExpiresAt: new Date("2026-11-26T12:23:00Z")
        }, expect.anything());
    });

    test("reuses an existing Checkout deadline without extending it", async () => {
        const dependencies = createCheckoutDependencies({
            now: () => Date.parse("2026-11-26T12:16:00Z")
        });
        const pendingBooking = {
            id: 123,
            screeningId: 7,
            email: "guest@example.com",
            status: "pending_payment",
            amountCents: 2500,
            currency: "eur",
            holdExpiresAt: new Date("2026-11-26T12:15:00Z"),
            paymentExpiresAt: new Date("2026-11-26T12:23:00Z"),
            checkoutAttemptId: "b37ed126-fd9a-430c-b9e1-0c82fc3a976e"
        };
        dependencies.findBooking.mockResolvedValue(pendingBooking);
        dependencies.lockBooking.mockResolvedValue(pendingBooking);

        const result = await preparePersistedBookingCheckout(123, dependencies);
        expect(result.paymentExpiresAt).toBe("2026-11-26T12:23:00.000Z");
        expect(result.checkoutAttemptId).toBe(pendingBooking.checkoutAttemptId);
        expect(dependencies.startCheckout).not.toHaveBeenCalled();
    });

    test("allows Checkout for an active pay-later reservation", async () => {
        const booking = {
            id: 123,
            screeningId: 7,
            userId: 12,
            email: "registered@example.com",
            bookingMode: "pay_later",
            status: "reserved",
            holdExpiresAt: null,
            paymentExpiresAt: null,
            checkoutAttemptId: null,
            amountCents: 2500,
            currency: "eur"
        };

        const dependencies = createCheckoutDependencies({
            findBooking: jest.fn(async () => booking),
            lockBooking: jest.fn(async () => booking)
        });

        const result = await preparePersistedBookingCheckout(
            123,
            dependencies
        );

        expect(result.bookingId).toBe(123);
        expect(dependencies.startCheckout).toHaveBeenCalledTimes(1);
    });

    test("rejects Checkout after the reservation deadline", async () => {
        const booking = {
            id: 123,
            screeningId: 7,
            userId: 12,
            email: "registered@example.com",
            bookingMode: "pay_later",
            status: "reserved",
            holdExpiresAt: null,
            paymentExpiresAt: null,
            checkoutAttemptId: null,
            amountCents: 2500,
            currency: "eur"
        };

        const dependencies = createCheckoutDependencies({
            findBooking: jest.fn(async () => booking),
            lockBooking: jest.fn(async () => booking),
            now: () => Date.parse("2026-11-26T16:01:00Z")
        });

        await expect(
            preparePersistedBookingCheckout(123, dependencies)
        ).rejects.toMatchObject({
            status: 409,
            code: "RESERVATION_DEADLINE_PASSED"
        });

        expect(dependencies.startCheckout).not.toHaveBeenCalled();
    });

    test("preserves a checkout started before the reservation cutoff", async () => {
        const checkoutAttemptId =
            "b37ed126-fd9a-430c-b9e1-0c82fc3a976e";

        const booking = {
            id: 123,
            screeningId: 7,
            userId: 12,
            email: "registered@example.com",
            bookingMode: "pay_later",
            status: "pending_payment",
            amountCents: 2500,
            currency: "eur",
            holdExpiresAt: null,
            paymentExpiresAt: new Date("2026-11-26T16:08:00Z"),
            checkoutAttemptId
        };

        const dependencies = createCheckoutDependencies({
            findBooking: jest.fn(async () => booking),
            lockBooking: jest.fn(async () => booking),
            now: () => Date.parse("2026-11-26T16:03:00Z")
        });

        const result = await preparePersistedBookingCheckout(
            123,
            dependencies
        );

        expect(result).toMatchObject({
            bookingId: 123,
            checkoutAttemptId,
            paymentExpiresAt: "2026-11-26T16:08:00.000Z"
        });

        expect(dependencies.startCheckout)
            .not.toHaveBeenCalled();
    });
});
