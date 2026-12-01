const SEATS_PER_ROW = 10;
const MAX_ROOM_CAPACITY = 5000;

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