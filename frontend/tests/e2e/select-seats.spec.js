import { test, expect } from "@playwright/test";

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
    },
    {
        id: 20,
        startTime: "2030-12-10T18:00:00.000Z",
        endTime: "2030-12-10T20:15:00.000Z",
        theatreName: "Tampere Cinema",
        city: "Tampere",
        roomName: "Room 2",
    },
];

async function mockSelectSeatsApis(page) {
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
        (url) => url.pathname === "/api/screenings/10/seats",
        (route) =>
            route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify({
                    screeningId: 10,
                    capacity: 100,
                    occupiedSeats: [
                        { row: 3, number: 25 },
                        { row: 3, number: 26 },
                        { row: 5, number: 50 },
                    ],
                    reservedSeats: [{ row: 1, number: 1 }],
                }),
            }),
    );

    await page.route(
        (url) => url.pathname === "/api/bookings",
        (route) =>
            route.fulfill({
                status: 201,
                contentType: "application/json",
                body: JSON.stringify({
                    bookingId: 555,
                    screeningId: 10,
                    email: "guest@riocinema.fi",
                    seats: [
                        { row: 2, number: 15 },
                        { row: 2, number: 16 },
                    ],
                    amountCents: 2980,
                    currency: "eur",
                    status: "held",
                    holdExpiresAt: "2030-12-09T16:15:00.000Z",
                }),
            }),
    );
}

test.describe("Select Seats Page", () => {
    test("Renders SVG seat map with front wheelchair spaces and screen at bottom near Seat 1", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await mockSelectSeatsApis(page);

        await page.goto("/seats/1");

        await expect(page.getByRole("heading", { name: "Select seats" })).toBeVisible();
        await expect(page.getByText("Small room · 100 seats + 10 wheelchair")).toBeVisible();
        await expect(page.locator(".svg-screen-label")).toHaveText("SCREEN · FRONT");

        // No warning banner on initial load even when pre-existing occupied seats leave gaps
        await expect(page.locator(".seats-warning-banner")).toHaveCount(0);

        // Wheelchair row sits below Row 1 and above the screen
        const row1Box = await page.getByRole("button", { name: "Row 1 Seat 1 (owner)" }).boundingBox();
        const wcBox = await page.getByRole("button", { name: "Wheelchair space W1 (available)" }).boundingBox();
        const screenBox = await page.locator(".svg-screen-label").boundingBox();
        expect(wcBox.y).toBeGreaterThan(row1Box.y);
        expect(wcBox.y).toBeLessThan(screenBox.y);

        // Owner Seat #1 is disabled
        const ownerSeat = page.getByRole("button", { name: "Row 1 Seat 1 (owner)" });
        await expect(ownerSeat).toHaveAttribute("aria-disabled", "true");

        // Select two available seats and proceed to cart
        await page.getByRole("button", { name: "Row 2 Seat 15 (available)" }).click();
        await page.getByRole("button", { name: "Row 2 Seat 16 (available)" }).click();

        await expect(page.getByText("2 seats selected")).toBeVisible();

        await page.getByRole("button", { name: /Proceed to cart/i }).click();
        await expect(page).toHaveURL(/\/cart$/);
    });

    test("Shows non-blocking warning when selection isolates a seat and clears it when deselected", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await mockSelectSeatsApis(page);

        await page.goto("/seats/1");
        await expect(page.locator(".seats-warning-banner")).toHaveCount(0);

        // Seat 3 leaves Seat 2 isolated between Owner Seat 1 and Seat 3
        await page.getByRole("button", { name: "Row 1 Seat 3 (isolated-warning)" }).click();
        await expect(page.locator(".seats-warning-banner")).toBeVisible();
        await expect(page.getByRole("button", { name: /Proceed to cart/i })).toBeEnabled();

        // Deselecting Seat 3 removes the isolated seat gap and hides the warning banner
        await page.getByRole("button", { name: "Row 1 Seat 3 (selected)" }).click();
        await expect(page.locator(".seats-warning-banner")).toHaveCount(0);
    });

    test("Supports wheelchair spaces, 50% child discount, and >6 tickets online-payment notice", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await mockSelectSeatsApis(page);

        await page.goto("/seats/1");

        // Select wheelchair space W1 and a standard seat
        await page.getByRole("button", { name: "Wheelchair space W1 (available)" }).click();
        await expect(page.locator(".seats-chip--wheelchair")).toHaveText("W1");

        await page.getByRole("button", { name: "Row 2 Seat 15 (available)" }).click();
        await expect(page.locator(".seats-total-value")).toHaveText("29,80 €");

        // Apply 50% child discount to one ticket
        await page.getByRole("button", { name: "Increase child tickets" }).click();
        await expect(page.getByText("Child tickets (50% off)")).toBeVisible();
        await expect(page.locator(".seats-total-value")).toHaveText("22,35 €");

        // Select 5 more seats (7 total) to trigger the >6 tickets immediate payment notice
        await page.getByRole("button", { name: "Row 2 Seat 16 (available)" }).click();
        await page.getByRole("button", { name: "Row 2 Seat 17 (available)" }).click();
        await page.getByRole("button", { name: "Row 2 Seat 18 (available)" }).click();
        await page.getByRole("button", { name: "Row 2 Seat 19 (available)" }).click();
        await page.getByRole("button", { name: "Row 4 Seat 35 (available)" }).click();

        await expect(page.getByText("7 seats selected")).toBeVisible();
        await expect(page.locator(".seats-bulk-notice")).toContainText(
            "Orders with more than 6 tickets require immediate online payment at checkout.",
        );
    });

    test("Renders 200-seat large room and blocks occupied seats", async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 800 });
        await mockSelectSeatsApis(page);

        await page.route(
            (url) => url.pathname === "/api/screenings/20/seats",
            (route) =>
                route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify({
                        screeningId: 20,
                        capacity: 200,
                        occupiedSeats: [{ row: 20, number: 185 }],
                        reservedSeats: [{ row: 1, number: 1 }],
                    }),
                }),
        );

        await page.goto("/seats/1?screeningId=20");

        await expect(page.getByText("Large room · 200 seats + 10 wheelchair")).toBeVisible();
        const occupiedSeat = page.getByRole("button", { name: "Row 20 Seat 185 (occupied)" });
        await expect(occupiedSeat).toHaveAttribute("aria-disabled", "true");
    });
});
