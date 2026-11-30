import {
    evaluateRowSeatStates,
    generateSeatRows,
    getSeatKey,
    hasIsolatedEmptySeats,
    resolveRoomCapacity,
    suggestSeatBlock,
} from "../../src/utils/seatMapLayout.js";

describe("seatMapLayout utilities", () => {
    test("builds 10x10 grid for 100 seats with Row 1 at the bottom and skips seat 13", () => {
        const rows = generateSeatRows(100);
        expect(rows).toHaveLength(10);

        // Top row is Row 10, bottom row (nearest screen) is Row 1
        expect(rows[0].rowNumber).toBe(10);
        expect(rows[rows.length - 1].rowNumber).toBe(1);

        const row1 = rows[rows.length - 1].displaySeats;
        expect(row1.map((s) => s.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
        expect(row1[0].isOwner).toBe(true);

        const row2 = rows[rows.length - 2].displaySeats;
        expect(row2.map((s) => s.number)).toEqual([21, 20, 19, 18, 17, 16, 15, 14, 12, 11]);
    });

    test("builds 200-seat room skipping Row 13 and Seat 13 up to Seat 201", () => {
        const rows = generateSeatRows(200);
        expect(rows).toHaveLength(20);

        const rowNumbers = rows.map((r) => r.rowNumber);
        expect(rowNumbers).not.toContain(13);
        expect(rowNumbers[0]).toBe(21);
        expect(rows[0].displaySeats[0].number).toBe(201);
    });

    test("marks seats that would isolate a single empty seat as isolated-warning", () => {
        const rows = generateSeatRows(100);
        const row1 = rows[rows.length - 1].displaySeats;
        const evaluated = evaluateRowSeatStates(row1, new Set(["1:1"]), new Set());

        // Seat 1 is owner; Seat 2 is green; Seat 3 is yellow because picking it traps Seat 2
        expect(evaluated[0].status).toBe("owner");
        expect(evaluated[1].status).toBe("available");
        expect(evaluated[2].status).toBe("isolated-warning");
        expect(evaluated[8].status).toBe("isolated-warning");
    });

    test("detects isolated empty seats without blocking selection", () => {
        const rows = generateSeatRows(100);
        const occupied = new Set(["1:1"]);
        const selected = new Set([getSeatKey(1, 3)]);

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
