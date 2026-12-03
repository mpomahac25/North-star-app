// Payment service asks the backend to read/write PostgreSQL. Never connects to DB.
function config(options) {
    return {
        backendUrl: options.backendUrl || process.env.BACKEND_URL ||
            (process.env.NODE_ENV === "production" ? "http://backend:3001" : "http://localhost:3001")
    };
}

export async function callBackendReconciliation(action, payload = {}, options = {}) {
    const { backendUrl } = config(options);
    if (!["work", "apply", "synchronize", "finalize"].includes(action)) {
        throw new Error("Unknown reconciliation persistence operation.");
    }
    const request = options.request ?? fetch;
    const response = await request(new URL(`/internal/maintenance/payments/${action}`, backendUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error(`Backend payment persistence failed (${response.status}).`);
    const result = await response.json();
    if (action === "work" && (!Array.isArray(result?.duePayments) || !Array.isArray(result?.pendingBookings))) {
        throw new Error("Invalid payment reconciliation work response.");
    }
    if (action === "apply" && typeof result?.applied !== "boolean") throw new Error("Invalid reconciliation update response.");
    if (action === "synchronize" && typeof result?.synchronized !== "boolean") throw new Error("Invalid booking synchronization response.");
    return result;
}
