import { expect, test } from "@playwright/test";

test.describe("Shopping cart", () => {
  test("shows booking totals, offers checkout and supports removing tickets", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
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

    await page.getByRole("button", { name: "Remove" }).click();
    await expect(
      page.getByRole("heading", { name: "Your cart is empty" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Explore movies" }),
    ).toHaveAttribute("href", "/explore");
  });
});
