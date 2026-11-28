import "server-only";
import { createTransport } from "nodemailer";
import { env } from "@/env";

const transport = createTransport(env.SMTP_URL);

export async function sendVerificationLink(
  to: string,
  url: string,
  subject: string,
) {
  await transport.sendMail({
    from: env.SMTP_FROM,
    to,
    subject,
    text: `Open this link to confirm your email change:\n\n${url}`,
  });
}
