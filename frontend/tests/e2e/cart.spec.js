import { expect, test } from "@playwright/test";

test.describe("Shopping cart", () => {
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

    await expect(
      page.getByRole("button", { name: "Proceed to checkout" }),
    ).toBeDisabled();
    await expect(page.getByRole("status")).toHaveText(
      "Checkout is not available yet.",
    );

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
