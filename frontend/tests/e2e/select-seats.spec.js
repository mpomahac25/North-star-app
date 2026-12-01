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

async function mockSelectSeatsApis(
  page,
  occupiedSeats = [
    { row: 3, number: 25 },
    { row: 3, number: 26 },
  ],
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
    (url) => url.pathname === "/api/screenings/10/seats",
    (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          screeningId: 10,
          capacity: 100,
          occupiedSeats,
          reservedSeats: [{ row: 1, number: 1 }],
        }),
      }),
  );
}

test.describe("Select Seats Page", () => {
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
    await expect(page.locator(".order-total dd")).toHaveText(/30,79\s*€/);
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
  });

  test("Renders 200-seat large room and blocks occupied seats", async ({
    page,
  }) => {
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

    await expect(page.getByText("Large room · 200 seats")).toBeVisible();
    const occupiedSeat = page.getByRole("button", {
      name: "Row 20 Seat 185 (occupied)",
    });
    await expect(occupiedSeat).toHaveAttribute("aria-disabled", "true");
  });
});
