const SEAT_STATUSES = new Set([
    "available",
    "occupied",
    "owner",
    "selected",
    "isolated-warning",
]);

export function getSeatKey(row, number) {
    return `${row}:${number}`;
}

function getAllSeats(availability) {
    return [
        ...availability.seatRows.flatMap((row) => row.displaySeats),
        ...availability.wheelchairSpaces,
    ];
}

export function validateSeatAvailability(data, screeningId) {
    if (
        String(data?.screeningId) !== String(screeningId) ||
        !Number.isSafeInteger(data.capacity) ||
        data.capacity < 1 ||
        !Array.isArray(data.seatRows) ||
        !Array.isArray(data.occupiedSeats) ||
        !Array.isArray(data.reservedSeats) ||
        !Number.isSafeInteger(data.wheelchairCapacity) ||
        data.wheelchairCapacity < 0 ||
        !Array.isArray(data.wheelchairSpaces) ||
        data.wheelchairSpaces.length !== data.wheelchairCapacity ||
        data.totalCapacity !== data.capacity + data.wheelchairCapacity ||
        !Array.isArray(data.suggestedSeats) ||
        typeof data.hasIsolatedSeatWarning !== "boolean"
    ) {
        throw new Error("Invalid seat availability response.");
    }

    const keys = new Set();
    const rowNumbers = new Set();
    let regularSeatCount = 0;

    function validateSeat(seat, expectedRow) {
        if (
            seat?.row !== expectedRow ||
            !Number.isSafeInteger(seat.number) ||
            seat.number < 1 ||
            !SEAT_STATUSES.has(seat.status)
        ) {
            throw new Error("Invalid seat availability response.");
        }

        const key = getSeatKey(seat.row, seat.number);

        if (keys.has(key)) {
            throw new Error("Invalid seat availability response.");
        }

        keys.add(key);
    }

    for (const row of data.seatRows) {
        if (
            !Number.isSafeInteger(row?.rowNumber) ||
            row.rowNumber < 1 ||
            rowNumbers.has(row.rowNumber) ||
            !Array.isArray(row.displaySeats) ||
            row.displaySeats.length === 0 ||
            row.displaySeats.length > 10
        ) {
            throw new Error("Invalid seat availability response.");
        }

        rowNumbers.add(row.rowNumber);

        for (const seat of row.displaySeats) {
            validateSeat(seat, row.rowNumber);
            regularSeatCount++;
        }
    }

    for (const seat of data.wheelchairSpaces) {
        validateSeat(seat, 0);
    }

    if (regularSeatCount !== data.capacity) {
        throw new Error("Invalid seat availability response.");
    }

    return data;
}

export function getSelectedSeats(availability) {
    if (!availability) return [];

    return getAllSeats(availability)
        .filter((seat) => seat.status === "selected")
        .map(({ row, number }) => ({ row, number }));
}

export function restoreAvailableSeats(savedSeats, availability) {
    const availableKeys = new Set(
        getAllSeats(availability)
            .filter(
                (seat) =>
                    seat.status !== "occupied" &&
                    seat.status !== "owner",
            )
            .map((seat) => getSeatKey(seat.row, seat.number)),
    );

    const restored = [];

    for (const seat of savedSeats) {
        const key = getSeatKey(seat.row, seat.number);

        if (!availableKeys.has(key)) continue;

        restored.push({
            row: seat.row,
            number: seat.number,
        });

        availableKeys.delete(key);
    }

    return restored;
}

export function formatSeatLabel(seat) {
    return seat.row === 0
        ? `W${seat.number}`
        : String(seat.number);
}

export function formatSeatSummary(seats) {
    if (typeof seats === "string") return seats;
    if (!Array.isArray(seats)) return "";

    const groupedSeats = new Map();

    for (const seat of seats) {
        const numbers = groupedSeats.get(seat.row) || [];
        numbers.push(seat.number);
        groupedSeats.set(seat.row, numbers);
    }

    return [...groupedSeats.entries()]
        .map(([row, numbers]) =>
            row === 0
                ? `Wheelchair spaces ${numbers.map((n) => `W${n}`).join(", ")}`
                : `Row ${row} · Seats ${numbers.join(", ")}`,
        )
        .join(" · ");
}