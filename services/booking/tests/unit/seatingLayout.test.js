import {
    generateSeatRows,
    getSeatKey
} from "../../services/seatingLayout.js";

describe("Seating layout generation", () => {
    test.each([100, 200])(
        "generates exactly %i physical seats",
        (capacity) => {
            const rows = generateSeatRows(capacity);

            const seats = rows.flatMap(
                row => row.displaySeats
            );

            expect(seats).toHaveLength(capacity);

            expect(
                new Set(seats.map(seat => seat.number)).size
            ).toBe(capacity);
        }
    );

    test("skips Seat #13", () => {
        const rows = generateSeatRows(100);

        const numbers = rows.flatMap(
            row => row.displaySeats.map(seat => seat.number)
        );

        expect(numbers).not.toContain(13);
        expect(numbers).toContain(12);
        expect(numbers).toContain(14);

        expect(Math.max(...numbers)).toBe(101);
    });

    test("skips Row 13 in a 200-seat room", () => {
        const rows = generateSeatRows(200);

        const rowNumbers = rows.map(
            row => row.rowNumber
        );

        expect(rows).toHaveLength(20);

        expect(rowNumbers).not.toContain(13);
        expect(rowNumbers).toContain(12);
        expect(rowNumbers).toContain(14);
        expect(rowNumbers).toContain(21);
    });

    test("positions Seat #1 at the bottom-right corner", () => {
        const rows = generateSeatRows(100);

        const frontRow = rows.at(-1);

        expect(frontRow.rowNumber).toBe(1);

        expect(
            frontRow.displaySeats.at(-1)
        ).toEqual({
            row: 1,
            number: 1,
            isOwner: true
        });
    });

    test("generates snake-style numbering", () => {
        const rows = generateSeatRows(100);

        const row1 = rows.find(
            row => row.rowNumber === 1
        );

        const row2 = rows.find(
            row => row.rowNumber === 2
        );

        expect(
            row1.displaySeats.map(seat => seat.number)
        ).toEqual([
            10, 9, 8, 7, 6, 5, 4, 3, 2, 1
        ]);

        expect(
            row2.displaySeats.map(seat => seat.number)
        ).toEqual([
            11, 12, 14, 15, 16, 17, 18, 19, 20, 21
        ]);
    });

    test("only Seat #1 is marked as owner-reserved", () => {
        const rows = generateSeatRows(200);

        const ownerSeats = rows
            .flatMap(row => row.displaySeats)
            .filter(seat => seat.isOwner);

        expect(ownerSeats).toEqual([
            {
                row: 1,
                number: 1,
                isOwner: true
            }
        ]);
    });

    test("rejects invalid room capacities", () => {
        expect(() => generateSeatRows(0)).toThrow(RangeError);
        expect(() => generateSeatRows(-1)).toThrow(RangeError);
        expect(() => generateSeatRows(100.5)).toThrow(RangeError);
        expect(() => generateSeatRows("100")).toThrow(RangeError);
    });

    test("generates consistent seat keys", () => {
        expect(getSeatKey(2, 14)).toBe("2:14");
        expect(getSeatKey(1, 1)).toBe("1:1");
    });
});