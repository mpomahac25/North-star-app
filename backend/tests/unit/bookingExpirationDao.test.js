import { jest } from "@jest/globals";
import { expireInactiveBookings } from "../../dao/booking/bookingWriteDao.js";

const NOW = new Date("2026-11-27T10:00:00Z");

describe("Booking expiration DAO", () => {
    test("expires eligible bookings and releases seats", async () => {
        const database = {
            query: jest.fn(async () => ({ rows: [{
                held_expired: 3,
                reserved_expired: 0,
                checkout_expired: 2,
                seats_released: 8
            }] }))
        };

        const result = await expireInactiveBookings({ limit: 50, now: NOW }, database);
        expect(result).toEqual({ heldExpired: 3, reservedExpired: 0, orphanedCheckoutExpired: 2, seatsReleased: 8 });
        const [sql, values] = database.query.mock.calls[0];
        expect(sql).toContain("FOR UPDATE OF o SKIP LOCKED");
        expect(sql).toContain("NOT EXISTS");
        expect(sql).toContain("FROM payment_attempts p");
        expect(sql).toContain("UPDATE orders o");
        expect(sql).toContain("UPDATE reservations r");
        expect(values).toEqual([NOW, 50]);
    });

    test("rejects invalid batch limits", async () => {
        const database = { query: jest.fn() };
        await expect(expireInactiveBookings({ limit: 0 }, database)).rejects.toThrow(RangeError);
        await expect(expireInactiveBookings({ limit: 501 }, database)).rejects.toThrow(RangeError);
        expect(database.query).not.toHaveBeenCalled();
    });
});
