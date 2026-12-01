// Booking microservice controls expiration scheduling and batching;
// backend executes the existing atomic PostgreSQL updates.
import { requestBookingExpiration } from "./backendExpirationClient.js";

export async function runBookingExpirationCycle({
    expire = requestBookingExpiration,
    limit = 50,
    maxBatches = 10
} = {}) {
    const totals = { heldExpired: 0, reservedExpired: 0, orphanedCheckoutExpired: 0, seatsReleased: 0 };
    for (let batch = 0; batch < maxBatches; batch++) {
        const result = await expire({ limit });
        totals.heldExpired += result.heldExpired;
        totals.reservedExpired += result.reservedExpired;
        totals.orphanedCheckoutExpired += result.orphanedCheckoutExpired;
        totals.seatsReleased += result.seatsReleased;
        if (result.heldExpired + result.reservedExpired + result.orphanedCheckoutExpired < limit) break;
    }
    return totals;
}

export function startBookingExpirationWorker({
    intervalMs = 30000, run = runBookingExpirationCycle, logger = console
} = {}) {
    let running = false;
    let stopped = false;
    let activeRun = Promise.resolve();
    function tick() {
        if (running || stopped) return;
        running = true;
        activeRun = Promise.resolve().then(() => run())
            .catch(error => logger.error("Booking expiration cycle failed:", error))
            .finally(() => { running = false; });
    }
    const timer = setInterval(tick, intervalMs);
    timer.unref?.();
    tick();
    return async () => {
        stopped = true;
        clearInterval(timer);
        await activeRun;
    };
}
