import { jest } from "@jest/globals";
import { requestBookingExpiration } from "../../services/backendExpirationClient.js";

describe("Booking expiration persistence transport", () => {
    test("sends a bounded request to backend", async () => {
        const request = jest.fn(async () => new Response(JSON.stringify({ heldExpired: 2, reservedExpired: 0, orphanedCheckoutExpired: 0, seatsReleased: 2 }), { status: 200 }));
        const result = await requestBookingExpiration({ limit: 50 }, { request, backendUrl: "http://backend:3001" });
        expect(result.heldExpired).toBe(2);
        expect(request).toHaveBeenCalledTimes(1);
        expect(request.mock.calls[0][0].pathname).toBe("/internal/maintenance/bookings/expire");
        expect(request.mock.calls[0][1].headers).toEqual({ "Content-Type": "application/json" });
    });
    test("reports backend persistence failures", async () => {
        const request = jest.fn(async () => new Response(null, { status: 503 }));
        await expect(requestBookingExpiration({}, { request, backendUrl: "http://backend:3001" }))
            .rejects.toThrow("Backend booking expiration failed (503)");
    });
});
