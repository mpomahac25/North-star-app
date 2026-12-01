import { jest } from "@jest/globals";
import {
    runBookingExpirationCycle,
    startBookingExpirationWorker
} from "../../services/bookingExpirationService.js";

const NOW = new Date("2026-11-27T10:00:00Z");

describe("Booking expiration", () => {
    test("expires eligible bookings", async () => {
        const expire = jest.fn(async () => ({
            heldExpired: 3,
            reservedExpired: 0,
            orphanedCheckoutExpired: 2,
            seatsReleased: 8
        }));

        const result = await runBookingExpirationCycle({
            expire,
            now: () => NOW,
            limit: 50
        });

        expect(result).toEqual({
            heldExpired: 3,
            reservedExpired: 0,
            orphanedCheckoutExpired: 2,
            seatsReleased: 8
        });

        expect(expire).toHaveBeenCalledWith({ limit: 50, now: NOW });
        expect(expire).toHaveBeenCalledTimes(1);
    });

    test("continues processing while batches are full", async () => {
        const expire = jest.fn()
            .mockResolvedValueOnce({
                heldExpired: 2,
                reservedExpired: 0,
                orphanedCheckoutExpired: 0,
                seatsReleased: 2
            })
            .mockResolvedValueOnce({
                heldExpired: 0,
                reservedExpired: 1,
                orphanedCheckoutExpired: 0,
                seatsReleased: 1
            });

        const result = await runBookingExpirationCycle({
            expire,
            now: () => NOW,
            limit: 2,
            maxBatches: 5
        });

        expect(result).toEqual({
            heldExpired: 2,
            reservedExpired: 1,
            orphanedCheckoutExpired: 0,
            seatsReleased: 3
        });

        expect(expire).toHaveBeenCalledTimes(2);
    });

    test("respects the maximum number of batches", async () => {
        const expire = jest.fn(async () => ({
            heldExpired: 2,
            reservedExpired: 0,
            orphanedCheckoutExpired: 0,
            seatsReleased: 2
        }));

        await runBookingExpirationCycle({
            expire,
            now: () => NOW,
            limit: 2,
            maxBatches: 3
        });

        expect(expire).toHaveBeenCalledTimes(3);
    });

    test("propagates database errors", async () => {
        const expire = jest.fn(async () => { throw new Error("Database unavailable"); });
        await expect(runBookingExpirationCycle({ expire, now: () => NOW })).rejects.toThrow("Database unavailable");
    });

    test("runs immediately and stops gracefully", async () => {
        const run = jest.fn(async () => ({
            heldExpired: 0,
            reservedExpired: 0,
            orphanedCheckoutExpired: 0,
            seatsReleased: 0
        }));

        const stop = startBookingExpirationWorker({
            run,
            intervalMs: 600000
        });

        await stop();

        expect(run).toHaveBeenCalledTimes(1);
    });
});
