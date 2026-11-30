import app from "./app.js";
import { pool } from "./db/pool.js";
import { startPaymentReconciliationWorker } from "./services/paymentReconciliationService.js";
import { startBookingExpirationWorker } from "./services/bookingExpirationService.js";

const port = Number(process.env.BACKEND_PORT || 3001);

let stopReconciliation = async () => {};
let stopBookingExpiration = async () => {};

const server = app.listen(port, "0.0.0.0", () => {
    console.log(`Backend running on port ${port}`);
    stopReconciliation = startPaymentReconciliationWorker();
    stopBookingExpiration = startBookingExpirationWorker();
});

let isShuttingDown = false;
const shutdown = (signal) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`${signal} received; closing backend and PostgreSQL pool.`);

    server.close(async (error) => {
        if (error) console.error("Error while closing backend server:", error);

        await Promise.all([stopReconciliation(), stopBookingExpiration()]);
        await pool.end();
        process.exitCode = error ? 1 : 0;
    });
};

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
