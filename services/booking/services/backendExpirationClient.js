// Booking service requests DB expiration operations from the backend.
export async function requestBookingExpiration({ limit = 50 } = {}, {
    request = fetch,
    backendUrl = process.env.BACKEND_URL ||
        (process.env.NODE_ENV === "production" ? "http://backend:3001" : "http://localhost:3001")
} = {}) {
    const response = await request(new URL("/internal/maintenance/bookings/expire", backendUrl), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit }),
        signal: AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error(`Backend booking expiration failed (${response.status}).`);
    const result = await response.json();
    for (const key of ["heldExpired", "reservedExpired", "orphanedCheckoutExpired", "seatsReleased"]) {
        if (!Number.isSafeInteger(result?.[key]) || result[key] < 0) {
            throw new Error("Invalid booking expiration response.");
        }
    }
    return result;
}
