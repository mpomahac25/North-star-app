import { test, expect } from "@playwright/test";

const groupId = "550e8400-e29b-41d4-a716-446655440000";
const sessionId = "cs_test_ticket_delivery";
const refs = [{ bookingId: 123, bookingAccessToken: "A".repeat(43) }];

test("guest retrieves and resends tickets after a failed email cycle", async ({ page }) => {
    const payment = { paymentGroupId: groupId, stripeSessionId: sessionId, status: "paid", bookingConfirmed: true,
        bookings: [{ bookingId: 123, amountCents: 1250 }], amountCents: 1250, currency: "eur",
        paymentExpiresAt: new Date(Date.now() + 600000).toISOString(), paidAt: new Date().toISOString() };
    await page.addInitScript(({ groupId, refs }) => {
        sessionStorage.setItem(`rio_ticket_access:${groupId}`, JSON.stringify(refs));
    }, { groupId, refs });
    await page.route("**/api/auth/me", route => route.fulfill({ status: 401, json: {} }));
    await page.route(`**/api/payments/checkout-sessions/${sessionId}/status`, route => route.fulfill({ json: payment }));
    let state = { paymentGroupId: groupId, ready: true, status: "failed", attempts: 5,
        recipient: "guest@example.test", retryAfter: 0, canChangeEmail: true };
    await page.route("**/api/tickets/status", route => route.fulfill({ json: state }));
    await page.route("**/api/tickets/resend", route => {
        expect(route.request().postDataJSON()).toEqual({ paymentGroupId: groupId, bookings: refs, email: "new@example.test" });
        state = { ...state, status: "sent", recipient: "new@example.test", canChangeEmail: false, attempts: 1 };
        return route.fulfill({ status: 202, json: state });
    });
    await page.route("**/api/tickets/download", route => {
        expect(route.request().postDataJSON()).toEqual({ paymentGroupId: groupId, bookings: refs });
        return route.fulfill({ contentType: "application/pdf", body: "%PDF-1.4\n" });
    });
    await page.goto(`/checkout/success?session_id=${sessionId}`);
    await expect(page.getByText("Your booking is confirmed, but the ticket email could not be sent.")).toBeVisible();
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download tickets (PDF)" }).click();
    expect((await downloaded).suggestedFilename()).toBe(`rio-tickets-${groupId}.pdf`);
    await page.getByLabel("Send to a different email (optional)").fill("new@example.test");
    await page.getByRole("button", { name: "Resend tickets" }).click();
    await expect(page.getByText("Recipient: new@example.test")).toBeVisible();
    await expect(page.getByText("Your ticket email has been sent.", { exact: false })).toBeVisible();
});

test("real backend rejects invalid ticket requests through the frontend proxy", async ({ request }) => {
    const response = await request.post("/api/tickets/status", { data: {} });
    expect(response.status()).toBe(400);
    expect((await response.json()).error.code).toBe("INVALID_TICKET_REQUEST");
});
