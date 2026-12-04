import express from "express";
import { describe, expect, jest, test } from "@jest/globals";
import request from "supertest";
import { createProfileAuthHandlers } from "../../profileAuthHandlers.js";

describe("Profile authentication", () => {
  function createApp(persistence, emailChange) {
    const app = express();
    app.use(express.json());
    const handlers = createProfileAuthHandlers(persistence, emailChange);
    app.patch("/api/auth/profile", handlers.updateProfile);
    app.post("/api/auth/email-change", handlers.requestEmailChange);
    app.post(
      "/api/auth/email-change/confirm",
      handlers.confirmEmailChange,
    );
    return app;
  }

  test("updates the signed-in user's display name", async () => {
    const user = {
      id: 21,
      username: "viewer",
      email: "viewer@example.test",
      displayName: "Updated Viewer",
    };
    const persistence = {
      updateDisplayName: jest.fn().mockResolvedValue(user),
    };
    const app = createApp(persistence, {});

    const response = await request(app)
      .patch("/api/auth/profile")
      .set("Cookie", "rio_session=opaque-session-token")
      .send({ displayName: "  Updated Viewer  " })
      .expect(200);

    expect(response.body.user).toEqual(user);
    expect(persistence.updateDisplayName).toHaveBeenCalledWith({
      sessionToken: "opaque-session-token",
      displayName: "Updated Viewer",
    });
  });

  test("requires a valid email address before requesting confirmation", async () => {
    const emailChange = {
      requestEmailChange: jest.fn(),
    };
    const app = createApp({}, emailChange);

    const response = await request(app)
      .post("/api/auth/email-change")
      .set("Cookie", "rio_session=opaque-session-token")
      .send({ newEmail: "not-an-email" })
      .expect(400);

    expect(response.body.error).toBe("Enter a valid email address.");
    expect(emailChange.requestEmailChange).not.toHaveBeenCalled();
  });

  test("sends the pending address after requesting email confirmation", async () => {
    const emailChange = {
      requestEmailChange: jest.fn().mockResolvedValue({
        pendingEmail: "new-viewer@example.test",
      }),
    };
    const app = createApp({}, emailChange);

    const response = await request(app)
      .post("/api/auth/email-change")
      .set("Cookie", "rio_session=opaque-session-token")
      .send({ newEmail: " new-viewer@example.test " })
      .expect(202);

    expect(response.body.pendingEmail).toBe("new-viewer@example.test");
    expect(emailChange.requestEmailChange).toHaveBeenCalledWith({
      sessionToken: "opaque-session-token",
      newEmail: "new-viewer@example.test",
    });
  });

  test("confirms a valid email change token", async () => {
    const token = "a".repeat(64);
    const emailChange = {
      confirmEmailChange: jest.fn().mockResolvedValue(undefined),
    };
    const app = createApp({}, emailChange);

    await request(app)
      .post("/api/auth/email-change/confirm")
      .send({ token })
      .expect(204);

    expect(emailChange.confirmEmailChange).toHaveBeenCalledWith(token);
  });
});
