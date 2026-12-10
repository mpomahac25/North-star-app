import { deliverEmail, escapeHtml } from "./emailService.js";

export async function sendVerificationEmail({ to, username, verificationUrl }) {
  const greetingName = username || "there";
  const safeGreetingName = escapeHtml(greetingName);
  const safeVerificationUrl = escapeHtml(verificationUrl);

  await deliverEmail({
    to,
    subject: "Verify your Rio Theaters account",
    text: [
      `Hi ${greetingName},`,
      "",
      "Thanks for creating a Rio Theaters account.",
      "Verify your email address by opening this link:",
      "",
      verificationUrl,
      "",
      "This link expires in 24 hours.",
      "",
      "If you did not create this account, you can ignore this email.",
    ].join("\n"),
    html: [
      `<p>Hi ${safeGreetingName},</p>`,
      "<p>Thanks for creating a Rio Theaters account.</p>",
      "<p>Verify your email address by clicking the link below:</p>",
      `<p><a href="${safeVerificationUrl}">Verify email address</a></p>`,
      "<p>This link expires in 24 hours.</p>",
      "<p>If you did not create this account, you can ignore this email.</p>",
    ].join(""),
  });
}

export async function sendEmailChangeConfirmation({ to, username, verificationUrl }) {
  const greetingName = username || "there";
  const safeGreetingName = escapeHtml(greetingName);
  const safeVerificationUrl = escapeHtml(verificationUrl);

  await deliverEmail({
    to,
    subject: "Confirm your Rio Theaters email change",
    text: [
      `Hi ${greetingName},`,
      "",
      "We received a request to change your Rio Theaters account email.",
      "Confirm the new address by opening this link:",
      "",
      verificationUrl,
      "",
      "This link expires in 24 hours.",
      "",
      "If you did not request this change, you can ignore this email.",
    ].join("\n"),
    html: [
      `<p>Hi ${safeGreetingName},</p>`,
      "<p>We received a request to change your Rio Theaters account email.</p>",
      "<p>Confirm the new address by clicking the link below:</p>",
      `<p><a href="${safeVerificationUrl}">Confirm email change</a></p>`,
      "<p>This link expires in 24 hours.</p>",
      "<p>If you did not request this change, you can ignore this email.</p>",
    ].join(""),
  });
}

export async function sendTicketEmail({ to, groupId, pdf }, send = deliverEmail) {
  await send({
    to,
    subject: "Your Rio Theaters tickets",
    text: "Thank you for your purchase! Your current tickets are attached as a PDF. If your seats have changed, please use the newest version of your tickets.",
    html: "<p>Thank you for your purchase!</p><p>Your current tickets are attached as a PDF. If your seats have changed, please use the newest version of your tickets.</p>",
    attachments: [{ filename: `rio-tickets-${groupId}.pdf`, content: pdf }],
  });
}
