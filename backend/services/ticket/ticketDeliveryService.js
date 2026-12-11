import {
    initializeHistoricalTickets, queueNewConfirmedGroups, claimDueDelivery,
    findConfirmedGroup, readGroupBookings, isCurrentClaim, finishDelivery
} from "../../dao/ticket/ticketDao.js";
import { createTicketPdf } from "./ticketPdfService.js";
import { sendTicketEmail } from "../email/emailTemplates.js";
import { isValidEmail } from "../email/emailService.js";
import { getTicketRecipient } from "./ticketService.js";

const RETRY_DELAYS_SECONDS = [5, 15, 30, 60];

export function retryDecision(attempt, error) {
    const retry = attempt < 5 && error.retryable !== false;
    return { retry, delay: retry ? RETRY_DELAYS_SECONDS[attempt - 1] : 0 };
}

export async function processTicketDelivery(job, {
    findGroup = findConfirmedGroup, readBookings = readGroupBookings,
    current = isCurrentClaim, finish = finishDelivery,
    render = createTicketPdf, send = sendTicketEmail
} = {}) {
    let recipient;
    let outcome;
    try {
        const group = await findGroup({ paymentGroupId: job.payment_group_id });
        if (!group) {
            const error = new Error("The payment is no longer confirmed.");
            error.retryable = false;
            throw error;
        }
        const bookings = await readBookings(group.id);
        recipient = getTicketRecipient(bookings, job.guest_email_override);
        if (!isValidEmail(recipient)) {
            const error = new Error("The recipient email is invalid.");
            error.retryable = false;
            throw error;
        }
        const pdf = await render(bookings);
        if (await current(job)) {
            await send({ to: recipient, groupId: group.id, pdf });
            outcome = { success: true, retry: false, recipient };
        } else {
            outcome = { success: false, retry: false, recipient };
        }
    } catch (error) {
        const { retry, delay } = retryDecision(job.attempts, error);
        outcome = { success: false, retry, delay, error: error.publicCode || "TICKET_DELIVERY_FAILED", recipient };
    }
    // Do not turn a database failure after a successful Gmail response into
    // another immediate send. The persisted lease handles crash recovery.
    await finish(job, outcome);
}

export function startTicketDeliveryWorker({
    initialize = initializeHistoricalTickets, queue = queueNewConfirmedGroups,
    claim = claimDueDelivery, process = processTicketDelivery,
    intervalMs = 1000, logger = console
} = {}) {
    let initialized = false;
    let stopped = false;
    let running = null;
    let timer;

    async function tick() {
        if (!initialized) {
            await initialize();
            initialized = true;
        }
        await queue();
        // Limit the work per iteration. No two ticks in this process overlap.
        for (let i = 0; i < 10 && !stopped; i += 1) {
            const job = await claim();
            if (!job) break;
            await process(job);
        }
    }

    function schedule() {
        if (stopped) return;
        running = tick().catch(error => logger.error("Ticket delivery worker failed:", error.message))
            .finally(() => {
                running = null;
                if (!stopped) timer = setTimeout(schedule, intervalMs);
            });
    }
    schedule();
    return async () => {
        stopped = true;
        clearTimeout(timer);
        await running;
    };
}
