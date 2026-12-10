import { createTicketPayload, isValidTicketPayload } from "../../services/ticket/ticketPayload.js";
import { createTicketPdf } from "../../services/ticket/ticketPdfService.js";
import QRCode from "qrcode";

const booking = {
    bookingId: 1, screeningId: 2, movie: "Example", theatre: "Rio", city: "Oulu",
    room: "Room 1", timezone: "Europe/Helsinki", screeningTime: "2030-01-01T18:00:00Z",
    validationToken: "a".repeat(64), amountCents: 1500, currency: "eur",
    tickets: [{ row: 1, number: 2, type: "adult" }, { row: 0, number: 1, type: "child" }]
};

test("creates a versioned QR payload and validates the current booking", () => {
    const payload = JSON.parse(JSON.stringify(createTicketPayload(booking)));
    expect(payload.seats).toEqual([{ row: 1, adult: [2], child: [] }, { row: 0, adult: [], child: [1] }]);
    expect(isValidTicketPayload(payload, booking)).toBe(true);
    expect(isValidTicketPayload({ ...payload, movie: "Another film" }, booking)).toBe(false);
    expect(isValidTicketPayload(payload, { ...booking, validationToken: "b".repeat(64) })).toBe(false);
    expect(isValidTicketPayload({ ...payload, validationToken: "bad" }, booking)).toBe(false);
    expect(isValidTicketPayload(null, booking)).toBe(false);
});

test("does not issue empty or tokenless tickets", () => {
    expect(() => createTicketPayload({ ...booking, tickets: [] })).toThrow();
    expect(() => createTicketPayload({ ...booking, validationToken: null })).toThrow();
});

test("a full 210-seat screening fits in one QR code", () => {
    const tickets = Array.from({ length: 210 }, (_, index) => ({
        row: Math.floor(index / 10), number: index < 10 ? index + 1 : index - 9,
        type: index % 2 ? "adult" : "child"
    }));
    const payload = createTicketPayload({ ...booking, tickets });
    expect(() => QRCode.create(JSON.stringify(payload), { errorCorrectionLevel: "L" })).not.toThrow();
});

test("generates an in-memory PDF for multiple screenings", async () => {
    const pdf = await createTicketPdf([booking, { ...booking, bookingId: 2 }]);
    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.toString("latin1")).toMatch(/\/Count 2\b/);
});
