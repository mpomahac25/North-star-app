import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test.describe("Header authentication controls", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.route("**/api/movies/now-showing", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([]),
      }),
    );
  });

  test("automatically advances the desktop auth feature through now-showing movies", async ({
    page,
  }) => {
    await page.clock.install();
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Authentication required." }),
      }),
    );
    await page.route("**/api/movies/now-showing", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: 1,
            imdbId: "tt0000001",
            title: "First Feature",
            releaseYear: 2026,
            posterUrl: null,
            screenings: [{ id: 11 }],
          },
          {
            id: 2,
            imdbId: "tt0000002",
            title: "Second Feature",
            releaseYear: 2026,
            posterUrl: null,
            screenings: [{ id: 12 }],
          },
        ]),
      }),
    );

    await page.goto("/login");

    const featurePanel = page.locator(".auth-feature-panel");
    await expect(featurePanel).toBeVisible();
    await expect(featurePanel).toContainText("First Feature (2026)");
    await expect(featurePanel.getByRole("button")).toHaveCount(0);

    await page.clock.fastForward(5000);
    await expect(featurePanel).toContainText("Second Feature (2026)");
  });

  test("shows an empty state when no movies have upcoming screenings", async ({
    page,
  }) => {
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Authentication required." }),
      }),
    );

    await page.goto("/login");

    await expect(page.locator(".auth-feature-caption")).toContainText(
      "No movies with upcoming screenings are available yet.",
    );
  });

  test("shows a clear unavailable state if the movie request fails", async ({
    page,
  }) => {
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Authentication required." }),
      }),
    );
    await page.route("**/api/movies/now-showing", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Movie catalogue unavailable." }),
      }),
    );

    await page.goto("/register");

    await expect(page.locator(".auth-feature-caption")).toContainText(
      "Movie highlights are currently unavailable.",
    );
  });

  test("keeps the movie feature static when reduced motion is requested", async ({
    page,
  }) => {
    await page.clock.install();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Authentication required." }),
      }),
    );
    await page.route("**/api/movies/now-showing", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          {
            id: 1,
            imdbId: "tt0000001",
            title: "Still Feature",
            releaseYear: 2026,
            posterUrl: null,
            screenings: [{ id: 11 }],
          },
          {
            id: 2,
            imdbId: "tt0000002",
            title: "Next Feature",
            releaseYear: 2026,
            posterUrl: null,
            screenings: [{ id: 12 }],
          },
        ]),
      }),
    );

    await page.goto("/login");
    const featurePanel = page.locator(".auth-feature-panel");
    await expect(featurePanel).toContainText("Still Feature (2026)");
    await page.clock.fastForward(10000);
    await expect(featurePanel).toContainText("Still Feature (2026)");
  });

  test("leaves the desktop movie feature hidden on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Authentication required." }),
      }),
    );

    await page.goto("/login");

    await expect(page.locator(".auth-feature-panel")).toBeHidden();
    await expect(
      page.getByRole("heading", { name: "Sign in to Rio" }),
    ).toBeVisible();
  });

  test("shows Google sign-in when the visitor is signed out", async ({
    page,
  }) => {
    await page.route("**/api/auth/me", (route) =>
        route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({ error: "Authentication required." }),
        }),
    );
    await page.route("**/api/movies", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [], total: 0, page: 1, limit: 10 }),
      }),
    );

    await page.goto("/");

    const header = page.locator(".top-nav-right");
    const signIn = header.getByRole("link", { name: "Sign in" });
    await expect(signIn).toBeVisible();
    await expect(signIn).toHaveAttribute("href", "/login");
    await expect(page.locator(".desktop-greeting")).toHaveCount(0);
  });

  test("shows the nickname and signs out from the profile page", async ({
    page,
  }) => {
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: {
            id: 23,
            username: "google_123456",
            email: "viewer@example.test",
            displayName: "Rio Viewer",
            emailVerified: true,
          },
        }),
      }),
    );
    await page.route("**/api/auth/logout", (route) =>
      route.fulfill({ status: 204 }),
    );
    await page.route("**/api/movies", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [], total: 0, page: 1, limit: 10 }),
      }),
    );

    await page.goto("/");

    const header = page.locator(".top-nav-right");
    await expect(header.getByText("Rio Viewer", { exact: true })).toBeVisible();
    await expect(page.locator(".desktop-greeting .username")).toHaveText(
      "Rio Viewer",
    );
    await page.goto("/profile");
    await expect(
      page.getByRole("heading", { name: "Profile & settings" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    const logoutDialog = page.getByRole("dialog", { name: "Sign out?" });
    await expect(logoutDialog).toBeVisible();
    await logoutDialog.getByRole("button", { name: "Sign out" }).click();
    await expect(header.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(page.locator(".desktop-greeting")).toHaveCount(0);
  });

  test("protects the profile and supports editing profile details", async ({
    page,
  }) => {
    let profileUpdateBody;
    let emailChangeBody;
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: {
            id: 24,
            username: "viewer",
            email: "viewer@example.test",
            displayName: "Rio Viewer",
            emailVerified: true,
            isAdmin: false,
          },
        }),
      }),
    );
    await page.route("**/api/auth/profile", (route) => {
      profileUpdateBody = route.request().postDataJSON();
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: {
            id: 24,
            username: "viewer",
            email: "viewer@example.test",
            displayName: "Updated Viewer",
            emailVerified: true,
            isAdmin: false,
          },
        }),
      });
    });
    await page.route("**/api/auth/email-change", (route) => {
      emailChangeBody = route.request().postDataJSON();
      return route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          message: "Confirmation sent.",
          pendingEmail: "new-viewer@example.test",
        }),
      });
    });

    await page.goto("/profile");
    await expect(
      page.getByRole("heading", { name: "Profile & settings" }),
    ).toBeVisible();
    await expect(page.getByLabel("Display name")).toBeDisabled();
    await page.getByRole("button", { name: "Edit nickname" }).click();
    await expect(page.getByLabel("Display name")).toBeEnabled();
    await page.getByLabel("Display name").fill("Updated Viewer");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status")).toContainText(
      "Your display name has been updated.",
    );
    await expect(page.getByLabel("Display name")).toBeDisabled();
    expect(profileUpdateBody).toEqual({ displayName: "Updated Viewer" });

    await page.getByLabel("New email address").fill("new-viewer@example.test");
    await page.getByRole("button", { name: "Send confirmation" }).click();
    await expect(page.getByRole("status")).toContainText(
      "A confirmation link was sent to new-viewer@example.test",
    );
    expect(emailChangeBody).toEqual({ newEmail: "new-viewer@example.test" });
  });

  test("redirects signed-out visitors from the profile to sign in", async ({
    page,
  }) => {
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Authentication required." }),
      }),
    );

    await page.goto("/profile");

    await expect(page).toHaveURL(/\/login$/);
    await expect(
      page.getByRole("heading", { name: "Sign in to Rio" }),
    ).toBeVisible();
  });

  test("keeps login and registration as separate routes with Google sign-in", async ({
    page,
  }) => {
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Authentication required." }),
      }),
    );

    await page.goto("/login");
    await expect(
      page.getByRole("heading", { name: "Sign in to Rio" }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Continue with Google" }),
    ).toHaveAttribute("href", "/api/auth/google");
    await page.getByRole("link", { name: "Create an account" }).click();

    await expect(page).toHaveURL(/\/register$/);
    await expect(
      page.getByRole("heading", { name: "Create your account" }),
    ).toBeVisible();
    await expect(page.getByLabel("Username")).toBeVisible();
    await expect(page.getByLabel("Email")).toBeVisible();
    await expect(page.getByLabel("Password")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Sign up with Google" }),
    ).toHaveAttribute("href", "/api/auth/google");
  });

  test("explains how to continue when Google email belongs to an existing account", async ({
    page,
  }) => {
    await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: "Authentication required." }),
    }),
    );

    await page.goto("/login?authError=google-account-exists");

    await expect(
      page.getByRole("status").filter({
        hasText: "Google sign-in found an existing Rio account",
      }),
    ).toBeVisible();
    await expect(page.getByLabel("Username or email")).toBeVisible();
    await expect(page.getByLabel("Password")).toBeVisible();
  });

  test("shows password requirements and offers sign-in after registration conflicts", async ({
    page,
  }) => {
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Authentication required." }),
      }),
    );
    await page.route("**/api/auth/register", (route) =>
      route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          error: "An account with that username or email already exists.",
        }),
      }),
    );

    await page.goto("/register");
    const passwordInput = page.getByLabel("Password");
    const passwordRequirements = page.locator("#auth-password-hint li");
    await expect(passwordInput).toHaveAttribute("minlength", "12");
    await expect(passwordRequirements).toHaveCount(5);
    await page.getByLabel("Username").fill("existing-user");
    await page.getByLabel("Email").fill("existing@example.test");
    await passwordInput.fill("RioTestPassword!123");
    for (const requirement of [
      "12 to 128 characters",
      "At least one uppercase letter",
      "At least one lowercase letter",
      "At least one number",
      "At least one symbol",
    ]) {
      await expect(
        passwordRequirements.filter({ hasText: requirement }),
      ).toHaveClass(/is-met/);
    }
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(
      page.getByRole("alert").filter({
        hasText: "An account with that username or email already exists.",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Sign in to your account" }),
    ).toHaveAttribute("href", "/login");
  });

  test("shows the verification flow and supports requesting another email", async ({
    page,
  }) => {
    let registrationRequestBody;
    let resendRequestBody;
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Authentication required." }),
      }),
    );
    await page.route("**/api/auth/register", (route) => {
      registrationRequestBody = route.request().postDataJSON();
      return route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          message: "Check your email for a link to verify your account.",
        }),
      });
    });
    await page.route("**/api/auth/resend-verification", (route) => {
      resendRequestBody = route.request().postDataJSON();
      return route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          message:
            "If the address belongs to an unverified account, a verification email will be sent.",
        }),
      });
    });

    await page.goto("/register");
    await page.getByLabel("Username").fill("email_viewer");
    await page.getByLabel("Email").fill("viewer@example.test");
    await page.getByLabel("Password").fill("RioTestPassword!123");
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL(/\/verify-email$/);
    await expect(page.getByRole("status")).toContainText("Check your inbox");
    await expect(page.locator('input[type="email"]')).toHaveCount(0);
    expect(registrationRequestBody).toMatchObject({
      email: "viewer@example.test",
    });
    await page
      .getByRole("button", { name: "Resend verification email" })
      .click();
    expect(resendRequestBody).toEqual({ email: "viewer@example.test" });
    await expect(page.getByRole("status")).toContainText(
      "If the address belongs to an unverified account",
    );
  });

  test("confirms an email using its single-use verification link", async ({
    page,
  }) => {
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Authentication required." }),
      }),
    );
    await page.route("**/api/auth/verify-email", (route) =>
      route.fulfill({ status: 204 }),
    );

    await page.goto(`/verify-email?token=${"a".repeat(64)}`);
    await expect(page.locator('input[type="email"]')).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Resend verification email" }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Verify email" }).click();
    await expect(page.getByRole("status")).toContainText(
      "Your email is verified",
    );
  });

  test("allows resending verification after signing in with a username", async ({
    page,
  }) => {
    let resendRequestBody;
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ error: "Authentication required." }),
      }),
    );
    await page.route("**/api/auth/login", (route) =>
      route.fulfill({
        status: 403,
        contentType: "application/json",
        body: JSON.stringify({
          code: "EMAIL_VERIFICATION_REQUIRED",
          error: "Verify your email address before signing in.",
          email: "viewer@example.test",
        }),
      }),
    );
    await page.route("**/api/auth/resend-verification", (route) => {
      resendRequestBody = route.request().postDataJSON();
      return route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify({
          message:
            "If the address belongs to an unverified account, a verification email will be sent.",
        }),
      });
    });

    await page.goto("/login");
    await page.getByLabel("Username or email").fill("viewer");
    await page.getByLabel("Password").fill("RioTestPassword!123");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("link", { name: "Request a verification email" }).click();
    await page
      .getByRole("button", { name: "Resend verification email" })
      .click();

    expect(resendRequestBody).toEqual({ email: "viewer@example.test" });
  });

  test("requires verification for password registration through the real services", async ({
    page,
  }) => {
    test.skip(
      !process.env.DB_TEST_URL ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(process.env.EMAIL_E2E_TO || ""),
      "Set DB_TEST_URL and a deliverable EMAIL_E2E_TO to run the full-stack email scenario.",
    );
    test.setTimeout(30000);

    const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
    const username = `e2e_${suffix}`;
    const [localPart, domain] = process.env.EMAIL_E2E_TO.split("@");
    const email = `${localPart}+${suffix}@${domain}`;
    const password = "RioTestPassword!123";

    await page.goto("/register");
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL(/\/verify-email$/);
    await expect(page.getByRole("status")).toContainText("Check your inbox");
    expect(
      (await page.context().cookies()).some(
        (cookie) => cookie.name === "rio_session",
      ),
    ).toBe(false);

    await page.goto("/login");
    await page.getByLabel("Username or email").fill(username);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toHaveText(
      "Verify your email address before signing in.",
    );
    await expect(
      page.getByRole("link", { name: "Request a verification email" }),
    ).toBeVisible();
  });

