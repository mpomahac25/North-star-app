import { test, expect } from "@playwright/test";

const GROUP_ID = "550e8400-e29b-41d4-a716-446655440000";
const SESSION_ID = "cs_test_group_checkout";
const STRIPE_URL = `https://checkout.stripe.com/c/pay/${SESSION_ID}`;
const POSTER = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const TOKENS = ["A".repeat(43), "B".repeat(43)];

function fixture({ started = false, expiredHold = false } = {}) {
    const items = [
        {
            id: "screening-10",
            screeningId: "10",
            movieId: "42",
            movieTitle: "Drive",
            posterUrl: POSTER,
            theatre: "Rio Oulu",
            showtime: "18:00",
            seats: [{ row: 3, number: 25, ticketType: "adult" }],
            unitPriceCents: 1300,
            priceCents: 1300,
        },
        {
            id: "screening-20",
            screeningId: "20",
            movieId: "43",
            movieTitle: "Second movie",
            theatre: "Rio Tampere",
            showtime: "20:00",
            seats: [{ row: 0, number: 1, ticketType: "child" }],
            unitPriceCents: 1300,
            priceCents: 650,
        },
    ];
    const holdExpiresAt = new Date(Date.now() + (expiredHold ? -60000 : 900000)).toISOString();
    const bookings = items.map((item, index) => ({
        bookingId: index + 123,
        screeningId: Number(item.screeningId),
        bookingAccessToken: TOKENS[index],
        currency: "eur",
        status: "held",
        amountCents: item.priceCents,
        holdExpiresAt,
        tickets: item.seats.map((seat) => ({
            ...seat,
            discountType: seat.ticketType === "child" ? "child" : null,
            priceCents: item.priceCents,
        })),
    }));
    const payment = {
        paymentGroupId: GROUP_ID,
        stripeSessionId: SESSION_ID,
        checkoutUrl: STRIPE_URL,
        status: "pending_payment",
        bookings: bookings.map(({ bookingId, amountCents }) => ({
            bookingId,
            amountCents,
        })),
        amountCents: 1950,
        currency: "eur",
        paymentExpiresAt: new Date(Date.now() + 600000).toISOString(),
    };
    const prepared = {
        mode: "checkout",
        origin: "cart",
        customerKey: "guest",
        email: "guest@example.test",
        items,
        bookings,
        selectionKey: JSON.stringify(items.map((item) => ({
            screeningId: Number(item.screeningId),
            seats: item.seats,
        }))),
        amountCents: payment.amountCents,
        currency: "eur",
        holdExpiresAt,
        ...(started && { paymentStarted: true, payment }),
    };

    return { items, bookings, payment, prepared };
}

function expectedReferences() {
    return {
        bookings: [
            { bookingId: 123, bookingAccessToken: TOKENS[0] },
            { bookingId: 124, bookingAccessToken: TOKENS[1] },
        ],
    };
}

async function mockCustomer(page, user = null) {
    await page.route("**/api/auth/me", (route) => route.fulfill({
        status: user ? 200 : 401,
        json: user ? { user } : {},
    }));
}

async function seedCheckout(page, items, prepared = null) {
    const expectedOrigin = new URL(test.info().project.use.baseURL).origin;
    await page.addInitScript(({ items, prepared, expectedOrigin }) => {
        if (window.location.origin !== expectedOrigin) {
            return;
        }
        if (sessionStorage.getItem("payment_test_seeded")) {
            return;
        }

        sessionStorage.setItem("payment_test_seeded", "1");
        sessionStorage.setItem("rio_cart_items", JSON.stringify(items));

        if (prepared) {
            sessionStorage.setItem("rio_prepared_cart", JSON.stringify(prepared));
        }
    }, { items, prepared, expectedOrigin });
}

async function mockStripe(page) {
    await page.route("https://checkout.stripe.com/**", (route) => route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<html><body><h1>Stripe Hosted Checkout Mock</h1></body></html>",
    }));
}

function statusUrl() {
    return `**/api/payments/checkout-sessions/${SESSION_ID}/status`;
}

function statusResponse(payment, status, bookingConfirmed = false) {
    const { checkoutUrl, ...result } = payment;
    void checkoutUrl;

    return {
        ...result,
        status,
        bookingConfirmed,
        paidAt: status === "paid" ? new Date().toISOString() : null,
    };
}

async function readCart(page) {
    return page.evaluate(() => JSON.parse(sessionStorage.getItem("rio_cart_items")));
}

async function readPrepared(page) {
    return page.evaluate(() => JSON.parse(sessionStorage.getItem("rio_prepared_cart")));
}

