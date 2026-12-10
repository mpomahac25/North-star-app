import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { createTicketPayload } from "./ticketPayload.js";

function formatPrice(cents, currency) {
    return new Intl.NumberFormat("en-IE", { style: "currency", currency }).format(cents / 100);
}

export async function createTicketPdf(bookings) {
    if (!bookings.length) throw new Error("No tickets to generate.");
    const document = new PDFDocument({ size: "A4", margin: 40, autoFirstPage: false });
    const chunks = [];
    const result = new Promise((resolve, reject) => {
        document.on("data", chunk => chunks.push(chunk));
        document.on("end", () => resolve(Buffer.concat(chunks)));
        document.on("error", reject);
    });
    try {
        for (const booking of bookings) {
            const payload = createTicketPayload(booking);
            const qr = await QRCode.toBuffer(JSON.stringify(payload), {
                errorCorrectionLevel: "L", margin: 4, scale: 4
            });
            document.addPage();
            document.fillColor("#202020").font("Helvetica-Bold").fontSize(23).text("Rio Theaters");
            document.moveDown(0.5).fontSize(16).text(booking.movie);
            document.font("Helvetica").fontSize(11).moveDown(0.5);
            document.text(`${booking.theatre}, ${booking.city} | ${booking.room}`);
            document.text(new Intl.DateTimeFormat("en-GB", {
                dateStyle: "full", timeStyle: "short", timeZone: booking.timezone
            }).format(new Date(booking.screeningTime)));
            document.text(`Booking #${booking.bookingId} | ${booking.tickets.length} tickets | ${formatPrice(booking.amountCents, booking.currency)}`);
            document.moveDown(0.5);
            const qrSize = booking.tickets.length > 60 ? 300 : 230;
            const qrTop = document.y;
            document.image(qr, (document.page.width - qrSize) / 2, qrTop, { width: qrSize });
            document.y = qrTop + qrSize + 12;
            // One line per row keeps even large bookings readable on one page.
            const rows = new Map();
            for (const ticket of booking.tickets) {
                if (!rows.has(ticket.row)) rows.set(ticket.row, new Map());
                const types = rows.get(ticket.row);
                const type = `${ticket.type === "child" ? "Child" : "Adult"}${ticket.discount === "loyalty" ? " (loyalty)" : ""}`;
                if (!types.has(type)) types.set(type, []);
                types.get(type).push(ticket.row === 0 ? `W${ticket.number}` : ticket.number);
            }
            document.fontSize(10).text([...rows].map(([row, types]) =>
                `${row === 0 ? "Wheelchair" : `Row ${row}`}: ${[...types].map(([type, seats]) =>
                    `${type} ${seats.join(", ")}`).join("; ")}`
            ).join("\n"));
            document.moveDown(0.4).fontSize(9).text("Present the latest version of this ticket when arriving at the cinema.");
        }
        document.end();
    } catch (error) {
        document.destroy();
        // Observe the stream promise even if QR generation fails first.
        void result.catch(() => {});
        throw error;
    }
    return result;
}
