import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { createTicketPayload } from "./ticketPayload.js";

const COLORS = {
    bg: "#121212",
    card: "#1e1e24",
    border: "#32363d",
    red: "#e50914",
    gold: "#ffc107",
    text: "#f4f4f4",
    muted: "#afafaf",
};

function formatPrice(cents, currency) {
    return new Intl.NumberFormat("en-IE", { style: "currency", currency }).format(cents / 100);
}

function ticketType(ticket) {
    const base = ticket.type === "child" ? "Child" : "Adult";
    return ticket.discount === "loyalty" ? `${base} (loyalty)` : base;
}

export async function createTicketPdf(bookings) {
    if (!bookings.length) throw new Error("No tickets to generate.");
    const document = new PDFDocument({ size: "A4", margin: 40, autoFirstPage: false });
    const chunks = [];
    const result = new Promise((resolve, reject) => {
        document.on("data", (chunk) => chunks.push(chunk));
        document.on("end", () => resolve(Buffer.concat(chunks)));
        document.on("error", reject);
    });
    try {
        for (const booking of bookings) {
            const payload = createTicketPayload(booking);
            const qr = await QRCode.toBuffer(JSON.stringify(payload), {
                errorCorrectionLevel: "L",
                margin: 4,
                scale: 4,
            });
            document.addPage();
            const left = 40;
            const width = document.page.width - 80;
            const innerLeft = 64;
            const innerWidth = width - 48;

            document.roundedRect(left, 40, width, 760, 12).fill(COLORS.bg);
            document.save();
            document.roundedRect(left, 40, width, 760, 12).clip();
            document.rect(left, 40, width, 10).fill(COLORS.red);
            document.restore();
            document.roundedRect(left, 40, width, 760, 12).stroke(COLORS.border);

            document
                .fillColor(COLORS.gold)
                .font("Helvetica-Bold")
                .fontSize(13)
                .text("RIO THEATERS", innerLeft, 64, { characterSpacing: 2 });
            document
                .fillColor(COLORS.text)
                .font("Helvetica-Bold")
                .fontSize(20)
                .text(booking.movie, innerLeft, 84, { width: innerWidth });
            const lineY = Math.max(116, document.y + 6);
            document
                .moveTo(innerLeft, lineY)
                .lineTo(left + width - 24, lineY)
                .lineWidth(1)
                .stroke(COLORS.gold);

            const boxY = lineY + 12;
            document
                .roundedRect(innerLeft, boxY, innerWidth, 82, 8)
                .fillAndStroke(COLORS.card, COLORS.border);
            document
                .fillColor(COLORS.text)
                .font("Helvetica-Bold")
                .fontSize(11)
                .text(
                    `${booking.theatre}, ${booking.city} | ${booking.room}`,
                    innerLeft + 14,
                    boxY + 12,
                    { width: innerWidth - 28 },
                );
            const showtime = new Intl.DateTimeFormat("en-GB", {
                dateStyle: "full",
                timeStyle: "short",
                timeZone: booking.timezone,
            }).format(new Date(booking.screeningTime));
            document
                .fillColor(COLORS.muted)
                .font("Helvetica")
                .fontSize(10.5)
                .text(showtime, innerLeft + 14, boxY + 32, { width: innerWidth - 28 });
            document
                .fillColor(COLORS.gold)
                .font("Helvetica-Bold")
                .fontSize(10.5)
                .text(
                    `Booking #${booking.bookingId} | ${booking.tickets.length} tickets | ${formatPrice(booking.amountCents, booking.currency)}`,
                    innerLeft + 14,
                    boxY + 52,
                    { width: innerWidth - 28 },
                );

            const dashY = boxY + 98;
            document
                .save()
                .moveTo(innerLeft, dashY)
                .lineTo(left + width - 24, dashY)
                .dash(5, { space: 4 })
                .lineWidth(1)
                .stroke(COLORS.border)
                .restore();

            const qrSize = booking.tickets.length > 60 ? 210 : 185;
            const qrX = (document.page.width - qrSize) / 2;
            const qrY = dashY + 22;
            document
                .roundedRect(qrX - 8, qrY - 8, qrSize + 16, qrSize + 16, 8)
                .fillAndStroke("#ffffff", COLORS.gold);
            document.image(qr, qrX, qrY, { width: qrSize });
            document
                .fillColor(COLORS.gold)
                .font("Helvetica-Bold")
                .fontSize(9)
                .text("SCAN AT ENTRANCE", innerLeft, qrY + qrSize + 14, {
                    width: innerWidth,
                    align: "center",
                });

            const seatsY = qrY + qrSize + 36;
            document
                .fillColor(COLORS.red)
                .font("Helvetica-Bold")
                .fontSize(10)
                .text("SEATS", innerLeft, seatsY);

            if (booking.tickets.length <= 16) {
                booking.tickets.forEach((ticket, index) => {
                    const y = seatsY + 16 + index * 15;
                    const seat =
                        ticket.row === 0
                            ? `Wheelchair  •  Seat W${ticket.number}`
                            : `Row ${ticket.row}  •  Seat ${ticket.number}`;
                    document
                        .fontSize(9.5)
                        .fillColor(COLORS.red)
                        .font("Helvetica-Bold")
                        .text("•  ", innerLeft, y, { continued: true })
                        .fillColor(COLORS.gold)
                        .text(`${seat}   `, { continued: true })
                        .fillColor(COLORS.text)
                        .font("Helvetica")
                        .text(ticketType(ticket));
                });
            } else {
                const rows = new Map();
                for (const ticket of booking.tickets) {
                    if (!rows.has(ticket.row)) rows.set(ticket.row, new Map());
                    const types = rows.get(ticket.row);
                    const type = ticketType(ticket);
                    if (!types.has(type)) types.set(type, []);
                    types.get(type).push(ticket.row === 0 ? `W${ticket.number}` : ticket.number);
                }
                document
                    .fillColor(COLORS.text)
                    .font("Helvetica")
                    .fontSize(9)
                    .text(
                        [...rows]
                            .map(
                                ([row, types]) =>
                                    `${row === 0 ? "Wheelchair" : `Row ${row}`}: ${[...types]
                                        .map(([type, seats]) => `${type} ${seats.join(", ")}`)
                                        .join("; ")}`,
                            )
                            .join("\n"),
                        innerLeft,
                        seatsY + 15,
                        { width: innerWidth },
                    );
            }

            document
                .fillColor(COLORS.muted)
                .font("Helvetica")
                .fontSize(8.5)
                .text(
                    "Present the latest version of this ticket when arriving at the cinema.",
                    innerLeft,
                    774,
                    { width: innerWidth, align: "center", lineBreak: false },
                );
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
