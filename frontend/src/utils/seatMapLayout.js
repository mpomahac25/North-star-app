// Pure helpers for Rio Cinema SVG seat map layout and isolated-seat rules

export const WHEELCHAIR_CAPACITY = 10;

export function getSeatKey(row, number) {
    return `${row}:${number}`;
}

export function resolveRoomCapacity(screening) {
    if (Number.isSafeInteger(screening?.capacity) && screening.capacity > 0) {
        return screening.capacity >= 200 ? 200 : 100;
    }

    const roomLabel = String(screening?.roomName || "");
    if (/room\s*2|large|200/i.test(roomLabel)) {
        return 200;
    }

    return 100;
}

// Builds rows from Row 1 (nearest the screen) up to Row 10 or Row 21, skipping Row 13 and Seat 13.
// Snake pattern: Row 1 runs right-to-left (10..1) so Seat #1 sits at the bottom-right corner near the screen.
export function generateSeatRows(capacity = 100) {
    const totalLogicalRows = capacity === 200 ? 20 : 10;
    const seatsPerRow = 10;
    const rowsFromFront = [];
    let nextSeatNumber = 1;

    for (let logicalIndex = 0; logicalIndex < totalLogicalRows; logicalIndex += 1) {
        const rowNumber = logicalIndex < 12 ? logicalIndex + 1 : logicalIndex + 2;
        const rowSeats = [];

        for (let seatIndex = 0; seatIndex < seatsPerRow; seatIndex += 1) {
            if (nextSeatNumber === 13) {
                nextSeatNumber += 1;
            }

            const seatNumber = nextSeatNumber;
            nextSeatNumber += 1;

            rowSeats.push({
                row: rowNumber,
                number: seatNumber,
                isOwner: rowNumber === 1 && seatNumber === 1,
            });
        }

        const displaySeats = logicalIndex % 2 === 0 ? [...rowSeats].reverse() : rowSeats;

        rowsFromFront.push({
            rowNumber,
            displaySeats,
        });
    }

    // Reverse row order so the back entrance sits at the top and Row 1 sits at the bottom near the screen
    return [...rowsFromFront].reverse();
}

// Builds the 10 accessible wheelchair spaces (row 0, W1..W10) located at the front in front of Row 1
export function generateWheelchairSpaces(count = WHEELCHAIR_CAPACITY) {
    const spaces = [];
    for (let number = 1; number <= count; number += 1) {
        spaces.push({
            row: 0,
            number,
            label: `W${number}`,
            isWheelchair: true,
        });
    }
    return spaces;
}

export function evaluateWheelchairSpaces(spaces, occupiedSet, selectedSet) {
    return spaces.map((space) => {
        const key = getSeatKey(space.row, space.number);
        let status = "available";
        if (occupiedSet.has(key)) {
            status = "occupied";
        } else if (selectedSet.has(key)) {
            status = "selected";
        }
        return {
            ...space,
            status,
        };
    });
}

// Computes visual status for every seat in a row
export function evaluateRowSeatStates(displaySeats, occupiedSet, selectedSet) {
    const baseStates = displaySeats.map((seat) => {
        const key = getSeatKey(seat.row, seat.number);
        if (seat.isOwner) return "owner";
        if (occupiedSet.has(key)) return "occupied";
        if (selectedSet.has(key)) return "selected";
        return "available";
    });

    const isTaken = (index) => {
        if (index < 0 || index >= baseStates.length) {
            return true;
        }
        return baseStates[index] !== "available";
    };

    return displaySeats.map((seat, index) => {
        const base = baseStates[index];
        if (base !== "available") {
            return { ...seat, status: base };
        }

        const alreadyIsolated = isTaken(index - 1) && isTaken(index + 1);
        const wouldIsolateLeft = !isTaken(index - 1) && isTaken(index - 2);
        const wouldIsolateRight = !isTaken(index + 1) && isTaken(index + 2);

        return {
            ...seat,
            status:
                alreadyIsolated || wouldIsolateLeft || wouldIsolateRight
                    ? "isolated-warning"
                    : "available",
        };
    });
}

function collectIsolatedSeats(rows, takenSet) {
    const isolated = [];

    for (const row of rows) {
        const states = row.displaySeats.map((seat) => {
            const key = getSeatKey(seat.row, seat.number);
            if (seat.isOwner || takenSet.has(key)) {
                return "taken";
            }
            return "free";
        });

        for (let i = 0; i < states.length; i += 1) {
            if (states[i] === "free") {
                const leftTaken = i === 0 || states[i - 1] === "taken";
                const rightTaken = i === states.length - 1 || states[i + 1] === "taken";
                if (leftTaken && rightTaken) {
                    isolated.push({
                        row: row.displaySeats[i].row,
                        number: row.displaySeats[i].number,
                    });
                }
            }
        }
    }

    return isolated;
}

// Returns only NEW single empty seats isolated by the user's current selection
export function findNewIsolatedEmptySeats(rows, occupiedSet, selectedSet) {
    if (!selectedSet || selectedSet.size === 0) {
        return [];
    }

    const baselineKeys = new Set(
        collectIsolatedSeats(rows, occupiedSet).map((seat) => getSeatKey(seat.row, seat.number)),
    );

    const combinedTaken = new Set([...occupiedSet, ...selectedSet]);

    return collectIsolatedSeats(rows, combinedTaken).filter(
        (seat) => !baselineKeys.has(getSeatKey(seat.row, seat.number)),
    );
}

// Checks whether the current selection creates any new isolated empty seat
export function hasIsolatedEmptySeats(rows, occupiedSet, selectedSet) {
    return findNewIsolatedEmptySeats(rows, occupiedSet, selectedSet).length > 0;
}

// Suggests a contiguous block of available seats near the center rows
export function suggestSeatBlock(rows, occupiedSet, ticketCount) {
    const count = Math.max(1, Math.min(10, Number(ticketCount) || 1));
    const orderedRows = [...rows].sort((a, b) => {
        const targetRow = 5;
        return Math.abs(a.rowNumber - targetRow) - Math.abs(b.rowNumber - targetRow);
    });

    let fallbackBlock = null;

    for (const row of orderedRows) {
        const seats = row.displaySeats;
        const isFree = (idx) => {
            if (idx < 0 || idx >= seats.length) return false;
            const seat = seats[idx];
            return !seat.isOwner && !occupiedSet.has(getSeatKey(seat.row, seat.number));
        };

        // Prefer middle columns first
        const candidateStarts = [3, 4, 2, 5, 1, 6, 0, 7, 8, 9].filter(
            (start) => start + count <= seats.length,
        );

        for (const start of candidateStarts) {
            let allFree = true;
            for (let offset = 0; offset < count; offset += 1) {
                if (!isFree(start + offset)) {
                    allFree = false;
                    break;
                }
            }

            if (!allFree) continue;

            const block = seats
                .slice(start, start + count)
                .map((seat) => ({ row: seat.row, number: seat.number }));

            if (!fallbackBlock) {
                fallbackBlock = block;
            }

            // Check if this block avoids leaving a 1-seat gap on either side
            const leavesLeftGap = isFree(start - 1) && !isFree(start - 2);
            const leavesRightGap = isFree(start + count) && !isFree(start + count + 1);

            if (!leavesLeftGap && !leavesRightGap) {
                return block;
            }
        }
    }

    return fallbackBlock || [];
}
