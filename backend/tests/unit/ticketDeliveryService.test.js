import { jest } from "@jest/globals";
import { retryDecision, processTicketDelivery } from "../../services/ticket/ticketDeliveryService.js";
import { authorizeTicketBookings, normalizeTicketRequest, createTicketService } from "../../services/ticket/ticketService.js";
import { createHash } from "node:crypto";

const groupId = "550e8400-e29b-41d4-a716-446655440000";
const token = "A".repeat(43);
const refs = [{ bookingId: 1, bookingAccessToken: token }];
const booking = { bookingId: 1, userId: null, guestEmail: "guest@example.test", validationToken: "b".repeat(64),
    guestAccessTokenHash: createHash("sha256").update(token).digest("hex") };
const job = { payment_group_id: groupId, attempts: 1 };

function dependencies() {
    return {
        findGroup: jest.fn(async () => ({ id: groupId })), readBookings: jest.fn(async () => [booking]),
        current: jest.fn(async () => true), finish: jest.fn(async () => {}),
        render: jest.fn(async () => Buffer.from("pdf")), send: jest.fn(async () => {})
    };
}

test("every group booking requires ownership or its guest token", () => {
    expect(authorizeTicketBookings([booking], refs, null)).toBe(true);
    expect(authorizeTicketBookings([booking, { ...booking, bookingId: 2 }], refs, null)).toBe(false);
    expect(authorizeTicketBookings([booking], [{ ...refs[0], bookingAccessToken: "B".repeat(43) }], null)).toBe(false);
    expect(authorizeTicketBookings([{ ...booking, userId: 7 }], [], { id: 7 })).toBe(true);
    expect(authorizeTicketBookings([{ ...booking, userId: 7 }], refs, { id: 8 })).toBe(false);
    expect(() => normalizeTicketRequest({ paymentGroupId: groupId, bookingId: 1 })).toThrow();
    expect(() => normalizeTicketRequest({ paymentGroupId: groupId, bookings: [...refs, ...refs] })).toThrow();
});

test("uses five total attempts with the agreed delays and stops for permanent errors", () => {
    expect([1, 2, 3, 4, 5].map(attempt => retryDecision(attempt, new Error()).delay)).toEqual([5, 15, 30, 60, 0]);
    expect(retryDecision(5, new Error()).retry).toBe(false);
    expect(retryDecision(1, { retryable: false }).retry).toBe(false);
});

test("successful provider submission completes the cycle", async () => {
    const deps = dependencies();
    await processTicketDelivery(job, deps);
    expect(deps.send).toHaveBeenCalledTimes(1);
    expect(deps.finish).toHaveBeenCalledWith(job, expect.objectContaining({ success: true, retry: false }));
});

test("a transient error schedules a retry; the final failure stops", async () => {
    const deps = dependencies();
    deps.send.mockRejectedValue(new Error("unavailable"));
    await processTicketDelivery(job, deps);
    expect(deps.finish).toHaveBeenLastCalledWith(job, expect.objectContaining({ success: false, retry: true, delay: 5 }));
    const final = { ...job, attempts: 5 };
    await processTicketDelivery(final, deps);
    expect(deps.finish).toHaveBeenLastCalledWith(final, expect.objectContaining({ success: false, retry: false }));
});

test("a superseded claim does not send an outdated PDF", async () => {
    const deps = dependencies();
    deps.current.mockResolvedValue(false);
    await processTicketDelivery(job, deps);
    expect(deps.send).not.toHaveBeenCalled();
    expect(deps.finish).toHaveBeenCalledTimes(1);
});

test("a database failure after successful submission is not interpreted as a provider failure", async () => {
    const deps = dependencies();
    deps.finish.mockRejectedValue(new Error("database offline"));
    await expect(processTicketDelivery(job, deps)).rejects.toThrow("database offline");
    expect(deps.send).toHaveBeenCalledTimes(1);
    expect(deps.finish).toHaveBeenCalledTimes(1);
});

test("guest email change requires a failed cycle and respects cooldown", async () => {
    const row = { status: "failed", revision: 1, attempts: 5, last_manual_request_at: new Date(0) };
    const deps = {
        findGroup: async () => ({ id: groupId, revision: 1 }), readBookings: async () => [booking],
        transaction: async operation => operation({}), lock: jest.fn(async () => row),
        enqueue: jest.fn(async () => ({ status: "pending", revision: 1, attempts: 0, guest_email_override: "new@example.test" })),
        now: () => 60000
    };
    const service = createTicketService(deps);
    const input = { paymentGroupId: groupId, bookings: refs, email: "new@example.test" };
    await expect(service.resend(input, null)).resolves.toMatchObject({ status: "pending", recipient: "new@example.test" });
    row.last_manual_request_at = new Date(1);
    await expect(service.resend(input, null)).rejects.toMatchObject({ status: 429 });
    row.status = "sent";
    await expect(service.resend(input, null)).rejects.toMatchObject({ status: 409 });
    expect(deps.enqueue).toHaveBeenCalledTimes(1);
});
