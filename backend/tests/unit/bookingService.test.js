import { jest } from "@jest/globals";

import {
    createPublicBooking,
    getScreeningSeatAnalysis
} from "../../services/bookingService.js";

describe("Screening seating analysis orchestration", () => {
    test("uses database availability as the source of truth", async () => {
        const availability = {
            screeningId: 7,
            capacity: 100,
            occupiedSeats: [
                { row: 5, number: 46 }
            ]
        };

        const analysis = {
            valid: true,
            wheelchairCapacity: 10,
            totalCapacity: 110,
            reservedSeats: [{ row: 1, number: 1 }],
            seatRows: [],
            wheelchairSpaces: [],
            suggestedSeats: [
                { row: 5, number: 47 }
            ],
            newIsolatedSeats: [],
            hasIsolatedSeatWarning: false
        };

        const getAvailability = jest.fn(
            async () => availability
        );

        const analyze = jest.fn(
            async () => analysis
        );

        const result = await getScreeningSeatAnalysis(
            7,
            {
                ticketCount: 1,
                selectedSeats: [
                    { row: 3, number: 25 }
                ],
                getAvailability,
                analyze
            }
        );

        expect(getAvailability).toHaveBeenCalledWith(7);

        expect(analyze).toHaveBeenCalledWith({
            capacity: 100,
            occupiedSeats: [
                { row: 5, number: 46 }
            ],
            selectedSeats: [
                { row: 3, number: 25 }
            ],
            ticketCount: 1
        });

        expect(result).toMatchObject({
            screeningId: 7,
            capacity: 100,
            wheelchairCapacity: 10,
            totalCapacity: 110,
            suggestedSeats: [
                { row: 5, number: 47 }
            ],
            hasIsolatedSeatWarning: false
        });

        expect(result.valid).toBeUndefined();
    });
});

describe("Unified booking creation", () => {
    const item = {
        screeningId: 7,
        seats: [
            {
                row: 3,
                number: 25,
                ticketType: "adult"
            }
        ]
    };

    const booking = {
        bookingId: 123,
        screeningId: 7,
        amountCents: 1300,
        currency: "eur",
        status: "held",
        holdExpiresAt: "2030-12-01T12:15:00.000Z"
    };

    function createMock() {
        return jest.fn(async () => ({
            mode: "checkout",
            bookings: [booking],
            currency: "eur",
            amountCents: 1300,
            holdExpiresAt: booking.holdExpiresAt
        }));
    }

    test("normalizes singular bookings into the shared array workflow", async () => {
        const create = createMock();

        const result = await createPublicBooking({
            ...item,
            email: "guest@example.com"
        }, {
            create
        });

        expect(create).toHaveBeenCalledWith({
            items: [item],
            email: "guest@example.com",
            userId: null,
            mode: "checkout"
        });

        expect(result).toMatchObject({
            bookingId: 123,
            amountCents: 1300,
            selectionExpiresAt: booking.holdExpiresAt
        });
    });

    test("uses the same workflow for collection requests", async () => {
        const create = createMock();

        const result = await createPublicBooking({
            items: [item],
            email: "guest@example.com"
        }, {
            create
        });

        expect(create).toHaveBeenCalledWith({
            items: [item],
            email: "guest@example.com",
            userId: null,
            mode: "checkout"
        });

        expect(result.bookings).toEqual([booking]);
    });

    test("uses authenticated identity instead of client-supplied identity", async () => {
        const create = createMock();

        await createPublicBooking({
            items: [item],
            email: "incorrect@example.com",
            userId: 999
        }, {
            create,
            customer: {
                id: 12,
                email: "registered@example.com"
            }
        });

        expect(create).toHaveBeenCalledWith({
            items: [item],
            email: "registered@example.com",
            userId: 12,
            mode: "checkout"
        });
    });
});
