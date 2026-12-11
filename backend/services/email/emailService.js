import { randomUUID } from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import { gmail_v1 } from "@googleapis/gmail";

const REQUIRED_ENV_KEYS = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GMAIL_REFRESH_TOKEN",
  "GMAIL_SENDER_EMAIL",
];

export class EmailConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = "EmailConfigurationError";
    this.status = 503;
    this.publicCode = "EMAIL_NOT_CONFIGURED";
    this.publicMessage = "Email service is not configured.";
    this.retryable = false;
  }
}

export class EmailDeliveryError extends Error {
  constructor(retryable) {
    super("Gmail email delivery failed.");
    this.status = 503;
    this.publicCode = "EMAIL_DELIVERY_FAILED";
    this.publicMessage = "The email could not be sent. Please try again.";
    this.retryable = retryable;
  }
}

export function isValidEmail(value) {
  return typeof value === "string" && value.length <= 254 &&
    /^[^\s@<>(),;:\\"\[\]]+@[^\s@<>(),;:\\"\[\]]+\.[^\s@<>(),;:\\"\[\]]+$/.test(value);
}

export function assertEmailConfigured() {
  const missingKeys = REQUIRED_ENV_KEYS.filter((key) => !process.env[key]?.trim());
  if (missingKeys.length > 0) {
    throw new EmailConfigurationError(`Email service is not configured. Missing: ${missingKeys.join(", ")}`);
  }
  if (!isValidEmail(process.env.GMAIL_SENDER_EMAIL)) {
    throw new EmailConfigurationError("GMAIL_SENDER_EMAIL must be valid.");
  }
}

function createGmailClient() {
  assertEmailConfigured();
  const oauth2Client = new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GMAIL_REDIRECT_URI || "https://developers.google.com/oauthplayground",
  );
  oauth2Client.setCredentials({ refresh_token: process.env.GMAIL_REFRESH_TOKEN });
  return new gmail_v1.Gmail({ auth: oauth2Client });
}

function base64Lines(value) {
  return Buffer.from(value).toString("base64").match(/.{1,76}/g)?.join("\r\n") || "";
}

export function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function createRawEmail({ to, fromName, fromEmail, subject, text, html, attachments = [] }) {
  if (!isValidEmail(to) || !isValidEmail(fromEmail) || /[\r\n]/.test(subject + fromName)) {
    throw new TypeError("Invalid email headers.");
  }
  const alternative = `rio_${randomUUID()}`;
  const mixed = `rio_${randomUUID()}`;
  const alternativeParts = [
    `Content-Type: multipart/alternative; boundary="${alternative}"`,
    "",
    `--${alternative}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(text),
    `--${alternative}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(html),
    `--${alternative}--`,
  ];
  const parts = [
    `To: ${to}`,
    `From: ${fromName} <${fromEmail}>`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
  ];
  if (attachments.length) {
    parts.push(`Content-Type: multipart/mixed; boundary="${mixed}"`, "", `--${mixed}`, ...alternativeParts);
    for (const { filename, content } of attachments) {
      if (!/^[a-zA-Z0-9_.-]+\.pdf$/.test(filename) || !Buffer.isBuffer(content)) {
        throw new TypeError("Invalid PDF attachment.");
      }
      parts.push(
        `--${mixed}`,
        `Content-Type: application/pdf; name="${filename}"`,
        "Content-Transfer-Encoding: base64",
        `Content-Disposition: attachment; filename="${filename}"`,
        "",
        base64Lines(content),
      );
    }
    parts.push(`--${mixed}--`);
  } else {
    parts.push(...alternativeParts);
  }
  return Buffer.from(parts.join("\r\n") + "\r\n").toString("base64url");
}

export async function deliverEmail(message, { createClient = createGmailClient } = {}) {
  const gmail = createClient();
  const fromName = (process.env.GMAIL_SENDER_NAME?.trim() || "Rio Theaters")
    .replace(/[\r\n"\\]/g, " ").trim() || "Rio Theaters";
  const raw = createRawEmail({
    ...message,
    fromName: `"${fromName}"`,
    fromEmail: process.env.GMAIL_SENDER_EMAIL,
  });
  try {
    await gmail.users.messages.send({ userId: "me", requestBody: { raw } }, {
      timeout: 20000,
      retry: false,
    });
  } catch (error) {
    const status = error?.response?.status;
    const reasons = error?.response?.data?.error?.errors ?? [];
    const rateLimited = Array.isArray(reasons) && reasons.some(item =>
      ["rateLimitExceeded", "userRateLimitExceeded"].includes(item.reason));
    console.error(Number.isInteger(status)
      ? `Gmail email delivery failed with HTTP ${status}.`
      : "Gmail email delivery failed.");
    throw new EmailDeliveryError(!Number.isInteger(status) || status === 408 || status === 429 || status >= 500 || rateLimited);
  }
}
