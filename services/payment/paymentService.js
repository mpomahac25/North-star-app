import app from "./app.js";
import { startPaymentReconciliationWorker } from "./services/paymentReconciliationService.js";

const port = Number(process.env.PAYMENT_PORT || 3004);

let stopWorker = async () => {};
const server = app.listen(port, "0.0.0.0", () => {
    console.log(`Payment service running on port ${port}`);
    stopWorker = startPaymentReconciliationWorker();
});
let closing = false;
function shutdown(signal) {
    if (closing) return;
    closing = true;
    console.log(`${signal} received; closing payment service.`);
    server.close(async error => {
        if (error) console.error("Payment server shutdown failed:", error);
        await stopWorker();
        process.exitCode = error ? 1 : 0;
    });
}
process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
