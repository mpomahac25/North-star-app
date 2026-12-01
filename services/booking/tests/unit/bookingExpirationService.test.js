import { jest } from "@jest/globals";
import { runBookingExpirationCycle, startBookingExpirationWorker } from "../../services/bookingExpirationService.js";

describe("Booking-service expiration worker", () => {
    test("requests expiration from the backend and combines totals", async () => {
        const expire = jest.fn(async () => ({ heldExpired: 3, reservedExpired: 0, orphanedCheckoutExpired: 2, seatsReleased: 8 }));
        expect(await runBookingExpirationCycle({ expire, limit: 50 }))
            .toEqual({ heldExpired: 3, reservedExpired: 0, orphanedCheckoutExpired: 2, seatsReleased: 8 });
        expect(expire).toHaveBeenCalledWith({ limit: 50 });
    });
    test("continues processing full batches", async () => {
        const expire = jest.fn().mockResolvedValueOnce({ heldExpired: 2, reservedExpired: 0, orphanedCheckoutExpired: 0, seatsReleased: 2 })
            .mockResolvedValueOnce({ heldExpired: 0, reservedExpired: 1, orphanedCheckoutExpired: 0, seatsReleased: 1 });
        const result = await runBookingExpirationCycle({ expire, limit: 2, maxBatches: 5 });
        expect(result).toEqual({ heldExpired: 2, reservedExpired: 1, orphanedCheckoutExpired: 0, seatsReleased: 3 });
        expect(expire).toHaveBeenCalledTimes(2);
    });
    test("honors the batch cap", async () => {
        const expire = jest.fn(async () => ({ heldExpired: 2, reservedExpired: 0, orphanedCheckoutExpired: 0, seatsReleased: 2 }));
        await runBookingExpirationCycle({ expire, limit: 2, maxBatches: 3 });
        expect(expire).toHaveBeenCalledTimes(3);
    });
    test("propagates backend errors", async () => {
        await expect(runBookingExpirationCycle({ expire: () => { throw new Error("Unavailable"); } }))
            .rejects.toThrow("Unavailable");
    });
    test("runs once immediately and shuts down", async () => {
        const run = jest.fn(async () => ({}));
        const stop = startBookingExpirationWorker({ run, intervalMs: 600000 });
        await stop();
        expect(run).toHaveBeenCalledTimes(1);
    });
});
