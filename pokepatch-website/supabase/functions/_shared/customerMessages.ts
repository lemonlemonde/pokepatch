/**
 * Send one customer email via Resend. Shared by quote confirmation, order
 * status, Discord Save & notify, and admin notify.
 */

import {
  sendResendEmail,
  type ChangelogPayload,
} from "./resend.ts";

export function isValidEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export async function sendCustomerEmail(params: {
  orderDisplayId: number | string;
  to: string;
  subject: string;
  body: string;
  changelog?: ChangelogPayload | null;
}): Promise<{ ok: true; email: string } | { ok: false; error: string }> {
  const { orderDisplayId, subject, body, changelog } = params;
  const email = params.to.trim().toLowerCase();
  if (!email || !isValidEmail(email)) {
    return { ok: false, error: "order has no valid customer_email" };
  }

  const sendResult = await sendResendEmail({
    to: email,
    subject,
    body,
    orderDisplayId,
    changelog: changelog ?? null,
  });

  return sendResult.ok
    ? { ok: true, email }
    : { ok: false, error: sendResult.error };
}
