import { createHash } from "node:crypto";
import { jest } from "@jest/globals";
import { createEmailChangeService } from "../../email/emailChangeService.js";

test("failed backend email submission cancels only the matching pending email change", async () => {
  const previous = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = "http://frontend.test";
  const persistence = {
    requestEmailChange: jest.fn(async () => ({ id: 1, pendingEmail: "new@example.test", username: "viewer" })),
    cancelEmailChange: jest.fn(async () => {}),
  };
  const send = jest.fn(async () => { throw new Error("Email unavailable"); });
  const service = createEmailChangeService(persistence, send, async () => {});
  try {
    await expect(service.requestEmailChange({ sessionToken: "session", newEmail: "new@example.test" })).rejects.toThrow("Email unavailable");
    const url = new URL(send.mock.calls[0][0].verificationUrl);
    expect(url.searchParams.get("purpose")).toBe("email-change");
    const tokenHash = createHash("sha256").update(url.searchParams.get("token")).digest("hex");
    expect(persistence.cancelEmailChange).toHaveBeenCalledWith({ userId: 1, tokenHash });
  } finally {
    if (previous === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = previous;
  }
});
