import { getServiceClient } from "../_shared/adminSession.ts";
import { sendCustomerEmail } from "../_shared/customerMessages.ts";
import type { ChangelogPayload } from "../_shared/resend.ts";

const CANCEL_SUBJECT = "Your quote request was canceled";
const CONTACT_INSTAGRAM = "@pokepatch.cards";

type CanceledOrder = {
  id: string;
  display_id: number | string;
  customer_email: string;
};

function buildCancelBody(): string {
  return (
    `Your restoration quote request has been canceled because it ` +
    `remained in our pending queue for over 14 days without moving forward.\n\n` +
    `If you'd still like a quote, you're welcome to submit a new request at ` +
    `pokepatch.cards anytime.\n\n` +
    `Questions? DM us on Instagram: ${CONTACT_INSTAGRAM}`
  );
}

const cancelChangelog: ChangelogPayload = {
  orderChanges: ["Status: Pending quote → Canceled"],
};

function parseCanceledOrders(data: unknown): CanceledOrder[] {
  if (Array.isArray(data)) return data as CanceledOrder[];
  if (typeof data === "string") {
    try {
      const parsed = JSON.parse(data);
      return Array.isArray(parsed) ? (parsed as CanceledOrder[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function sendCancelNotification(
  order: CanceledOrder
): Promise<{ ok: boolean; error?: string }> {
  const result = await sendCustomerEmail({
    orderDisplayId: order.display_id,
    to: String(order.customer_email ?? ""),
    subject: CANCEL_SUBJECT,
    body: buildCancelBody(),
    changelog: cancelChangelog,
  });
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  try {
    const supabase = getServiceClient();
    const { data, error } = await supabase.rpc("cancel_stale_pending_quotes");
    if (error) throw error;

    const canceled = parseCanceledOrders(data);
    let notified = 0;
    let failed = 0;

    for (const order of canceled) {
      const result = await sendCancelNotification(order);
      if (result.ok) {
        notified += 1;
      } else {
        failed += 1;
        console.error(
          "cancel-stale-quotes: notify failed",
          order.id,
          result.error
        );
      }
    }

    return Response.json({
      ok: true,
      canceled: canceled.length,
      notified,
      failed,
    });
  } catch (err) {
    console.error("cancel-stale-quotes error", err);
    return new Response(String(err), { status: 500 });
  }
});
