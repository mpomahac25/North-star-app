import { jest } from "@jest/globals";

import {
    getScreeningSeatAnalysis
} from "../../services/bookingPublicService.js";

describe("Screening seating analysis orchestration", () => {
    test("uses database availability as the source of truth", async () => {
        const availability = {
            screeningId: 7,
            capacity: 100,
            wheelchairCapacity: 10,
            totalCapacity: 110,
            occupiedSeats: [
                { row: 5, number: 46 }
            ],
            reservedSeats: [
                { row: 1, number: 1 }
            ]
        };

        const analysis = {
            valid: true,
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