test.describe("Stripe Payment & Checkout Flow", () => {
    test("creates one Stripe Checkout Session for two guest bookings and prevents double submission", async ({ page }) => {
        const { items, prepared, payment } = fixture();
        await mockCustomer(page);
        await seedCheckout(page, items, prepared);
        await mockStripe(page);

        let requests = 0;
        let releaseResponse;
        const responseReady = new Promise((resolve) => {
            releaseResponse = resolve;
        });

        await page.route("**/api/payments/checkout-sessions", async (route) => {
            requests += 1;
            expect(route.request().postDataJSON()).toEqual(expectedReferences());
            await responseReady;
            await route.fulfill({ status: 201, json: payment });
        });

        await page.goto("/checkout");
        await expect(page.getByLabel("Booking ID")).toHaveText("#123, #124");
        await expect(page.locator("input#checkout-booking-id")).toHaveCount(0);
        await expect(page.getByRole("img", { name: "Drive poster" })).toHaveAttribute("src", POSTER);
        await expect(page.getByText("Wheelchair spaces W1", { exact: true })).toBeVisible();

        try {
            await page.getByRole("button", { name: "Proceed to Stripe Checkout" }).click();
            await expect(page.getByRole("button", { name: "Redirecting to Stripe..." })).toBeDisabled();
            await expect.poll(() => requests).toBe(1);
            expect((await readPrepared(page)).paymentStarted).toBe(true);
        } finally {
            releaseResponse();
        }

        await expect(page).toHaveURL(STRIPE_URL);
        expect(requests).toBe(1);
    });

    test("rejects arbitrary reservation references and shows backend errors without losing a prepared checkout", async ({ page }) => {
        const { items } = fixture();
        await mockCustomer(page);
        await seedCheckout(page, items);

        await page.goto("/checkout?bookingId=2147483648");
        await expect(page.getByLabel("Booking ID")).toHaveText("No active booking");
        await expect(page.getByText("A valid reservation reference is required.")).toBeVisible();
        await expect(page.getByRole("button", { name: "Proceed to Stripe Checkout" })).toBeDisabled();

        const { prepared } = fixture();
        await page.evaluate((record) => {
            sessionStorage.setItem("rio_prepared_cart", JSON.stringify(record));
        }, prepared);
        await page.route("**/api/payments/checkout-sessions", (route) => route.fulfill({
            status: 502,
            json: { error: { code: "STRIPE_CHECKOUT_FAILED", message: "Stripe is unavailable." } },
        }));

        await page.goto("/checkout");
        await page.getByRole("button", { name: "Proceed to Stripe Checkout" }).click();
        await expect(page.getByRole("alert")).toContainText("Stripe is unavailable.");
        await expect(page.getByRole("button", { name: "Retry Payment" })).toBeEnabled();
        expect((await readPrepared(page)).bookings).toHaveLength(2);
    });

    test("confirms every booking before clearing only the purchased cart items", async ({ page }) => {
        const { items, prepared, payment } = fixture({ started: true, expiredHold: true });
        const extra = {
            ...items[0],
            id: "screening-30",
            screeningId: "30",
            movieTitle: "Unrelated movie",
        };
        await mockCustomer(page);
        await seedCheckout(page, [...items, extra], prepared);

        let outcome = "pending_payment";
        let synchronized = false;
        let checks = 0;

        await page.route(statusUrl(), (route) => {
            checks += 1;
            return route.fulfill({ json: statusResponse(payment, outcome, synchronized) });
        });

        await page.goto(`/checkout/success?session_id=${SESSION_ID}`);
        await expect(page.getByRole("heading", { name: "Verifying your payment..." })).toBeVisible();
        outcome = "paid";

        await expect(page.getByRole("heading", { name: "Payment received" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Booking confirmed" })).toHaveCount(0);
        expect(await readCart(page)).toHaveLength(3);
        expect(await readPrepared(page)).not.toBeNull();

        synchronized = true;
        await expect(page.getByRole("heading", { name: "Booking confirmed" })).toBeVisible();
        await expect(page.getByText("#123, #124")).toBeVisible();
        await expect(page.getByText(GROUP_ID)).toBeVisible();
        expect(checks).toBeGreaterThanOrEqual(3);
        expect(await readPrepared(page)).toBeNull();
        expect((await readCart(page)).map((item) => item.screeningId)).toEqual(["30"]);
    });

    test("cancelled checkout resumes the same payment after its original hold expires", async ({ page }) => {
        const { items, prepared, payment } = fixture({ started: true, expiredHold: true });
        await mockCustomer(page);
        await seedCheckout(page, items, prepared);
        await mockStripe(page);
        await page.setViewportSize({ width: 390, height: 844 });
        await page.route(statusUrl(), (route) => route.fulfill({
            json: statusResponse(payment, "pending_payment"),
        }));

        let requests = 0;
        await page.route("**/api/payments/checkout-sessions", (route) => {
            requests += 1;
            expect(route.request().postDataJSON()).toEqual(expectedReferences());
            return route.fulfill({ status: 200, json: payment });
        });

        await page.goto("/checkout/cancel");
        await expect(page.getByRole("heading", { name: "Payment was not completed" })).toBeVisible();
        await expect(page.getByText("#123, #124")).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)).toBe(false);
        await page.getByRole("link", { name: "Retry Payment" }).click();
        await expect(page).toHaveURL(/\/checkout$/);
        await expect(page.getByLabel("Booking ID")).toHaveText("#123, #124");
        await page.getByRole("button", { name: "Retry Payment" }).click();
        await expect(page).toHaveURL(STRIPE_URL);
        expect(requests).toBe(1);
    });

    test("keeps selections when payment fails and handles a missing session", async ({ page }) => {
        const { items, prepared, payment } = fixture({ started: true });
        await mockCustomer(page);
        await seedCheckout(page, items, prepared);

        await page.goto("/checkout/success");
        await expect(page.getByRole("heading", { name: "Missing payment session" })).toBeVisible();
        expect(await readPrepared(page)).not.toBeNull();

        await page.route(statusUrl(), (route) => route.fulfill({
            json: statusResponse(payment, "failed"),
        }));
        await page.goto(`/checkout/success?session_id=${SESSION_ID}`);
        await expect(page.getByRole("heading", { name: "Payment not confirmed" })).toBeVisible();
        await expect(page.getByRole("link", { name: "Return to Checkout" })).toHaveAttribute("href", "/checkout");
        expect(await readPrepared(page)).toBeNull();
        expect(await readCart(page)).toHaveLength(2);
    });

    test("recovers an interrupted checkout request using the original bookings", async ({ page }) => {
        const { items, prepared, payment } = fixture();
        await mockCustomer(page);
        await seedCheckout(page, items, prepared);
        await mockStripe(page);

        let requests = 0;
        await page.route("**/api/payments/checkout-sessions", (route) => {
            requests += 1;
            expect(route.request().postDataJSON()).toEqual(expectedReferences());

            if (requests === 1) {
                return route.abort();
            }
            return route.fulfill({ status: 200, json: payment });
        });
        await page.goto("/checkout");
        await page.getByRole("button", { name: "Proceed to Stripe Checkout" }).click();
        await expect(page.getByRole("button", { name: "Retry Payment" })).toBeEnabled();
        await page.evaluate(() => {
            const record = JSON.parse(sessionStorage.getItem("rio_prepared_cart"));
            record.holdExpiresAt = new Date(Date.now() - 60000).toISOString();
            sessionStorage.setItem("rio_prepared_cart", JSON.stringify(record));
        });
        await page.reload();
        await expect(page.getByLabel("Booking ID")).toHaveText("#123, #124");
        await page.getByRole("button", { name: "Retry Payment" }).click();
        await expect(page).toHaveURL(STRIPE_URL);
        expect(requests).toBe(2);
    });

    test("pays an existing account reservation through the same collection API", async ({ page }) => {
        const { items, bookings, payment } = fixture();
        const user = { id: 12, email: "registered@example.test", username: "registered" };
        const booking = {
            ...bookings[0],
            status: "reserved",
            bookingAccessToken: undefined,
            bookingMode: "pay_later",
            holdExpiresAt: null,
            movieTitle: "Drive",
            theatreName: "Rio Oulu",
            roomName: "Room 1",
            screeningStartTime: new Date(Date.now() + 86400000).toISOString(),
        };
        await mockCustomer(page, user);
        await seedCheckout(page, items);
        await mockStripe(page);
        await page.route("**/api/bookings/mine", (route) => route.fulfill({ json: { bookings: [booking] } }));
        await page.route("**/api/payments/checkout-sessions", (route) => {
            expect(route.request().postDataJSON()).toEqual({ bookings: [{ bookingId: 123 }] });
            return route.fulfill({
                status: 201,
                json: { ...payment, bookings: [payment.bookings[0]], amountCents: 1300 },
            });
        });

        await page.goto("/checkout?bookingId=123");
        await expect(page.getByLabel("Booking ID")).toHaveText("#123");
        await expect(page.getByText("Drive", { exact: true })).toBeVisible();
        await expect(page.getByText("Second movie", { exact: true })).toHaveCount(0);
        await page.getByRole("button", { name: "Proceed to Stripe Checkout" }).click();
        await expect(page).toHaveURL(STRIPE_URL);
    });

    test("rejects malformed session IDs through the real frontend proxy and backend", async ({ request }) => {
        const result = await request.get("/api/payments/checkout-sessions/invalid/status");

        expect(result.status()).toBe(400);
        expect((await result.json()).error.code).toBe("INVALID_SESSION_ID");
    });
});
