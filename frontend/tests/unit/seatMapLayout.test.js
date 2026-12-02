import {
    WHEELCHAIR_CAPACITY,
    evaluateRowSeatStates,
    evaluateWheelchairSpaces,
    findNewIsolatedEmptySeats,
    generateSeatRows,
    generateWheelchairSpaces,
    getSeatKey,
    hasIsolatedEmptySeats,
    resolveRoomCapacity,
    suggestSeatBlock,
} from "../../src/utils/seatMapLayout.js";

describe("seatMapLayout utilities", () => {
    test("builds 10x10 grid with Row 1 at bottom, Seat 1 at bottom-right, and skips seat 13", () => {
        const rows = generateSeatRows(100);
        expect(rows).toHaveLength(10);

        // Top row is Row 10, bottom row (nearest screen) is Row 1
        expect(rows[0].rowNumber).toBe(10);
        expect(rows[rows.length - 1].rowNumber).toBe(1);

        const row1 = rows[rows.length - 1].displaySeats;
        expect(row1.map((s) => s.number)).toEqual([10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
        expect(row1[9].isOwner).toBe(true);

        const row2 = rows[rows.length - 2].displaySeats;
        expect(row2.map((s) => s.number)).toEqual([11, 12, 14, 15, 16, 17, 18, 19, 20, 21]);
    });

    test("builds 200-seat room skipping Row 13 and Seat 13 up to Seat 201", () => {
        const rows = generateSeatRows(200);
        expect(rows).toHaveLength(20);

        const rowNumbers = rows.map((r) => r.rowNumber);
        expect(rowNumbers).not.toContain(13);
        expect(rowNumbers[0]).toBe(21);
        expect(rows[0].displaySeats[9].number).toBe(201);
    });

    test("builds and evaluates 10 wheelchair spaces W1-W10", () => {
        const spaces = generateWheelchairSpaces();
        expect(spaces).toHaveLength(WHEELCHAIR_CAPACITY);
        expect(spaces[0]).toEqual({ row: 0, number: 1, label: "W1", isWheelchair: true });
        expect(spaces[9]).toEqual({ row: 0, number: 10, label: "W10", isWheelchair: true });

        const evaluated = evaluateWheelchairSpaces(
            spaces,
            new Set(["0:1"]),
            new Set(["0:2"]),
        );
        expect(evaluated[0].status).toBe("occupied");
        expect(evaluated[1].status).toBe("selected");
        expect(evaluated[2].status).toBe("available");
    });

    test("marks seats that would isolate a single empty seat as isolated-warning", () => {
        const rows = generateSeatRows(100);
        const row1 = rows[rows.length - 1].displaySeats;
        const evaluated = evaluateRowSeatStates(row1, new Set(["1:1"]), new Set());

        // Seat 1 (index 9) is owner; Seat 2 (index 8) is green; Seat 3 (index 7) and Seat 9 (index 1) are yellow
        expect(evaluated[9].status).toBe("owner");
        expect(evaluated[8].status).toBe("available");
        expect(evaluated[7].status).toBe("isolated-warning");
        expect(evaluated[1].status).toBe("isolated-warning");
    });

    test("ignores pre-existing isolated gaps and only reports new isolated seats from user selection", () => {
        const rows = generateSeatRows(100);
        // Seat 50 is occupied, which already isolates Seat 51; no user selection yet
        const occupied = new Set(["1:1", "5:50"]);
        expect(findNewIsolatedEmptySeats(rows, occupied, new Set())).toEqual([]);
        expect(hasIsolatedEmptySeats(rows, occupied, new Set())).toBe(false);

        // Selecting Seat 3 isolates Seat 2 between Seat 1 and Seat 3
        const selected = new Set([getSeatKey(1, 3)]);
        expect(findNewIsolatedEmptySeats(rows, occupied, selected)).toEqual([{ row: 1, number: 2 }]);
        expect(hasIsolatedEmptySeats(rows, occupied, selected)).toBe(true);
    });

    test("suggests contiguous seat block avoiding isolated gaps", () => {
        const rows = generateSeatRows(100);
        const block = suggestSeatBlock(rows, new Set(["1:1"]), 3);

        expect(block).toHaveLength(3);
        expect(block[0].row).toBe(block[1].row);
        expect(block[1].row).toBe(block[2].row);
    });

    test("normalizes room capacity to 100 or 200", () => {
        expect(resolveRoomCapacity({ capacity: 100 })).toBe(100);
        expect(resolveRoomCapacity({ capacity: 200 })).toBe(200);
        expect(resolveRoomCapacity({ capacity: 150 })).toBe(100);
        expect(resolveRoomCapacity({ roomName: "Room 2" })).toBe(200);
    });
});
