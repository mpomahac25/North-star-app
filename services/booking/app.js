import express from "express";
import { createBookingRouter } from "./routes/bookingRoutes.js";

const app = express();
const SERVICE_IDENTIFIER = "booking";

app.use(express.json());
app.use(createBookingRouter());

app.get("/api/live", (req, res) => {
    res.json({ status: "alive", service: SERVICE_IDENTIFIER });
});

app.get("/api/health", (req, res) => {
    res.json({ status: "ok", service: SERVICE_IDENTIFIER });
});

export default app;
