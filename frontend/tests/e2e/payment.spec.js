import { test, expect } from "@playwright/test";

const SAMPLE_SESSION = {
    bookingId: 123,
    paymentId: "550e8400-e29b-41d4-a716-446655440000",
    stripeSessionId: "cs_test_a1b2c3d4e5",
    checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_a1b2c3d4e5",
    status: "pending_payment",
    paymentExpiresAt: "2030-12-01T18:15:00.000Z",
};

test.describe("Stripe Payment & Checkout Flow", () => {
    test("Starts Stripe Checkout session, prevents double submit, and redirects to checkoutUrl", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1280, height: 800 });

        let postCalls = 0;

        await page.route(
            (url) => url.pathname === "/api/payments/checkout-sessions",
            async (route) => {
                postCalls += 1;
                const payload = route.request().postDataJSON();
                expect(payload).toEqual({ bookingId: 123 });

                await new Promise((resolve) => setTimeout(resolve, 250));

                await route.fulfill({
                    status: 201,
                    contentType: "application/json",
                    body: JSON.stringify(SAMPLE_SESSION),
                });
            },
        );

        await page.route("https://checkout.stripe.com/**", (route) =>
            route.fulfill({
                status: 200,
                contentType: "text/html",
                body: "<html><body><h1>Stripe Hosted Checkout Mock</h1></body></html>",
            }),
        );

        await page.goto("/checkout?bookingId=123");

        await expect(page.getByRole("heading", { name: "Complete your payment" })).toBeVisible();

        const bookingDisplay = page.getByLabel("Booking ID");
        await expect(bookingDisplay).toHaveText("#123");
        await expect(page.locator("input#checkout-booking-id")).toHaveCount(0);

        const submitButton = page.getByRole("button", {
            name: "Proceed to Stripe Checkout",
        });

        await submitButton.click();

        await expect(page.getByRole("button", { name: "Redirecting to Stripe..." })).toBeDisabled();

        await expect(page).toHaveURL(SAMPLE_SESSION.checkoutUrl);
        expect(postCalls).toBe(1);
    });

    test("Blocks manual booking ID editing and displays backend errors on checkout", async ({
        page,
    }) => {
        await page.goto("/checkout");

        const submitButton = page.getByRole("button", {
            name: "Proceed to Stripe Checkout",
        });

        await expect(page.getByLabel("Booking ID")).toHaveText("No active booking");
        await expect(page.locator("input#checkout-booking-id")).toHaveCount(0);
        await expect(page.getByRole("status")).toContainText("No active booking was detected.");
        await expect(submitButton).toBeDisabled();

        await page.goto("/checkout?bookingId=2147483648");
        await expect(page.getByLabel("Booking ID")).toHaveText("No active booking");
        await expect(submitButton).toBeDisabled();

        await page.route(
            (url) => url.pathname === "/api/payments/checkout-sessions",
            (route) =>
                route.fulfill({
                    status: 404,
                    contentType: "application/json",
                    body: JSON.stringify({
                        error: {
                            code: "BOOKING_NOT_FOUND",
                            message: "Booking #999 was not found.",
                        },
                    }),
                }),
        );

        await page.goto("/checkout?bookingId=999");
        await expect(page.getByLabel("Booking ID")).toHaveText("#999");
        await submitButton.click();

        await expect(page.getByRole("alert")).toContainText("Booking #999 was not found.");
        await expect(submitButton).toBeEnabled();
    });

    test("Success page polls backend until webhook marks session paid", async ({ page }) => {
        let isPaid = false;
        let statusChecks = 0;

        await page.route(
            (url) =>
                url.pathname ===
                `/api/payments/checkout-sessions/${SAMPLE_SESSION.stripeSessionId}/status`,
            (route) => {
                statusChecks += 1;
                return route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify({
                        ...SAMPLE_SESSION,
                        status: isPaid ? "paid" : "pending_payment",
                        paidAt: isPaid ? "2026-11-29T12:00:00.000Z" : null,
                    }),
                });
            },
        );

        await page.goto(`/checkout/success?session_id=${SAMPLE_SESSION.stripeSessionId}`);

        await expect(
            page.getByRole("heading", { name: "Verifying your payment..." }),
        ).toBeVisible();
        await expect(page.getByRole("heading", { name: "Booking confirmed" })).toHaveCount(0);

        const checksBeforeWebhook = statusChecks;
        isPaid = true;

        await expect(page.getByRole("heading", { name: "Booking confirmed" })).toBeVisible({
            timeout: 6000,
        });

        expect(statusChecks).toBeGreaterThan(checksBeforeWebhook);
        await expect(page.getByText("#123")).toBeVisible();
        await expect(page.getByText("Paid", { exact: true })).toBeVisible();
        await expect(page.getByText("29.11.2026")).toBeVisible();
        await expect(page.getByText(SAMPLE_SESSION.paymentId)).toBeVisible();
        await expect(page.getByText("Made for the big screen.")).toBeVisible();
    });

    test("Success page handles missing session_id and failed payment status", async ({ page }) => {
        await page.goto("/checkout/success");

        await expect(page.getByRole("heading", { name: "Missing payment session" })).toBeVisible();
        await expect(page.getByRole("alert")).toContainText(
            "We cannot verify payment without a valid Stripe session identifier.",
        );

        await page.route(
            (url) =>
                url.pathname ===
                `/api/payments/checkout-sessions/${SAMPLE_SESSION.stripeSessionId}/status`,
            (route) =>
                route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify({
                        ...SAMPLE_SESSION,
                        status: "failed",
                    }),
                }),
        );

        await page.goto(`/checkout/success?session_id=${SAMPLE_SESSION.stripeSessionId}`);

        await expect(page.getByRole("heading", { name: "Payment not confirmed" })).toBeVisible();

        const retryLink = page.getByRole("link", {
            name: "Return to Checkout",
        });
        await expect(retryLink).toHaveAttribute("href", "/checkout?bookingId=123");
    });

    test("Cancel page preserves booking reference without assuming cancellation and allows retry", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });

        await page.goto("/checkout?bookingId=123");
        await page.evaluate(() => {
            window.sessionStorage.setItem("rio_active_booking_id", "123");
        });

        await page.goto("/checkout/cancel");

        await expect(
            page.getByRole("heading", { name: "Payment was not completed" }),
        ).toBeVisible();
        await expect(page.getByRole("status")).toContainText(
            "Your booking has not been automatically cancelled",
        );
        await expect(page.getByText("#123")).toBeVisible();
        await expect(page.getByText("Made for the big screen.")).toBeVisible();

        const hasHorizontalScroll = await page.evaluate(
            () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        );
        expect(hasHorizontalScroll).toBe(false);

        await page.getByRole("link", { name: "Retry Payment" }).click();
        await expect(page).toHaveURL(/\/checkout\?bookingId=123$/);
        await expect(page.getByLabel("Booking ID")).toHaveText("#123");
    });

    test("Displays movie poster and locked booking summary on checkout", async ({ page }) => {
        await page.route(
            (url) => url.pathname === "/api/movies/42",
            (route) =>
                route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify({
                        id: 42,
                        title: "Drive",
                        posterUrl: "https://example.com/drive-poster.jpg",
                    }),
                }),
        );

        await page.goto(
            "/checkout?bookingId=123&movieId=42&theatre=Rio%20Oulu&showtime=18:00&seats=A1,%20A2",
        );

        await page.route("https://example.com/drive-poster.jpg", (route) =>
            route.fulfill({
                status: 200,
                contentType: "image/png",
                body: Buffer.from(
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
                    "base64",
                ),
            }),
        );

        await expect(page.getByLabel("Booking ID")).toHaveText("#123");
        await expect(page.getByText("Drive")).toBeVisible();
        await expect(page.getByText("Rio Oulu · 18:00 · A1, A2")).toBeVisible();

        const poster = page.getByRole("img", { name: "Drive poster" });
        await expect(poster).toBeVisible();
        await expect(poster).toHaveAttribute("src", "https://example.com/drive-poster.jpg");
    });
});
