import {
    formatSeatLabel,
    formatSeatSummary,
    getSelectedSeats,
    restoreAvailableSeats,
    validateSeatAvailability,
} from "../../src/utils/seatMapLayout.js";

import {
    normalizeCartItem,
} from "../../src/utils/cartStorage.js";

import {
    analyzeSeatMap,
} from "../../../services/booking/services/bookingRules.js";

function createAvailability(options = {}) {
    const details = {
        capacity: 100,
        occupiedSeats: [],
        selectedSeats: [],
        ...options,
    };

    return {
        screeningId: 10,
        capacity: details.capacity,
        occupiedSeats: details.occupiedSeats,
        ...analyzeSeatMap(details),
    };
}

describe("Backend seating layout integration", () => {
    test.each([100, 105, 200])(
        "accepts a backend layout containing %i seats",
        (capacity) => {
            const data = createAvailability({ capacity });

            expect(validateSeatAvailability(data, 10)).toBe(data);
        },
    );

    test("rejects a response belonging to another screening", () => {
        expect(() =>
            validateSeatAvailability(createAvailability(), 20),
        ).toThrow("Invalid seat availability response.");
    });

    test("rejects incomplete layout data", () => {
        const data = createAvailability();
        delete data.seatRows;

        expect(() =>
            validateSeatAvailability(data, 10),
        ).toThrow("Invalid seat availability response.");
    });

    test("restores regular seats and wheelchair spaces", () => {
        const data = createAvailability({
            occupiedSeats: [
                { row: 3, number: 25 },
                { row: 0, number: 2 },
            ],
        });

        expect(
            restoreAvailableSeats(
                [
                    { row: 1, number: 1 },
                    { row: 3, number: 25 },
                    { row: 3, number: 26 },
                    { row: 0, number: 1 },
                    { row: 0, number: 2 },
                ],
                data,
            ),
        ).toEqual([
            { row: 3, number: 26 },
            { row: 0, number: 1 },
        ]);
    });

    test("reads the selection from backend seat statuses", () => {
        const data = createAvailability({
            selectedSeats: [
                { row: 3, number: 25 },
                { row: 0, number: 1 },
            ],
        });

        expect(getSelectedSeats(data)).toEqual([
            { row: 3, number: 25 },
            { row: 0, number: 1 },
        ]);
    });

    test("formats wheelchair spaces separately", () => {
        expect(formatSeatLabel({ row: 0, number: 1 }))
            .toBe("W1");

        expect(formatSeatSummary([
            { row: 3, number: 25 },
            { row: 0, number: 1 },
        ])).toBe("Row 3 \u00b7 Seats 25 \u00b7 Wheelchair spaces W1");
    });

    test("preserves wheelchair spaces in normalized cart items", () => {
        const item = normalizeCartItem({
            screeningId: 10,
            movieId: 1,
            movieTitle: "Test Movie",
            seats: [{ row: 0, number: 1 }],
            priceCents: 1300,
        });

        expect(item.seats).toEqual([
            {
                row: 0,
                number: 1,
                ticketType: "adult"
            },
        ]);
    });
});