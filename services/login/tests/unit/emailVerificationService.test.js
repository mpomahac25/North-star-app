import { createHash } from "node:crypto";
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { createEmailVerificationService } from "../../email/emailVerificationService.js";

const previousFrontendUrl = process.env.FRONTEND_URL;

afterEach(() => {
  if (previousFrontendUrl === undefined) delete process.env.FRONTEND_URL;
  else process.env.FRONTEND_URL = previousFrontendUrl;
});

describe("email verification service", () => {
  test("stores only a token hash and sends a 24-hour verification link", async () => {
    process.env.FRONTEND_URL = "http://localhost:3000/";
    const user = {
      id: 17,
      username: "viewer",
      email: "viewer@example.test",
    };
    const persistence = {
      saveEmailVerificationToken: jest.fn().mockResolvedValue(user),
    };
    const sendEmail = jest.fn().mockResolvedValue(undefined);
    const assertConfigured = jest.fn().mockResolvedValue(undefined);
    const service = createEmailVerificationService(persistence, sendEmail, assertConfigured);
    const startedAt = Date.now();

    await service.sendAccountVerificationEmail(user);

    const [{ verificationUrl }] = sendEmail.mock.calls[0];
    const url = new URL(verificationUrl);
    const token = url.searchParams.get("token");
    const [{ tokenHash, expiresAt }] =
      persistence.saveEmailVerificationToken.mock.calls[0];
    expect(url.origin).toBe("http://localhost:3000");
    expect(url.pathname).toBe("/verify-email");
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(tokenHash).not.toBe(token);
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(startedAt);
    expect(new Date(expiresAt).getTime()).toBeLessThanOrEqual(
      startedAt + 24 * 60 * 60 * 1000 + 1000,
    );
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: user.email,
        username: user.username,
      }),
    );
    expect(assertConfigured).toHaveBeenCalledTimes(1);
  });

  test("does not persist a verification token when backend email is unconfigured", async () => {
    const persistence = { saveEmailVerificationToken: jest.fn() };
    const service = createEmailVerificationService(persistence, jest.fn(),
      jest.fn().mockRejectedValue(new Error("Email unavailable")));
    await expect(service.sendAccountVerificationEmail({ id: 17 })).rejects.toThrow("Email unavailable");
    expect(persistence.saveEmailVerificationToken).not.toHaveBeenCalled();
  });

  test("hashes the supplied token before consuming it", async () => {
    const persistence = {
      verifyEmailToken: jest.fn().mockResolvedValue(undefined),
    };
    const service = createEmailVerificationService(persistence, jest.fn());
    const token = "b".repeat(64);

    await service.verifyEmailToken(token);

    expect(persistence.verifyEmailToken).toHaveBeenCalledWith(
      createHash("sha256").update(token).digest("hex"),
    );
  });

  test("rejects malformed verification tokens without contacting persistence", async () => {
    const persistence = { verifyEmailToken: jest.fn() };
    const service = createEmailVerificationService(persistence, jest.fn());

    await expect(service.verifyEmailToken("not-a-token")).rejects.toMatchObject(
      {
        status: 400,
      },
    );
    expect(persistence.verifyEmailToken).not.toHaveBeenCalled();
  });
});
