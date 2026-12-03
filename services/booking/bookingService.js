import app from "./app.js";
import { startBookingExpirationWorker } from "./services/bookingExpirationService.js";

const port = Number(process.env.BOOKING_PORT || 3002);
let stopWorker = async () => {};
const server = app.listen(port, "0.0.0.0", () => {
    console.log(`Booking service running on port ${port}`);
    stopWorker = startBookingExpirationWorker();
});
let closing = false;
function shutdown(signal) {
    if (closing) return;
    closing = true;
    console.log(`${signal} received; closing booking service.`);
    server.close(async error => {
        if (error) console.error("Booking server shutdown failed:", error);
        await stopWorker();
        process.exitCode = error ? 1 : 0;
    });
}
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
