import { test, expect } from "@playwright/test";

const user = {
    id: 12,
    username: "customer",
    displayName: "Customer",
    email: "customer@example.test",
    emailVerified: true,
    isAdmin: false,
};

function booking(id, status, future = true) {
    return {
        bookingId: id,
        screeningId: 10,
        movieTitle: `Film ${id}`,
        theatreName: "Rio Oulu",
        roomName: "Room 1",
        screeningStartTime: new Date(Date.now() + (future ? 86400000 : -86400000)).toISOString(),
        status,
        currency: "eur",
        amountCents: 1300,
        tickets: [{ reservationId: id + 100, row: 1, number: 2, ticketType: "adult", priceCents: 1300, releasedAt: null }],
        paymentGroup: null,
    };
}

async function mockProfile(page, bookings) {
    await page.route("**/api/auth/me", (route) => route.fulfill({ json: { user } }));
    await page.route("**/api/bookings/mine", (route) => route.fulfill({ json: { bookings } }));
}

test("profile displays booking history and permits cancellation only for unpaid reservations", async ({ page }) => {
    const bookings = [booking(101, "reserved"), booking(102, "paid"), booking(103, "paid", false)];
    await mockProfile(page, bookings);
    await page.route("**/api/bookings/101/cancel", (route) => {
        expect(route.request().method()).toBe("POST");
        bookings[0].status = "cancelled";
        bookings[0].tickets[0].releasedAt = new Date().toISOString();
        return route.fulfill({ json: { bookingId: 101, status: "cancelled" } });
    });

    await page.goto("/profile");
    const unpaid = page.getByRole("article", { name: "Booking 101" });
    const paid = page.getByRole("article", { name: "Booking 102" });
    const past = page.getByRole("article", { name: "Booking 103" });
    await expect(unpaid.getByRole("link", { name: "Pay now" })).toHaveAttribute("href", "/checkout?bookingId=101");
    await expect(paid.getByRole("button", { name: "Change seats" })).toBeVisible();
    await expect(paid.getByRole("button", { name: "Cancel reservation" })).toHaveCount(0);
    await expect(past.getByRole("button", { name: "Change seats" })).toHaveCount(0);
    await unpaid.getByRole("button", { name: "Cancel reservation" }).click();
    await unpaid.getByRole("button", { name: "Confirm cancellation" }).click();
    await expect(unpaid.getByText("Cancelled", { exact: true })).toBeVisible();
    await expect(unpaid.getByRole("link", { name: "Pay now" })).toHaveCount(0);
});

test("profile changes seats using server availability and preserves ticket identity", async ({ page }) => {
    const bookings = [booking(101, "paid")];
    await mockProfile(page, bookings);
    await page.route("**/api/screenings/10/seats?*", (route) => route.fulfill({ json: {
        screeningId: 10,
        capacity: 4,
        wheelchairCapacity: 10,
        totalCapacity: 14,
        reservedSeats: [{ row: 1, number: 1 }],
        occupiedSeats: [{ row: 1, number: 2 }, { row: 1, number: 3 }],
        suggestedSeats: [],
        hasIsolatedSeatWarning: false,
        seatRows: [{ rowNumber: 1, displaySeats: [
            { row: 1, number: 1, status: "owner" },
            { row: 1, number: 2, status: "occupied" },
            { row: 1, number: 3, status: "occupied" },
            { row: 1, number: 4, status: "available" },
        ] }],
        wheelchairSpaces: Array.from({ length: 10 }, (_, index) => ({ row: 0, number: index + 1, status: "available" })),
    } }));
    await page.route("**/api/bookings/101/seats", (route) => {
        expect(route.request().method()).toBe("PUT");
        expect(route.request().postDataJSON()).toEqual({ seats: [{ reservationId: 201, row: 1, number: 4 }] });
        bookings[0].tickets[0].number = 4;
        return route.fulfill({ json: { bookingId: 101, status: "paid" } });
    });

    await page.goto("/profile");
    const card = page.getByRole("article", { name: "Booking 101" });
    await card.getByRole("button", { name: "Change seats" }).click();
    const select = card.getByRole("combobox");
    await expect(select).toHaveValue("1:2");
    await expect(select.locator('option[value="1:1"]')).toHaveCount(0);
    await expect(select.locator('option[value="1:3"]')).toHaveCount(0);
    await select.selectOption("1:4");
    await card.getByRole("button", { name: "Save seats" }).click();
    await expect(card.getByText("Row 1, seat 4 - adult", { exact: false })).toBeVisible();
    await expect(card.getByText("Paid", { exact: true })).toBeVisible();
});

test("recovers an existing payment from the profile without starting another payment", async ({ page }) => {
    const group = {
        paymentGroupId: "550e8400-e29b-41d4-a716-446655440000",
        stripeSessionId: "cs_test_recovered_profile",
        paymentExpiresAt: new Date(Date.now() + 600000).toISOString(),
        status: "pending_payment",
        bookingIds: [101, 102],
    };
    const bookings = [
        { ...booking(101, "pending_payment"), paymentGroup: group },
        { ...booking(102, "pending_payment"), screeningId: 20, paymentGroup: group },
    ];
    await mockProfile(page, bookings);

    let checkoutRequests = 0;
    await page.route("**/api/payments/checkout-sessions", (route) => {
        checkoutRequests += 1;
        return route.fulfill({ status: 409, json: {
            error: { code: "BOOKING_ALREADY_PAID", message: "Already paid." },
        } });
    });
    await page.route(`**/api/payments/checkout-sessions/${group.stripeSessionId}/status`, (route) =>
        route.fulfill({ json: {
            paymentGroupId: group.paymentGroupId,
            stripeSessionId: group.stripeSessionId,
            paymentExpiresAt: group.paymentExpiresAt,
            status: "paid",
            bookingConfirmed: true,
            paidAt: new Date().toISOString(),
            currency: "eur",
            amountCents: 2600,
            bookings: bookings.map(({ bookingId, amountCents }) => ({ bookingId, amountCents })),
        } }),
    );

    await page.goto("/profile");
    await page.getByRole("article", { name: "Booking 101" })
        .getByRole("link", { name: "Resume checkout" }).click();
    await expect(page.getByLabel("Booking ID")).toHaveText("#101, #102");
    await page.getByRole("button", { name: "Retry Payment" }).click();
    await expect(page.getByRole("heading", { name: "Booking confirmed" })).toBeVisible();

    expect(checkoutRequests).toBe(0);
    expect(await page.evaluate(() => sessionStorage.getItem("rio_prepared_cart"))).toBeNull();
});
