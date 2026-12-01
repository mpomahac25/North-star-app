import { expireInactiveBookings } from "../dao/booking/bookingWriteDao.js";

export async function runBookingExpirationCycle({
    expire = expireInactiveBookings,
    now = () => new Date(),
    limit = 50,
    maxBatches = 10
} = {}) {
    const currentTime = new Date(now());
    const totals = { heldExpired: 0, reservedExpired: 0, orphanedCheckoutExpired: 0, seatsReleased: 0 };

    for (let batch = 0; batch < maxBatches; batch++) {
        const result = await expire({ limit, now: currentTime });

        totals.heldExpired += result.heldExpired;
        totals.reservedExpired += result.reservedExpired;
        totals.orphanedCheckoutExpired += result.orphanedCheckoutExpired;
        totals.seatsReleased += result.seatsReleased;

        if (result.heldExpired + result.reservedExpired + result.orphanedCheckoutExpired < limit) {
            break;
        }
    }

    return totals;
}

export function startBookingExpirationWorker({
    intervalMs = 30000,
    run = runBookingExpirationCycle,
    logger = console
} = {}) {
    let running = false;
    let stopped = false;
    let activeRun = Promise.resolve();

    function tick() {
        if (running || stopped) return;

        running = true;

        activeRun = Promise.resolve()
            .then(() => run())
            .catch(error => logger.error("Booking expiration cycle failed:", error))
            .finally(() => { running = false; });
    }

    const timer = setInterval(tick, intervalMs);
    timer.unref?.();
    tick();

    return async function stop() {
        stopped = true;
        clearInterval(timer);
        await activeRun;
    };
}
