import { test, expect } from "@playwright/test";

import { analyzeSeatMap } from "../../../services/booking/services/bookingRules.js";

const poster = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";

const movie = {
    id: 1,
    imdbId: "tt9376612",
    title: "Shang-Chi",
    releaseYear: 2021,
    durationMinutes: 132,
    genres: ["Action", "Fantasy"],
    posterUrl: poster,
};

const screenings = [
    {
        id: 10,
        startTime: "2030-12-09T17:00:00.000Z",
        endTime: "2030-12-09T19:15:00.000Z",
        theatreName: "Oulu Cinema",
        city: "Oulu",
        roomName: "Room 1",
        priceCents: 1300,
    },
    {
        id: 20,
        startTime: "2030-12-10T18:00:00.000Z",
        endTime: "2030-12-10T20:15:00.000Z",
        theatreName: "Tampere Cinema",
        city: "Tampere",
        roomName: "Room 2",
        priceCents: 1495,
    },
];

async function mockSelectSeatsApis(
    page,
    occupiedSeats = [
        { row: 3, number: 25 },
        { row: 3, number: 26 },
    ],
    capacity = 100,
) {
    await page.route(
        (url) => url.pathname === "/api/movies/1",
        (route) =>
            route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(movie),
            }),
    );

    await page.route(
        (url) => url.pathname === "/api/movies/1/screenings",
        (route) =>
            route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify(screenings),
            }),
    );

    await page.route(
        (url) =>
            /^\/api\/screenings\/(10|20)\/seats(\/analyze)?$/.test(
                url.pathname,
            ),
        async (route) => {
            const request = route.request();
            const url = new URL(request.url());

            const screeningId = Number(url.pathname.split("/")[3]);

            const roomCapacity =
                screeningId === 10 ? capacity : 200;

            const occupied = screeningId === 10
                ? occupiedSeats
                : [{ row: 20, number: 185 }];

            const requestDetails = request.method() === "POST"
                ? request.postDataJSON()
                : {
                    ticketCount: Number(
                        url.searchParams.get("ticketCount") || 1,
                    ),
                };

            try {
                const data = analyzeSeatMap({
                    ...requestDetails,
                    capacity: roomCapacity,
                    occupiedSeats: occupied,
                });

                await route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify({
                        screeningId,
                        capacity: roomCapacity,
                        occupiedSeats: occupied,
                        ...data,
                    }),
                });
            } catch (error) {
                await route.fulfill({
                    status: error.status || 500,
                    contentType: "application/json",
                    body: JSON.stringify({
                        error: {
                            code: error.code,
                            message: error.message,
                        },
                    }),
                });
            }
        },
    );
}

