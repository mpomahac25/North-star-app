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
        body: JSON.stringify(screeningIds.map((id) => ({ id }))),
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

    await expect(page.getByRole("status")).toContainText(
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

    await expect(page.getByRole("status")).toContainText(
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
    await expect(page.getByText(/95,98\s*€/)).toBeVisible();
    await expect(page.getByText(/0,99\s*€/)).toBeVisible();
    await expect(page.locator(".order-total dd")).toHaveText(/96,97\s*€/);
    await expect(page.locator(".checkout-total strong")).toHaveText(
      /96,97\s*€/,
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
    await expect(page.locator(".summary-total-value")).toHaveText(/96,97\s*€/);
    await expect(page.getByLabel("Booking ID")).toHaveText("No active booking");
    await expect(
      page.getByRole("button", { name: "Proceed to Stripe Checkout" }),
    ).toBeDisabled();
    await expect(page.getByRole("status")).toContainText(
      "seats have not been reserved yet",
    );
    expect(paymentRequests).toHaveLength(0);

    await page.reload();
    await expect(page.getByText("Row 2 · Seats 15, 16")).toBeVisible();
    await expect(page.locator(".summary-total-value")).toHaveText(/96,97\s*€/);

    await page.getByRole("link", { name: "Back to Cart" }).click();
    await expect(page).toHaveURL(/\/cart$/);

    await page.getByRole("button", { name: "Remove" }).first().click();

    await expect(page.getByText("1 booking · 2 tickets")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Shang-Chi" })).toHaveCount(
      0,
    );
    await expect(page.locator(".order-total dd")).toHaveText(/48,98\s*€/);
    await expect(page.locator(".checkout-total strong")).toHaveText(
      /48,98\s*€/,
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
});
