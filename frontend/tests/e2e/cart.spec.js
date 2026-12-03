import { expect, test } from "@playwright/test";

async function mockCartScreenings(
    page,
    screeningIdsByMovie = { 1: [10], 2: [20] },
) {
    await page.route(
        (url) => /^\/api\/movies\/[^/]+\/screenings$/.test(url.pathname),
        (route) => {
            const movieId = route
                .request()
                .url()
                .match(/\/api\/movies\/([^/]+)\//)?.[1];
            const screeningIds = screeningIdsByMovie[movieId] || [];
            return route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(
                    screeningIds.map((id) => ({
                        id,
                        priceCents: 1300,
                    })),
                ),
            });
        },
    );
}

test.describe("Shopping cart", () => {
    test("shows the ticket count in both navigation bars and updates it on removal", async ({
        page,
    }) => {
        await page.addInitScript(() => {
            sessionStorage.setItem(
                "rio_cart_items",
                JSON.stringify([
                    {
                        id: "screening-10",
                        screeningId: "10",
                        movieId: "1",
                        movieTitle: "Shang-Chi",
                        theatre: "Oulu Cinema · Room 1",
                        showtime: "09 Dec 2030 · 19:00",
                        seats: [
                            { row: 2, number: 15 },
                            { row: 2, number: 16 },
                        ],
                        priceCents: 2980,
                    },
                    {
                        id: "screening-20",
                        screeningId: "20",
                        movieId: "2",
                        movieTitle: "Black Panther",
                        theatre: "Tampere Cinema · Room 2",
                        showtime: "10 Dec 2030 · 20:00",
                        seats: [
                            { row: 3, number: 25 },
                            { row: 3, number: 26 },
                        ],
                        priceCents: 2980,
                    },
                ]),
            );
        });
        await mockCartScreenings(page);
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.goto("/cart");

        const topBadge = page.locator(".top-cart-link .cart-count-badge");
        const bottomBadge = page.locator(".bottom-nav .cart-count-badge");
        await expect(topBadge).toHaveText("4");

        await page.setViewportSize({ width: 390, height: 844 });
        await expect(bottomBadge).toHaveText("4");

        await page.getByRole("button", { name: "Remove" }).first().click();
        await expect(topBadge).toHaveText("2");
        await expect(bottomBadge).toHaveText("2");

        await page.getByRole("button", { name: "Remove" }).click();
        await expect(topBadge).toHaveCount(0);
        await expect(bottomBadge).toHaveCount(0);
    });

    test("removes cart entries containing duplicate seats and persists the cleanup", async ({
        page,
    }) => {
        await page.addInitScript(() => {
            sessionStorage.setItem(
                "rio_cart_items",
                JSON.stringify([
                    {
                        id: "screening-10",
                        screeningId: "10",
                        movieId: "1",
                        movieTitle: "Shang-Chi",
                        seats: [
                            { row: 2, number: 15 },
                            { row: 2, number: 15 },
                        ],
                        priceCents: 2980,
                    },
                    {
                        id: "screening-20",
                        screeningId: "20",
                        movieId: "2",
                        movieTitle: "Black Panther",
                        seats: [{ row: 3, number: 26 }],
                        priceCents: 1490,
                    },
                ]),
            );
        });
        await mockCartScreenings(page);
        await page.goto("/cart");

        await expect(page.locator(".cart-storage-warning")).toContainText(
            "invalid or duplicate seat data was removed",
        );
        await expect(page.getByText("1 booking · 1 ticket")).toBeVisible();
        await expect(page.getByRole("heading", { name: "Shang-Chi" })).toHaveCount(
            0,
        );

        await page.reload();
        await expect(page.getByText("1 booking · 1 ticket")).toBeVisible();
        const storedItems = await page.evaluate(() =>
            JSON.parse(sessionStorage.getItem("rio_cart_items")),
        );
        expect(storedItems).toHaveLength(1);
        expect(storedItems[0].screeningId).toBe("20");
    });

    test("removes screenings that are no longer available and persists the cleanup", async ({
        page,
    }) => {
        await page.addInitScript(() => {
            sessionStorage.setItem(
                "rio_cart_items",
                JSON.stringify([
                    {
                        id: "screening-10",
                        screeningId: "10",
                        movieId: "1",
                        movieTitle: "Shang-Chi",
                        seats: [{ row: 2, number: 15 }],
                        priceCents: 1490,
                    },
                    {
                        id: "screening-20",
                        screeningId: "20",
                        movieId: "2",
                        movieTitle: "Black Panther",
                        seats: [{ row: 3, number: 26 }],
                        priceCents: 1490,
                    },
                ]),
            );
        });
        await mockCartScreenings(page, { 1: [], 2: [20] });
        await page.goto("/cart");

        await expect(page.locator(".cart-storage-warning")).toContainText(
            "1 screening no longer available and removed from your cart",
        );
        await expect(page.getByText("1 booking · 1 ticket")).toBeVisible();
        await expect(page.getByRole("heading", { name: "Shang-Chi" })).toHaveCount(
            0,
        );

        await page.reload();
        await expect(page.getByText("1 booking · 1 ticket")).toBeVisible();
        const storedItems = await page.evaluate(() =>
            JSON.parse(sessionStorage.getItem("rio_cart_items")),
        );
        expect(storedItems.map((item) => item.screeningId)).toEqual(["20"]);
    });

    test("shows booking totals, offers checkout and supports removing tickets", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.addInitScript(() => {
            const key = "rio_cart_items";
            if (sessionStorage.getItem(key)) return;
            sessionStorage.setItem(
                key,
                JSON.stringify([
                    {
                        id: "screening-10",
                        screeningId: "10",
                        movieId: "1",
                        movieTitle: "Shang-Chi",
                        theatre: "Oulu Cinema · Room 1",
                        showtime: "09 Dec 2030 · 19:00",
                        seats: [
                            { row: 2, number: 15 },
                            { row: 2, number: 16 },
                        ],
                        priceCents: 4799,
                    },
                    {
                        id: "screening-20",
                        screeningId: "20",
                        movieId: "2",
                        movieTitle: "Black Panther",
                        theatre: "Tampere Cinema · Room 2",
                        showtime: "10 Dec 2030 · 20:00",
                        seats: [
                            { row: 3, number: 25 },
                            { row: 3, number: 26 },
                        ],
                        priceCents: 4799,
                    },
                ]),
            );
        });
        await mockCartScreenings(page);
        await page.goto("/cart");

        await expect(
            page.getByRole("heading", { name: "Shopping cart" }),
        ).toBeVisible();
        await expect(page.getByText("2 bookings · 4 tickets")).toBeVisible();
        await expect(page.locator(".order-total dd")).toHaveText(/52,00\s*€/);
        await expect(page.locator(".checkout-total strong")).toHaveText(
            /52,00\s*€/,
        );

        const paymentRequests = [];
        page.on("request", (request) => {
            if (
                new URL(request.url()).pathname === "/api/payments/checkout-sessions"
            ) {
                paymentRequests.push(request.url());
            }
        });

        await page.getByRole("link", { name: "Proceed to checkout" }).click();
        await expect(page).toHaveURL(/\/checkout$/);
        await expect(
            page.getByRole("heading", { name: "Complete your payment" }),
        ).toBeVisible();
        await expect(page.getByText("Row 2 · Seats 15, 16")).toBeVisible();
        await expect(page.getByText("Row 3 · Seats 25, 26")).toBeVisible();
        await expect(page.locator(".summary-total-value")).toHaveText(/52,00\s*€/);
        await expect(page.getByLabel("Booking ID")).toHaveText("No active booking");
        await expect(
            page.getByRole("button", { name: "Proceed to Stripe Checkout" }),
        ).toBeDisabled();
        await expect(
            page.getByText("Your seats have not been reserved yet."),
        ).toBeVisible();
        expect(paymentRequests).toHaveLength(0);

        await page.reload();
        await expect(page.getByText("Row 2 · Seats 15, 16")).toBeVisible();
        await expect(page.locator(".summary-total-value")).toHaveText(/52,00\s*€/);

        await page.getByRole("link", { name: "Back to Cart" }).click();
        await expect(page).toHaveURL(/\/cart$/);

        await page.getByRole("button", { name: "Remove" }).first().click();

        await expect(page.getByText("1 booking · 2 tickets")).toBeVisible();
        await expect(page.getByRole("heading", { name: "Shang-Chi" })).toHaveCount(
            0,
        );
        await expect(page.locator(".order-total dd")).toHaveText(/26,00\s*€/);
        await expect(page.locator(".checkout-total strong")).toHaveText(
            /26,00\s*€/,
        );

        await page.reload();
        await expect(page.getByText("1 booking · 2 tickets")).toBeVisible();
        await expect(
            page.getByRole("heading", { name: "Black Panther" }),
        ).toBeVisible();

        await page.getByRole("button", { name: "Remove" }).click();
        await expect(
            page.getByRole("heading", { name: "Your cart is empty" }),
        ).toBeVisible();
        await expect(
            page.getByRole("link", { name: "Explore movies" }),
        ).toHaveAttribute("href", "/explore");
    });

    test("prepares bookings with mixed ticket types through the unified booking endpoint", async ({
        page,
    }) => {
        await page.addInitScript(() => {
            const key = "rio_cart_items";

            if (sessionStorage.getItem(key)) return;

            sessionStorage.setItem(
                key,
                JSON.stringify([
                    {
                        screeningId: "10",
                        movieId: "1",
                        movieTitle: "Shang-Chi",
                        seats: [
                            { row: 3, number: 25 },
                            { row: 3, number: 26 },
                        ],
                        unitPriceCents: 1300,
                        priceCents: 2600,
                    },
                    {
                        screeningId: "20",
                        movieId: "2",
                        movieTitle: "Black Panther",
                        seats: [
                            { row: 0, number: 1 },
                        ],
                        unitPriceCents: 1300,
                        priceCents: 1300,
                    },
                ]),
            );
        });

        await mockCartScreenings(page);

        await page.route(
            (url) => url.pathname === "/api/auth/me",
            (route) => route.fulfill({
                status: 401,
                contentType: "application/json",
                body: "{}",
            }),
        );

        let bookingRequests = 0;
        let cancellationRequests = 0;

        await page.route(
            (url) => url.pathname === "/api/bookings",
            async (route) => {
                bookingRequests++;

                const payload = route.request().postDataJSON();

                expect(payload.email)
                    .toBe("guest@example.com");

                expect(payload.mode).toBe("checkout");
                expect(payload.items).toHaveLength(2);

                expect(payload.items[0].seats[1].ticketType)
                    .toBe("child");

                expect(payload.items[1].seats[0].row)
                    .toBe(0);

                const holdExpiresAt = new Date(
                    Date.now() + 15 * 60 * 1000,
                ).toISOString();

                const bookings = payload.items.map(
                    (item, index) => {
                        const tickets = item.seats.map(
                            (seat) => ({
                                ...seat,
                                discountType:
                                    seat.ticketType === "child"
                                        ? "child"
                                        : null,

                                priceCents:
                                    seat.ticketType === "child"
                                        ? 650
                                        : 1300,
                            }),
                        );

                        return {
                            bookingId: index + 100,
                            screeningId: item.screeningId,
                            bookingAccessToken: "A".repeat(43),
                            status: "held",
                            currency: "eur",
                            holdExpiresAt,
                            tickets,

                            amountCents: tickets.reduce(
                                (total, ticket) =>
                                    total + ticket.priceCents,
                                0,
                            ),
                        };
                    },
                );

                await route.fulfill({
                    status: 201,
                    contentType: "application/json",
                    body: JSON.stringify({
                        mode: "checkout",
                        currency: "eur",
                        bookings,
                        amountCents: 3250,
                        holdExpiresAt,
                    }),
                });
            },
        );

        await page.route(
            (url) =>
                /^\/api\/bookings\/(100|101)\/cancel$/.test(
                    url.pathname,
                ),
            async (route) => {
                cancellationRequests++;

                expect(
                    route.request().headers()["x-booking-token"],
                ).toBe("A".repeat(43));

                await route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify({
                        status: "cancelled",
                    }),
                });
            },
        );

        await page.goto("/cart");

        await page.getByLabel(
            "Ticket type for Row 3, seat 26 in Shang-Chi",
        ).selectOption("child");

        await expect(page.locator(".order-total dd"))
            .toHaveText(/32,50\s*\u20ac/);

        await page.getByRole("link", {
            name: "Proceed to checkout",
        }).click();

        await page.getByLabel("Email address")
            .fill("guest@example.com");

        await page.getByRole("button", {
            name: "Reserve seats",
            exact: true,
        }).click();

        await expect(page.getByLabel("Booking ID"))
            .toHaveText("#100, #101");

        await expect(page.locator(".summary-total-value"))
            .toHaveText(/32,50\s*\u20ac/);

        await expect(page.getByText("Final total", {
            exact: true,
        })).toBeVisible();

        await page.reload();

        await expect(page.getByLabel("Booking ID"))
            .toHaveText("#100, #101");

        expect(bookingRequests).toBe(1);

        await page.getByRole("button", {
            name: "Release reserved seats",
        }).click();

        await expect(page.getByLabel("Booking ID"))
            .toHaveText("No active booking");

        expect(cancellationRequests).toBe(2);

        await expect(page.getByRole("button", {
            name: "Reserve seats",
            exact: true,
        })).toBeEnabled();

        const prepared = await page.evaluate(() =>
            sessionStorage.getItem("rio_prepared_cart"),
        );

        expect(prepared).toBeNull();
    });
});