test("shows the assigned profile avatar in the desktop header", async ({
    page,
  }) => {
    const allasAvatarUrl =
      "https://a3s.fi/swift/v1/rio-theaters-avatars/avatar-3.svg";

    await page.route(allasAvatarUrl, (route) =>
      route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"></svg>',
      }),
    );
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: {
            id: 24,
            username: "cinephile",
            email: "cinephile@example.test",
            avatarUrl: allasAvatarUrl,
          },
        }),
      }),
    );
    await page.route("**/api/movies", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [], total: 0, page: 1, limit: 10 }),
      }),
    );

    await page.goto("/");

    const avatar = page.locator(".top-nav-right .top-avatar-image");
    await expect(avatar).toBeVisible();
    await expect(avatar).toHaveAttribute("src", allasAvatarUrl);
  });

  test("falls back to the user initial when the avatar image fails to load", async ({
    page,
  }) => {
    const missingAvatarUrl =
      "https://a3s.fi/swift/v1/rio-theaters-avatars/missing-avatar.svg";

    await page.route(missingAvatarUrl, (route) =>
      route.fulfill({ status: 404 }),
    );
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          user: {
            id: 25,
            username: "viewer",
            email: "viewer@example.test",
            avatarUrl: missingAvatarUrl,
          },
        }),
      }),
    );
    await page.route("**/api/movies", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ items: [], total: 0, page: 1, limit: 10 }),
      }),
    );

    await page.goto("/");

    await expect(page.locator(".top-nav-right .top-avatar-image")).toHaveCount(0);
    await expect(
      page.locator(".top-nav-right .top-avatar-placeholder"),
    ).toHaveText("V");
  });
});
