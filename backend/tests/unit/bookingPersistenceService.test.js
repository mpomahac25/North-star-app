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
        now: () => NOW,
        ...overrides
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
            screeningId: 7,
            email: "guest@example.com",
            seats: BOOKING.seats,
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
});
