import { jest } from "@jest/globals";
import { callBackendReconciliation } from "../../services/backendReconciliationClient.js";

describe("Payment-to-backend persistence API", () => {
    test("fetches pending payment work over the internal network", async () => {
        const request = jest.fn(async () => new Response(JSON.stringify({ duePayments: [], pendingBookings: [] }), { status: 200 }));
        const result = await callBackendReconciliation("work", { limit: 25 }, { request, backendUrl: "http://backend:3001" });
        expect(result).toEqual({ duePayments: [], pendingBookings: [] });
        expect(request.mock.calls[0][0].pathname).toBe("/internal/maintenance/payments/work");
        expect(request.mock.calls[0][1].headers).toEqual({ "Content-Type": "application/json" });
    });
    test("rejects unknown internal persistence operations", async () => {
        const request = jest.fn();
        await expect(callBackendReconciliation("unknown", {}, { request }))
            .rejects.toThrow("Unknown reconciliation persistence operation.");
        expect(request).not.toHaveBeenCalled();
    });
});
