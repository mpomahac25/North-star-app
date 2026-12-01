import {
    generateSeatRows,
    generateWheelchairSpaces,
    getSeatKey,
    isValidSeatPosition,
    findIsolatedEmptySeats,
    findNewIsolatedEmptySeats,
    suggestSeatBlock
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



describe("Global seat numbering", () => {
    test.each([
        [{ row: 1, number: 10 }, 100, true],
        [{ row: 2, number: 11 }, 100, true],
        [{ row: 2, number: 14 }, 100, true],
        [{ row: 3, number: 25 }, 100, true],
        [{ row: 14, number: 122 }, 200, true],
        [{ row: 21, number: 201 }, 200, true],

        [{ row: 2, number: 2 }, 100, false],
        [{ row: 3, number: 5 }, 100, false],
        [{ row: 2, number: 13 }, 100, false],
        [{ row: 13, number: 122 }, 200, false],
        [{ row: 21, number: 201 }, 100, false]
    ])(
        "validates seat %j for capacity %i",
        (seat, capacity, expected) => {
            expect(
                isValidSeatPosition(seat, capacity)
            ).toBe(expected);
        }
    );

    test("supports wheelchair spaces W1-W10", () => {
        const spaces = generateWheelchairSpaces();

        expect(spaces).toHaveLength(10);

        expect(spaces[0]).toEqual({
            id: "W1",
            row: 0,
            number: 1
        });

        expect(spaces[9]).toEqual({
            id: "W10",
            row: 0,
            number: 10
        });

        expect(
            isValidSeatPosition({ row: 0, number: 10 }, 100)
        ).toBe(true);

        expect(
            isValidSeatPosition({ row: 0, number: 11 }, 100)
        ).toBe(false);
    });
});

describe("Isolated-seat detection", () => {
    test("detects an isolated seat next to the owner reservation", () => {
        const isolated = findNewIsolatedEmptySeats(
            100,
            [],
            [{ row: 1, number: 3 }]
        );

        expect(isolated).toEqual([
            { row: 1, number: 2 }
        ]);
    });

    test("does not warn about pre-existing isolated seats", () => {
        const occupied = [
            { row: 1, number: 3 }
        ];

        expect(
            findIsolatedEmptySeats(100, occupied)
        ).toContainEqual({
            row: 1,
            number: 2
        });

        expect(
            findNewIsolatedEmptySeats(100, occupied, [])
        ).toEqual([]);
    });

    test("does not treat wheelchair spaces as ordinary-row seats", () => {
        expect(
            findNewIsolatedEmptySeats(
                100,
                [],
                [{ row: 0, number: 3 }]
            )
        ).toEqual([]);
    });
});

describe("Automatic seat suggestions", () => {
    test("suggests adjacent available seats", () => {
        const suggestion = suggestSeatBlock(100, [], 4);

        expect(suggestion).toHaveLength(4);

        const row = suggestion[0].row;

        expect(
            suggestion.every(seat => seat.row === row)
        ).toBe(true);

        const displayRow = generateSeatRows(100).find(
            item => item.rowNumber === row
        );

        const positions = suggestion.map(seat =>
            displayRow.displaySeats.findIndex(
                candidate => candidate.number === seat.number
            )
        );

        expect(positions).toEqual([
            positions[0],
            positions[0] + 1,
            positions[0] + 2,
            positions[0] + 3
        ]);
    });

    test("does not suggest occupied seats", () => {
        const occupied = [
            { row: 5, number: 46 },
            { row: 5, number: 47 }
        ];

        const suggestion = suggestSeatBlock(
            100,
            occupied,
            3
        );

        expect(suggestion).toHaveLength(3);

        for (const seat of suggestion) {
            expect(occupied).not.toContainEqual(seat);
        }
    });

    test("prefers suggestions without isolated seats", () => {
        const suggestion = suggestSeatBlock(100, [], 4);

        expect(
            findNewIsolatedEmptySeats(
                100,
                [],
                suggestion
            )
        ).toEqual([]);
    });

    test("returns an empty result when no adjacent block exists", () => {
        const occupied = [
            2, 4, 6, 8, 10
        ].map(number => ({
            row: 1,
            number
        }));

        expect(
            suggestSeatBlock(10, occupied, 2)
        ).toEqual([]);
    });

    test("rejects suggestions larger than one regular row", () => {
        expect(
            suggestSeatBlock(100, [], 11)
        ).toEqual([]);
    });
});