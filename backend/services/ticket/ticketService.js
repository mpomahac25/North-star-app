import { createHash } from "node:crypto";
import { withBookingTransaction } from "../../dao/booking/bookingWriteDao.js";
import {
    findConfirmedGroup, readGroupBookings, lockDelivery, requestDelivery
} from "../../dao/ticket/ticketDao.js";
import { isValidEmail } from "../email/emailService.js";
import { isValidTicketPayload, tokensEqual } from "./ticketPayload.js";
import { createTicketPdf } from "./ticketPdfService.js";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MAX_BOOKING_ID = 2147483647;
export const RESEND_COOLDOWN_MS = 60000;

export class TicketError extends Error {
    constructor(status, code, message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

function validBookingId(id) {
    return Number.isSafeInteger(id) && id > 0 && id <= MAX_BOOKING_ID;
}

export function normalizeTicketRequest(input) {
    const { paymentGroupId, bookingId, bookings, email } = input ?? {};
    if ((paymentGroupId === undefined) === (bookingId === undefined) ||
        (paymentGroupId !== undefined && (typeof paymentGroupId !== "string" || !UUID.test(paymentGroupId))) ||
        (bookingId !== undefined && !validBookingId(bookingId))) {
        throw new TicketError(400, "INVALID_TICKET_REQUEST", "Provide a valid payment or booking reference.");
    }
    if (bookings !== undefined && (!Array.isArray(bookings) || !bookings.length || bookings.length > 20 ||
        bookings.some(ref => !validBookingId(ref?.bookingId) || typeof ref.bookingAccessToken !== "string" ||
            !/^[A-Za-z0-9_-]{43}$/.test(ref.bookingAccessToken)) ||
        new Set(bookings.map(ref => ref.bookingId)).size !== bookings.length)) {
        throw new TicketError(400, "INVALID_TICKET_REQUEST", "Invalid booking access credentials.");
    }
    if (email !== undefined && !isValidEmail(typeof email === "string" ? email.trim() : email)) {
        throw new TicketError(400, "INVALID_EMAIL", "Enter a valid email address.");
    }
    return { paymentGroupId, bookingId, bookings: bookings ?? [], email: email?.trim() };
}

export function authorizeTicketBookings(bookings, references, customer) {
    if (!bookings.length) return false;
    if (bookings.every(booking => booking.userId !== null)) {
        return Boolean(customer && bookings.every(booking => booking.userId === customer.id));
    }
    if (!bookings.every(booking => booking.userId === null)) return false;
    const tokens = new Map(references.map(ref => [ref.bookingId, ref.bookingAccessToken]));
    return bookings.every(booking => {
        const token = tokens.get(booking.bookingId);
        return typeof token === "string" && tokensEqual(
            createHash("sha256").update(token).digest("hex"), booking.guestAccessTokenHash
        );
    });
}

export function getTicketRecipient(bookings, override) {
    if (!bookings.length) throw new Error("No bookings for delivery.");
    const first = bookings[0];
    if (first.userId !== null) {
        if (!first.emailVerified || !bookings.every(booking => booking.userId === first.userId)) {
            throw new TicketError(409, "TICKET_RECIPIENT_INVALID", "The account email cannot be used.");
        }
        return first.accountEmail;
    }
    if (!bookings.every(booking => booking.userId === null && booking.guestEmail === first.guestEmail)) {
        throw new TicketError(409, "TICKET_RECIPIENT_INVALID", "The checkout email cannot be determined.");
    }
    return override || first.guestEmail;
}

export function publicDeliveryStatus(group, bookings, now = Date.now()) {
    const status = group.delivery_status ?? "pending";
    const cooldown = group.last_manual_request_at
        ? new Date(group.last_manual_request_at).getTime() + RESEND_COOLDOWN_MS : 0;
    return {
        paymentGroupId: group.id,
        status,
        ready: Boolean(group.revision && bookings.every(booking => booking.validationToken)),
        attempts: group.attempts ?? 0,
        recipient: group.recipient_email ?? getTicketRecipient(bookings, group.guest_email_override),
        canChangeEmail: bookings.every(booking => booking.userId === null) && status === "failed",
        retryAfter: Math.max(0, Math.ceil((cooldown - now) / 1000)),
        sentAt: group.sent_at ?? null
    };
}

export function createTicketService({
    findGroup = findConfirmedGroup, readBookings = readGroupBookings,
    transaction = withBookingTransaction, lock = lockDelivery,
    enqueue = requestDelivery, render = createTicketPdf, now = Date.now
} = {}) {
    async function readAuthorized(input, customer, database) {
        const group = await findGroup(input, database);
        if (!group) throw new TicketError(404, "TICKETS_NOT_FOUND", "Confirmed tickets were not found.");
        const bookings = await readBookings(group.id, database);
        if (!authorizeTicketBookings(bookings, input.bookings, customer)) {
            throw new TicketError(403, "TICKET_ACCESS_DENIED", "You cannot access these tickets.");
        }
        return { group, bookings };
    }

    return {
        async status(input, customer) {
            const { group, bookings } = await readAuthorized(input, customer);
            return publicDeliveryStatus(group, bookings, now());
        },
        async download(input, customer) {
            const { group, bookings } = await transaction(async client => {
                // A repeatable snapshot keeps the entire multi-screening PDF
                // internally consistent even during a simultaneous seat change.
                await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
                return readAuthorized(input, customer, client);
            });
            if (!group.revision || bookings.some(booking => !booking.validationToken)) {
                throw new TicketError(409, "TICKETS_PREPARING", "Your tickets are still being prepared.");
            }
            return { groupId: group.id, pdf: await render(bookings) };
        },
        async resend(input, customer) {
            return transaction(async client => {
                const { group, bookings } = await readAuthorized(input, customer, client);
                const delivery = await lock(group.id, client);
                if (!delivery) throw new TicketError(409, "TICKETS_PREPARING", "Your tickets are still being prepared.");
                const guest = bookings.every(booking => booking.userId === null);
                if (input.email !== undefined && (!guest || delivery.status !== "failed")) {
                    throw new TicketError(409, "EMAIL_CHANGE_NOT_ALLOWED", "The recipient can only be changed after a guest email delivery fails.");
                }
                const current = { ...group, ...delivery, delivery_status: delivery.status };
                if (["pending", "sending"].includes(delivery.status)) {
                    return publicDeliveryStatus(current, bookings, now());
                }
                const status = publicDeliveryStatus(current, bookings, now());
                if (status.retryAfter > 0) {
                    throw new TicketError(429, "TICKET_RESEND_COOLDOWN", `Please wait ${status.retryAfter} seconds before resending.`);
                }
                const next = await enqueue(group.id, input.email, client);
                return publicDeliveryStatus({ ...group, ...next, delivery_status: next.status }, bookings, now());
            });
        },
        async validate(payload) {
            if (!validBookingId(payload?.bookingId)) return false;
            const group = await findGroup({ bookingId: payload.bookingId });
            if (!group) return false;
            const bookings = await readBookings(group.id);
            return isValidTicketPayload(payload, bookings.find(booking => booking.bookingId === payload.bookingId));
        }
    };
}
