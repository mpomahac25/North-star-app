import { jest } from "@jest/globals";

import {
    changeBookingSeats
} from "../../services/bookingManagementService.js";

const BOOKING = {
    id: 123,
    screeningId: 7,
    userId: 12,
    email: "registered@example.com",
    status: "reserved",
    amountCents: 1300,
    currency: "eur"
};

const SEATS = [
    {
        id: 501,
        row: 3,
        number: 25,
        ticketType: "adult",
        discountType: "loyalty",
        priceCents: 650,
        releasedAt: null
    },
    {
        id: 502,
        row: 3,
        number: 26,
        ticketType: "child",
        discountType: "child",
        priceCents: 650,
        releasedAt: null
    }
];

const SELECTION = [
    { reservationId: 501, row: 4, number: 35 },
    { reservationId: 502, row: 4, number: 36 }
];

function dependencies(overrides = {}) {
    return {
        findBooking: jest.fn(async () => BOOKING),
        lockBooking: jest.fn(async () => BOOKING),

        lockScreening: jest.fn(async () => ({
            id: 7,
            capacity: 100,
            startTime: new Date("2026-12-10T18:00:00Z")
        })),

        expireHolds: jest.fn(async () => undefined),

        listSeats: jest.fn(async () => SEATS),

        listOccupied: jest.fn(async () => [
            { row: 3, number: 25 },
            { row: 3, number: 26 }
        ]),

        validate: jest.fn(async () => ({ valid: true })),

        replaceSeats: jest.fn(async () => undefined),

        transaction: jest.fn(async operation => operation({})),

        now: () => Date.parse("2026-12-01T12:00:00Z"),

        ...overrides
    };
}

describe("Booking seat changes", () => {
    test("preserves ticket prices and discounts", async () => {
        const updated = [
            {
                ...SEATS[0],
                id: 503,
                row: 4,
                number: 35
            },
            {
                ...SEATS[1],
                id: 504,
                row: 4,
                number: 36
            }
        ];

        const deps = dependencies({
            listSeats: jest.fn()
                .mockResolvedValueOnce(SEATS)
                .mockResolvedValueOnce(updated)
        });

        const result = await changeBookingSeats(
            123,
            SELECTION,
            { customer: { id: 12 } },
            deps
        );

        expect(deps.replaceSeats).toHaveBeenCalledWith(
            {
                bookingId: 123,
                screeningId: 7,
                status: "reserved",
                tickets: [
                    {
                        row: 4,
                        number: 35,
                        ticketType: "adult",
                        discountType: "loyalty",
                        priceCents: 650
                    },
                    {
                        row: 4,
                        number: 36,
                        ticketType: "child",
                        discountType: "child",
                        priceCents: 650
                    }
                ]
            },
            expect.anything()
        );

        expect(result.amountCents).toBe(1300);

        expect(result.seats).toEqual([
            {
                reservationId: 503,
                row: 4,
                number: 35,
                ticketType: "adult",
                discountType: "loyalty",
                priceCents: 650
            },
            {
                reservationId: 504,
                row: 4,
                number: 36,
                ticketType: "child",
                discountType: "child",
                priceCents: 650
            }
        ]);
    });

    test("rejects changes to another customer's booking", async () => {
        const deps = dependencies();

        await expect(changeBookingSeats(
            123,
            SELECTION,
            { customer: { id: 15 } },
            deps
        )).rejects.toMatchObject({
            status: 403,
            code: "BOOKING_ACCESS_DENIED"
        });

        expect(deps.transaction).not.toHaveBeenCalled();
    });

    test("rejects changes to paid bookings", async () => {
        const paid = {
            ...BOOKING,
            status: "paid"
        };

        const deps = dependencies({
            findBooking: jest.fn(async () => paid),
            lockBooking: jest.fn(async () => paid)
        });

        await expect(changeBookingSeats(
            123,
            SELECTION,
            { customer: { id: 12 } },
            deps
        )).rejects.toMatchObject({
            status: 409,
            code: "BOOKING_NOT_MODIFIABLE"
        });

        expect(deps.replaceSeats).not.toHaveBeenCalled();
    });

    test("rejects occupied destination seats", async () => {
        const deps = dependencies({
            listOccupied: jest.fn(async () => [
                { row: 3, number: 25 },
                { row: 3, number: 26 },
                { row: 4, number: 35 }
            ])
        });

        await expect(changeBookingSeats(
            123,
            SELECTION,
            { customer: { id: 12 } },
            deps
        )).rejects.toMatchObject({
            status: 409,
            code: "SEAT_UNAVAILABLE"
        });

        expect(deps.replaceSeats).not.toHaveBeenCalled();
    });

    test("rejects changes to the number of tickets", async () => {
        const deps = dependencies();

        await expect(changeBookingSeats(
            123,
            [SELECTION[0]],
            { customer: { id: 12 } },
            deps
        )).rejects.toMatchObject({
            status: 400,
            code: "INVALID_SEAT_COUNT"
        });

        expect(deps.replaceSeats).not.toHaveBeenCalled();
    });

    test("rejects unknown reservation IDs", async () => {
        const deps = dependencies();

        await expect(changeBookingSeats(
            123,
            [
                { reservationId: 999, row: 4, number: 35 },
                SELECTION[1]
            ],
            { customer: { id: 12 } },
            deps
        )).rejects.toMatchObject({
            status: 400,
            code: "INVALID_RESERVATION"
        });

        expect(deps.replaceSeats).not.toHaveBeenCalled();
    });

    test("does not rewrite unchanged reservations", async () => {
        const deps = dependencies();

        const result = await changeBookingSeats(
            123,
            [
                { reservationId: 501, row: 3, number: 25 },
                { reservationId: 502, row: 3, number: 26 }
            ],
            { customer: { id: 12 } },
            deps
        );

        expect(deps.replaceSeats).not.toHaveBeenCalled();
        expect(result.seats).toHaveLength(2);
    });
});