import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { createInternalAuthRouter } from "../../routes/internalAuthRoutes.js";

const authService = {
  createPasswordUser: jest.fn(),
  findOrCreateGoogleUser: jest.fn(),
  saveEmailVerificationToken: jest.fn(),
  issueEmailVerificationToken: jest.fn(),
  verifyEmailToken: jest.fn(),
  createSession: jest.fn(),
  findSession: jest.fn(),
  revokeSession: jest.fn(),
};
const app = express();
app.use(express.json());
app.use("/api/internal/auth", createInternalAuthRouter(authService));

describe("Internal auth persistence routes", () => {
  beforeEach(() => {
    for (const mock of Object.values(authService)) mock.mockReset();
  });

  test("creates an OAuth user without an internal API key and disables caching", async () => {
    const user = { id: 12, email: "user@example.test" };
    authService.findOrCreateGoogleUser.mockResolvedValueOnce(user);

    const response = await request(app)
      .post("/api/internal/auth/google-users")
      .send({ subject: "google-subject", email: "user@example.test" })
      .expect(200);

    expect(response.body).toEqual({ user });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(authService.findOrCreateGoogleUser).toHaveBeenCalledWith({
      subject: "google-subject",
      email: "user@example.test",
      displayName: null,
      avatarUrl: null,
    });
  });

  test("continues to reject invalid persistence input", async () => {
    const response = await request(app)
      .post("/api/internal/auth/google-users")
      .send({ subject: "", email: "not-an-email" })
      .expect(400);

    expect(response.body.error).toMatch(/valid Google subject and email/i);
    expect(authService.findOrCreateGoogleUser).not.toHaveBeenCalled();
  });

  test.each([
    "12345678",
    "Password!123",
    "123456789012",
    "aaaaaaaaaaaa",
    "secure word 123!",
    "SECURE WORD 123!",
    "Secure word only!",
    "SecureWord12345",
  ])("rejects weak password input %s for persistence", async (password) => {
    await request(app)
      .post("/api/internal/auth/password-users")
      .send({
        username: "viewer",
        email: "viewer@example.test",
        password,
      })
      .expect(400)
      .expect(({ body }) => {
        expect(body.code).toBe("PASSWORD_REQUIREMENTS_NOT_MET");
      });

    expect(authService.createPasswordUser).not.toHaveBeenCalled();
  });

  test("accepts a password meeting all character-class requirements", async () => {
    const user = { id: 21, username: "viewer", email: "viewer@example.test" };
    authService.createPasswordUser.mockResolvedValueOnce(user);

    const response = await request(app)
      .post("/api/internal/auth/password-users")
      .send({
        username: "viewer",
        email: "viewer@example.test",
        password: "Calm violet evenings 7!",
      })
      .expect(201);

    expect(response.body).toEqual({ user });
    expect(authService.createPasswordUser).toHaveBeenCalledWith({
      username: "viewer",
      email: "viewer@example.test",
      password: "Calm violet evenings 7!",
    });
  });

  test("stores a verification token hash for an existing pending account", async () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    const user = { id: 12, email: "user@example.test" };
    authService.saveEmailVerificationToken.mockResolvedValueOnce(user);

    const response = await request(app)
      .post("/api/internal/auth/email-verification-tokens")
      .send({ userId: 12, tokenHash: "a".repeat(64), expiresAt })
      .expect(201);

    expect(response.body).toEqual({ user });
    expect(authService.saveEmailVerificationToken).toHaveBeenCalledWith({
      userId: 12,
      tokenHash: "a".repeat(64),
      expiresAt,
    });
  });

  test("consumes a valid email verification token hash", async () => {
    authService.verifyEmailToken.mockResolvedValueOnce({ id: 12 });

    await request(app)
      .post("/api/internal/auth/email-verification")
      .send({ tokenHash: "b".repeat(64) })
      .expect(204);

    expect(authService.verifyEmailToken).toHaveBeenCalledWith("b".repeat(64));
  });
});