test.describe("Select Seats Page", () => {
    test("renders the backend layout without changing room capacity or orientation", async ({
        page,
    }) => {
        await mockSelectSeatsApis(page, [], 105);

        await page.goto("/seats/1?screeningId=10");

        await expect(page.getByRole("heading", {
            name: "Large room \u00b7 105 seats",
            exact: true,
        })).toBeVisible();

        await expect(page.locator(".svg-seat")).toHaveCount(105);

        const ownerSeat = page.getByRole("button", {
            name: "Row 1 Seat 1 (owner)",
        });

        const oppositeSeat = page.getByRole("button", {
            name: /^Row 1 Seat 10 \(/,
        });

        const ownerX = Number(
            await ownerSeat.locator("rect").getAttribute("x"),
        );

        const oppositeX = Number(
            await oppositeSeat.locator("rect").getAttribute("x"),
        );

        expect(ownerX).toBeGreaterThan(oppositeX);

        const rowOneY = Number(
            await ownerSeat.locator("rect").getAttribute("y"),
        );
        const wheelchairSeat = page.locator(".svg-wheelchair-seat").first();
        await expect(wheelchairSeat).toHaveAttribute(
            "aria-label",
            "Wheelchair space W1 (available)",
        );
        const wheelchairY = Number(
            await wheelchairSeat.locator(".svg-wheelchair-seat-rect").getAttribute("y"),
        );
        const screenY = Number(
            await page.locator(".svg-screen-label").getAttribute("y"),
        );

        expect(wheelchairY).toBeGreaterThan(rowOneY);
        expect(wheelchairY).toBeLessThan(screenY);
    });

    test("supports wheelchair selection, cart storage and editing", async ({
        page,
    }) => {
        await mockSelectSeatsApis(page, [
            { row: 0, number: 2 },
        ]);

        await page.goto("/seats/1?screeningId=10");

        await expect(page.getByRole("button", {
            name: "Wheelchair space W2 (occupied)",
        })).toBeDisabled();

        await page.getByRole("button", {
            name: "Wheelchair space W1 (available)",
        }).click();

        await expect(page.getByRole("button", {
            name: "Wheelchair space W1 (selected)",
        })).toHaveAttribute("aria-pressed", "true");

        await page.getByRole("button", {
            name: /Proceed to cart/i,
        }).click();

        await expect(page).toHaveURL(/\/cart$/);

        await expect(
            page.getByText(/Wheelchair spaces W1/),
        ).toBeVisible();

        await page.getByRole("link", {
            name: "Edit seats",
        }).click();

        await expect(page.getByRole("button", {
            name: "Wheelchair space W1 (selected)",
        })).toHaveAttribute("aria-pressed", "true");
    });

    test("uses backend suggestions without removing wheelchair selections", async ({
        page,
    }) => {
        await mockSelectSeatsApis(page, []);

        await page.goto("/seats/1?screeningId=10");

        await page.getByRole("button", {
            name: "Wheelchair space W1 (available)",
        }).click();

        await page.getByRole("button", {
            name: "Increase ticket count",
        }).click();

        await expect(
            page.getByText("2 seats selected"),
        ).toBeVisible();

        await page.getByRole("button", {
            name: "Increase ticket count",
        }).click();

        await expect(
            page.getByText("3 seats selected"),
        ).toBeVisible();

        const expected = analyzeSeatMap({
            capacity: 100,
            ticketCount: 2,
        }).suggestedSeats;

        for (const seat of expected) {
            await expect(page.getByRole("button", {
                name: `Row ${seat.row} Seat ${seat.number} (selected)`,
            })).toHaveAttribute("aria-pressed", "true");
        }

        await expect(page.getByRole("button", {
            name: "Wheelchair space W1 (selected)",
        })).toHaveAttribute("aria-pressed", "true");
    });

    test("refreshes availability when a selected seat becomes occupied", async ({
        page,
    }) => {
        const occupiedSeats = [];

        await mockSelectSeatsApis(page, occupiedSeats);
        await page.goto("/seats/1?screeningId=10");

        await page.getByRole("button", {
            name: "Row 2 Seat 15 (available)",
        }).click();

        await expect(
            page.getByText("1 seat selected"),
        ).toBeVisible();

        // Simulate another customer occupying the selected seat.
        occupiedSeats.push({ row: 2, number: 15 });

        await page.getByRole("button", {
            name: /^Row 2 Seat 16 \(/,
        }).click();

        await expect(page.getByRole("button", {
            name: "Row 2 Seat 15 (occupied)",
        })).toHaveAttribute("aria-disabled", "true");

        await expect(page.getByRole("button", {
            name: "Row 2 Seat 16 (selected)",
        })).toHaveAttribute("aria-pressed", "true");

        await expect(
            page.getByText(/Some previously selected seats are no longer available/),
        ).toBeVisible();
    });

    test("disables seat selection when availability fails and recovers on retry", async ({
        page,
    }) => {
        await mockSelectSeatsApis(page);

        let availabilityUnavailable = true;

        await page.route(
            (url) => url.pathname === "/api/screenings/10/seats",
            async (route) => {
                if (availabilityUnavailable) {
                    await route.fulfill({
                        status: 503,
                        contentType: "application/json",
                        body: JSON.stringify({
                            error: {
                                message: "Seat availability is unavailable.",
                            },
                        }),
                    });
                } else {
                    await route.fallback();
                }
            },
        );

        await page.goto("/seats/1?screeningId=10");

        await expect(
            page.getByText("Seat availability is unavailable."),
        ).toBeVisible();

        await expect(page.locator(".seats-svg-wrapper")).toHaveCount(0);

        await expect(
            page.getByRole("button", { name: "Increase ticket count" }),
        ).toBeDisabled();

        await expect(
            page.getByRole("button", { name: "Decrease ticket count" }),
        ).toBeDisabled();

        await expect(
            page.getByRole("button", { name: /Proceed to cart/i }),
        ).toBeDisabled();

        availabilityUnavailable = false;

        await page.getByRole("button", {
            name: "Retry loading seats",
        }).click();

        await expect(page.locator(".seats-svg-wrapper")).toBeVisible();

        await expect(
            page.getByRole("button", { name: "Increase ticket count" }),
        ).toBeEnabled();

        await page.getByRole("button", {
            name: "Row 2 Seat 15 (available)",
        }).click();

        await expect(
            page.getByRole("button", { name: /Proceed to cart/i }),
        ).toBeEnabled();
    });

    test("restores the cart item's selected seats when editing it", async ({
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
                        posterUrl:
                            "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=",
                        theatre: "Oulu Cinema · Room 1",
                        showtime: "09 Dec 2030 · 19:00",
                        seats: [
                            { row: 2, number: 15 },
                            { row: 2, number: 16 },
                        ],
                        priceCents: 2980,
                    },
                ]),
            );
        });
        await mockSelectSeatsApis(page);
        await page.goto("/cart");

        await page.getByRole("link", { name: "Edit seats" }).click();

        await expect(page).toHaveURL(/\/seats\/1\?screeningId=10$/);
        await expect(
            page.getByRole("button", { name: "Row 2 Seat 15 (selected)" }),
        ).toHaveAttribute("aria-pressed", "true");
        await expect(
            page.getByRole("button", { name: "Row 2 Seat 16 (selected)" }),
        ).toHaveAttribute("aria-pressed", "true");
    });

    test("does not restore a selected seat that became occupied", async ({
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
                ]),
            );
        });
        await mockSelectSeatsApis(page, [
            { row: 2, number: 15 },
            { row: 3, number: 25 },
        ]);
        await page.goto("/cart");

        await page.getByRole("link", { name: "Edit seats" }).click();

        await expect(page.getByRole("alert")).toContainText(
            "Some previously selected seats are no longer available",
        );
        await expect(
            page.getByRole("button", { name: "Row 2 Seat 15 (occupied)" }),
        ).toHaveAttribute("aria-disabled", "true");
        await expect(
            page.getByRole("button", { name: "Row 2 Seat 16 (selected)" }),
        ).toHaveAttribute("aria-pressed", "true");
    });

    test("Renders SVG seat map with screen at bottom near Seat 1 and enforces owner seat lock", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await mockSelectSeatsApis(page);

        await page.goto("/seats/1");

        await expect(
            page.getByRole("heading", { name: "Select seats" }),
        ).toBeVisible();
        await expect(page.getByText("Small room · 100 seats")).toBeVisible();
        await expect(page.locator(".svg-screen-label")).toHaveText(
            "SCREEN · FRONT",
        );

        // Owner Seat #1 is disabled
        const ownerSeat = page.getByRole("button", {
            name: "Row 1 Seat 1 (owner)",
        });
        await expect(ownerSeat).toHaveAttribute("aria-disabled", "true");

        // Select two available seats and proceed to cart
        await page
            .getByRole("button", { name: "Row 2 Seat 15 (available)" })
            .click();
        await page
            .getByRole("button", { name: "Row 2 Seat 16 (available)" })
            .click();

        await expect(page.getByText("2 seats selected")).toBeVisible();

        const bookingRequests = [];
        page.on("request", (request) => {
            if (new URL(request.url()).pathname === "/api/bookings") {
                bookingRequests.push(request.url());
            }
        });

        await page.getByRole("button", { name: /Proceed to cart/i }).click();
        await expect(page).toHaveURL(/\/cart$/);
        await expect(
            page.getByRole("heading", { name: "Shang-Chi" }),
        ).toBeVisible();
        await expect(page.getByText(/Row 2 · Seats 15, 16/)).toBeVisible();
        await expect(page.locator(".order-total dd"))
            .toHaveText(/26,00\s*\u20ac/);
        expect(bookingRequests).toHaveLength(0);
    });

    test("Displays non-blocking warning when selection isolates an empty seat", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await mockSelectSeatsApis(page);

        await page.goto("/seats/1");

        // Seat 3 leaves Seat 2 isolated between Owner Seat 1 and Seat 3
        await page
            .getByRole("button", { name: "Row 1 Seat 3 (isolated-warning)" })
            .click();

        await expect(page.locator(".seats-warning-banner")).toBeVisible();
        await expect(
            page.getByRole("button", { name: /Proceed to cart/i }),
        ).toBeEnabled();

        await page
            .getByRole("button", { name: "Row 1 Seat 3 (selected)" })
            .click();

        await expect(page.locator(".seats-warning-banner")).toBeHidden();
    });

    test("Renders 200-seat large room and blocks occupied seats", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await mockSelectSeatsApis(page);

        (url) => url.pathname === "/api/screenings/20/seats"

        await page.goto("/seats/1?screeningId=20");

        await expect(page.getByText("Large room · 200 seats")).toBeVisible();
        const occupiedSeat = page.getByRole("button", {
            name: "Row 20 Seat 185 (occupied)",
        });
        await expect(occupiedSeat).toHaveAttribute("aria-disabled", "true");
    });
});
