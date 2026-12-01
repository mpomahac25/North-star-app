const SEATS_PER_ROW = 10;

export const MAX_ROOM_CAPACITY = 5000;
export const WHEELCHAIR_CAPACITY = 10;

export function getSeatKey(row, number) {
    return `${row}:${number}`;
}

export function generateSeatRows(capacity) {
    if (
        !Number.isSafeInteger(capacity) ||
        capacity < 1 ||
        capacity > MAX_ROOM_CAPACITY
    ) {
        throw new RangeError("Invalid room capacity.");
    }

    const logicalRowCount = Math.ceil(capacity / SEATS_PER_ROW);

    const rows = [];

    let nextSeatNumber = 1;

    for (let logicalRow = 0; logicalRow < logicalRowCount; logicalRow++) {
        // Skip Row 13.
        const rowNumber =
            logicalRow < 12
                ? logicalRow + 1
                : logicalRow + 2;

        const remainingSeats =
            capacity - logicalRow * SEATS_PER_ROW;

        const seatsInRow = Math.min(
            SEATS_PER_ROW,
            remainingSeats
        );

        const seats = [];

        for (let index = 0; index < seatsInRow; index++) {
            // Skip Seat #13.
            if (nextSeatNumber === 13) {
                nextSeatNumber++;
            }

            seats.push({
                row: rowNumber,
                number: nextSeatNumber,
                isOwner: nextSeatNumber === 1
            });

            nextSeatNumber++;
        }

        // Snake numbering:
        // Row 1: right to left
        // Row 2: left to right
        // Row 3: right to left, etc.
        const displaySeats =
            logicalRow % 2 === 0
                ? [...seats].reverse()
                : seats;

        rows.push({
            rowNumber,
            displaySeats
        });
    }

    // Display the back rows first and Row 1 next to the screen.
    return rows.reverse();
}

export function isValidSeatPosition(seat, capacity) {
    if (
        !Number.isSafeInteger(capacity) ||
        capacity < 1 ||
        capacity > MAX_ROOM_CAPACITY ||
        !Number.isSafeInteger(seat?.row) ||
        !Number.isSafeInteger(seat?.number)
    ) {
        return false;
    }

    // Wheelchair spaces W1-W10.
    if (seat.row === 0) {
        return (
            seat.number >= 1 &&
            seat.number <= WHEELCHAIR_CAPACITY
        );
    }

    // Regular seating.
    if (
        seat.row < 1 ||
        seat.row === 13 ||
        seat.number < 1 ||
        seat.number === 13
    ) {
        return false;
    }

    // Row 13 does not exist.
    const logicalRow =
        seat.row > 13
            ? seat.row - 1
            : seat.row;

    // Seat #13 does not exist.
    const ordinal =
        seat.number > 13
            ? seat.number - 1
            : seat.number;

    return (
        ordinal <= capacity &&
        Math.ceil(ordinal / SEATS_PER_ROW) === logicalRow
    );
}

export function findIsolatedEmptySeats(
    capacity,
    occupiedSeats = [],
    selectedSeats = []
) {
    const blocked = new Set(
        [...occupiedSeats, ...selectedSeats].map(
            seat => getSeatKey(seat.row, seat.number)
        )
    );

    // Seat #1 is permanently reserved for the owner.
    blocked.add(getSeatKey(1, 1));

    const isolated = [];

    for (const { displaySeats } of generateSeatRows(capacity)) {
        for (let i = 0; i < displaySeats.length; i++) {
            const seat = displaySeats[i];
            const key = getSeatKey(seat.row, seat.number);

            if (blocked.has(key)) {
                continue;
            }

            const leftBlocked =
                i === 0 ||
                blocked.has(
                    getSeatKey(
                        displaySeats[i - 1].row,
                        displaySeats[i - 1].number
                    )
                );

            const rightBlocked =
                i === displaySeats.length - 1 ||
                blocked.has(
                    getSeatKey(
                        displaySeats[i + 1].row,
                        displaySeats[i + 1].number
                    )
                );

            if (leftBlocked && rightBlocked) {
                isolated.push({
                    row: seat.row,
                    number: seat.number
                });
            }
        }
    }

    return isolated;
}

export function findNewIsolatedEmptySeats(
    capacity,
    occupiedSeats = [],
    selectedSeats = []
) {
    const existing = new Set(
        findIsolatedEmptySeats(capacity, occupiedSeats).map(
            seat => getSeatKey(seat.row, seat.number)
        )
    );

    return findIsolatedEmptySeats(
        capacity,
        occupiedSeats,
        selectedSeats
    ).filter(
        seat => !existing.has(getSeatKey(seat.row, seat.number))
    );
}

export function suggestSeatBlock(
    capacity,
    occupiedSeats = [],
    ticketCount = 1
) {
    // One contiguous block must fit within a single row.
    if (
        !Number.isSafeInteger(ticketCount) ||
        ticketCount < 1 ||
        ticketCount > SEATS_PER_ROW
    ) {
        return [];
    }

    const blocked = new Set(
        occupiedSeats.map(
            seat => getSeatKey(seat.row, seat.number)
        )
    );

    blocked.add(getSeatKey(1, 1));

    const rows = generateSeatRows(capacity);

    const middleRow = (rows.length + 1) / 2;

    // Prefer rows near the middle of the room.
    const rankedRows = [...rows].sort((a, b) => {
        const aRow =
            a.rowNumber > 13
                ? a.rowNumber - 1
                : a.rowNumber;

        const bRow =
            b.rowNumber > 13
                ? b.rowNumber - 1
                : b.rowNumber;

        return (
            Math.abs(aRow - middleRow) -
            Math.abs(bRow - middleRow) ||
            aRow - bRow
        );
    });

    let fallback = [];

    for (const { displaySeats } of rankedRows) {
        // Generate all possible starting positions.
        const starts = Array.from(
            {
                length: Math.max(
                    0,
                    displaySeats.length - ticketCount + 1
                )
            },
            (_, index) => index
        );

        // Prefer blocks nearest the row center.
        starts.sort((a, b) => {
            const center = (displaySeats.length - 1) / 2;

            const distanceA = Math.abs(
                a + (ticketCount - 1) / 2 - center
            );

            const distanceB = Math.abs(
                b + (ticketCount - 1) / 2 - center
            );

            return distanceA - distanceB || a - b;
        });

        for (const start of starts) {
            const candidates = displaySeats.slice(
                start,
                start + ticketCount
            );

            const unavailable = candidates.some(
                seat => blocked.has(
                    getSeatKey(seat.row, seat.number)
                )
            );

            if (unavailable) {
                continue;
            }

            const block = candidates.map(
                seat => ({
                    row: seat.row,
                    number: seat.number
                })
            );

            // Keep the first valid block as a fallback.
            if (fallback.length === 0) {
                fallback = block;
            }

            // Prefer a block that creates no new isolated seats.
            const isolated = findNewIsolatedEmptySeats(
                capacity,
                occupiedSeats,
                block
            );

            if (isolated.length === 0) {
                return block;
            }
        }
    }

    return fallback;
}

export function generateWheelchairSpaces() {
    return Array.from(
        { length: WHEELCHAIR_CAPACITY },
        (_, index) => ({
            id: `W${index + 1}`,
            row: 0,
            number: index + 1
        })
    );
}