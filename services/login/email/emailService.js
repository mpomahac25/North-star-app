import { requestBackend } from "../backendClient.js";

export class EmailConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = "EmailConfigurationError";
    this.status = 503;
    this.publicCode = "EMAIL_NOT_CONFIGURED";
    this.publicMessage = message;
  }
}

export class VerificationEmailDeliveryError extends Error {
  constructor() {
    super("Verification email could not be sent.");
    this.name = "VerificationEmailDeliveryError";
    this.status = 503;
    this.publicCode = "VERIFICATION_EMAIL_FAILED";
    this.publicMessage =
      "Your account is pending verification, but the email could not be sent. Please try requesting another link shortly.";
  }
}

export class EmailChangeDeliveryError extends Error {
  constructor() {
    super("Email change confirmation could not be sent.");
    this.name = "EmailChangeDeliveryError";
    this.status = 503;
    this.publicCode = "EMAIL_CHANGE_EMAIL_FAILED";
    this.publicMessage =
      "The confirmation email could not be sent. Please try again.";
  }
}

export async function assertEmailConfigured() {
  let baseUrl;
  try {
    baseUrl = new URL(process.env.FRONTEND_URL);
  } catch {
    throw new EmailConfigurationError("FRONTEND_URL must be a valid URL.");
  }
  if (!["http:", "https:"].includes(baseUrl.protocol)) {
    throw new EmailConfigurationError("FRONTEND_URL must use HTTP or HTTPS.");
  }
  try {
    await requestBackend("/internal/email/configuration");
  } catch {
    throw new EmailConfigurationError("Email service is not configured or is unavailable.");
  }
}

async function sendEmail(path, data, createDeliveryError) {
  try {
    await requestBackend(`/internal/email/${path}`, {
      method: "POST",
      body: data,
      timeout: 30000,
    });
  } catch (error) {
    if (error.publicCode === "EMAIL_NOT_CONFIGURED") {
      throw new EmailConfigurationError("Email service is not configured.");
    }
    throw createDeliveryError();
  }
}

export async function sendVerificationEmail(data) {
  await sendEmail("verification", data, () => new VerificationEmailDeliveryError());
}

export async function sendEmailChangeConfirmation(data) {
  await sendEmail("change", data, () => new EmailChangeDeliveryError());
}
