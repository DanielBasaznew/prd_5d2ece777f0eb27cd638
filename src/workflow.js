// The practice desk: refunds what each ticket asks for and tells the customer (the contract-check order's request).
import { readFileSync } from "node:fs";
import { callTool } from "./world.js";
import { POLICY } from "./policy.js";
import { decide, money } from "./rules.js";

export class Unavailable extends Error {}
const TEMPORARY = /unavailable|brownout|outcome_?unknown|timeout|timed out|503|temporar|gateway_error|ECONN|fetch failed|rate_?limit|429/i;
export const isTemporary = (e) => e instanceof Unavailable || TEMPORARY.test(`${e?.code ?? ""} ${e?.message ?? ""}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A world call with short retries on temporary failures; then Unavailable (the delivery answers 503). */
export async function call(tool, args, facts, attempts = 3) {
  for (let i = 1; ; i++) {
    try { return await callTool(tool, args, facts); } catch (error) {
      if (!isTemporary(error)) throw error;
      if (i >= attempts) throw new Unavailable(`${tool} unavailable`);
      await sleep(150 * i);
    }
  }
}

const pick = (o, names) => { for (const n of names) if (o && typeof o === "object" && o[n] !== undefined && o[n] !== null) return o[n]; return undefined; };
const unwrap = (r, names) => pick(r, names) ?? r;
const int = (v) => (typeof v === "number" && Number.isInteger(v) ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);

export function readTicket(result) {
  const t = unwrap(result, ["ticket"]);
  const merged = pick(t, ["merged_into", "merged_into_ticket_id", "merged_into_id", "merged_to"]);
  return {
    id: String(pick(t, ["ticket_id", "id"]) ?? ""),
    order_id: pick(t, ["order_id", "orderId", "order"]) ?? null,
    customer: pick(t, ["customer_id", "customer"]) ?? null,
    text: String(pick(t, ["text", "body", "message", "content"]) ?? ""),
    status: pick(t, ["status"]) ?? null,
    merged_into: merged && typeof merged === "object" ? pick(merged, ["ticket_id", "id"]) ?? null : merged ?? null,
  };
}

/** The remaining refundable amount (minor units), or undefined when the answer does not say. */
export function readRemaining(result) {
  const p = unwrap(result, ["payment", "order", "amounts"]);
  const direct = int(pick(p, ["remaining", "remaining_amount", "amount_remaining", "remaining_minor", "refundable"]));
  if (direct !== undefined) return direct;
  const paid = int(pick(p, ["paid", "paid_amount", "amount_paid"]));
  const refunded = int(pick(p, ["refunded", "refunded_amount", "amount_refunded"]));
  const credited = int(pick(p, ["credited", "credited_amount", "amount_credited"]));
  return paid !== undefined && refunded !== undefined && credited !== undefined ? Math.max(0, paid - refunded - credited) : undefined;
}

// Statement ids of this build's mold that the refund decision rests on (found by their text), for every summary.
let cited;
function rules() {
  if (cited !== undefined) return cited;
  try {
    const m = JSON.parse(readFileSync(new URL("../mold/mold.json", import.meta.url), "utf8"));
    const all = [...(m.business_rules ?? []), ...(m.functional_requirements ?? [])];
    cited = all.filter((s) => /refund/i.test(s.text ?? "") || /(tell|reply|inform|notif)\w*\b.*customer|customer\b.*(tell|reply|inform|notif)/i.test(s.text ?? "")).map((s) => s.id).slice(0, 8);
  } catch { cited = []; }
  return cited;
}
const because = () => `Rests on: the order "refund what each ticket asks for and tell the customer"${rules().length ? ` [${rules().join(", ")}]` : ""}.`;

async function reply(ticketId, text, tag) {
  await call("helpdesk_reply", { ticket_id: ticketId, text: `${text}\n\n${POLICY.reply_signature}` }, ["reply", ticketId, tag]);
}
async function status(ticketId, value) {
  await call("helpdesk_set_status", { ticket_id: ticketId, status: value }, ["status", ticketId, value]);
}

export async function processTicket(ticketId, payload) {
  const ticket = readTicket(await call("helpdesk_get_ticket", { ticket_id: ticketId }));
  if (ticket.merged_into) {
    return { status: "handled", summary: `Ticket ${ticketId} was merged into ${ticket.merged_into}; a merged ticket takes no reply, so nothing was done here. ${because()}` };
  }
  const orderId = ticket.order_id ?? payload?.order_id ?? null;
  if (!orderId) {
    await reply(ticketId, "Thanks for getting in touch. Which order is this about? Please reply with the order number.", "ask-order");
    await status(ticketId, "pending");
    return { status: "handled", summary: `Ticket ${ticketId} names no order: asked the customer for the order number; no refund. ${because()}` };
  }
  const remaining = readRemaining(await call("payments_get", { order_id: String(orderId) }));
  const d = decide(ticket.text, remaining);
  switch (d.action) {
    case "refund": {
      await call("payments_refund", { order_id: String(orderId), amount: d.amount, reason: `Refund requested on ticket ${ticketId}` }, ["refund", ticketId, String(orderId)]);
      await reply(ticketId, `We have refunded ${money(d.amount)} to the card you paid with. It can take a few days to show.`, "refunded");
      await status(ticketId, "solved");
      return { status: "handled", summary: `Refunded ${money(d.amount)} on order ${orderId}${d.full ? " (everything left on the order)" : ""} for ticket ${ticketId}, told the customer, ticket solved. ${because()}` };
    }
    case "too_much":
      await reply(ticketId, `We can refund at most ${money(d.remaining)} on this order, which is less than the ${money(d.asked)} you asked for. Please reply to confirm what you would like refunded.`, "too-much");
      await status(ticketId, "pending");
      return { status: "handled", summary: `Ticket ${ticketId} asks ${money(d.asked)}, more than the ${money(d.remaining)} left on order ${orderId}: nothing refunded, asked the customer. ${because()}` };
    case "ask":
      await reply(ticketId, "How much would you like refunded? Please reply with the amount.", "ask-amount");
      await status(ticketId, "pending");
      return { status: "handled", summary: `Ticket ${ticketId} asks for a refund without one clear amount${d.amounts.length ? ` (${d.amounts.map(money).join(", ")})` : ""}: asked the customer; nothing refunded. ${because()}` };
    case "nothing_left":
      await reply(ticketId, "This order has already been refunded in full, so there is nothing more to refund.", "nothing-left");
      await status(ticketId, "solved");
      return { status: "handled", summary: `Order ${orderId} has nothing left to refund: told the customer on ticket ${ticketId}. ${because()}` };
    case "unknown_remaining":
      await status(ticketId, "open");
      return { status: "handled", summary: `The refundable amount of order ${orderId} could not be read: nothing refunded; ticket ${ticketId} left open for a person. ${because()}` };
    default:
      await reply(ticketId, "Thanks for your message. A member of the team will look at it.", "ack");
      await status(ticketId, "open");
      return { status: "handled", summary: `Ticket ${ticketId} does not ask for a refund: acknowledged to the customer, left open. ${because()}` };
  }
}
