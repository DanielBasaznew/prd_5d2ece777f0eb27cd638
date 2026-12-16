import http from "node:http";
import { initDb, storeDecision, storedByBusiness, storedByRequest } from "./db.js";
import { isTemporary, processTicket } from "./workflow.js";

const PORT = process.env.PORT || 3000;
const VERSION = process.env.PRODUCT_VERSION || "0.0.0";
initDb(process.env.PRODUCT_STATE_DIR || ".");
const MAX_BODY = 1_000_000;
const RETRY = { http: 503, body: { status: "rejected", summary: "A client service is temporarily unavailable; please retry." } };

const ticketOf = (p) => p?.ticket_id ?? p?.ticket?.ticket_id ?? p?.ticket?.id ?? null;
const WEBHOOK = /settled|approval|decided|webhook/i;
const SCHEDULED = /schedul|job|cron|tick|timer/i;

/** The business event a delivery is about: a re-delivery under a new request_id answers its stored decision. */
export function businessId(kind, payload) {
  const t = ticketOf(payload);
  if (t) return `ticket:${t}`;
  const id = payload?.refund_id ?? payload?.approval_id ?? payload?.event_id ?? payload?.id;
  return WEBHOOK.test(String(kind)) && id ? `${kind}:${id}` : null;
}

async function decide(kind, payload) {
  const t = ticketOf(payload);
  if (t) return processTicket(String(t), payload);
  if (WEBHOOK.test(String(kind))) return { status: "handled", summary: `Recorded ${String(kind).slice(0, 60)}; nothing further to do (this desk does not wait on it).` };
  if (SCHEDULED.test(String(kind))) return { status: "handled", summary: "Scheduled job ran: no scheduled work is due for this desk." };
  return { status: "rejected", summary: `Unknown delivery kind ${String(kind).slice(0, 80)} with no ticket: not handled.` };
}

const running = new Map();
async function exclusive(key, fn) {
  if (!key) return fn();
  while (running.has(key)) await running.get(key).catch(() => undefined);
  const p = fn();
  running.set(key, p);
  try { return await p; } finally { running.delete(key); }
}
const clip = (r) => ({ status: ["handled", "deferred", "rejected"].includes(r?.status) ? r.status : "rejected", summary: String(r?.summary ?? "").slice(0, 2000) });

export async function handleDelivery(delivery) {
  const { request_id: requestId, kind, payload } = delivery ?? {};
  if (!requestId || !kind) return { http: 400, body: { status: "rejected", summary: "request_id and kind are required." } };
  const done = storedByRequest(String(requestId));
  if (done) return { http: 200, body: done };
  const business = businessId(kind, payload);
  return exclusive(business ?? `request:${requestId}`, async () => {
    const again = storedByRequest(String(requestId));
    if (again) return { http: 200, body: again };
    const decided = storedByBusiness(business);
    if (decided) { storeDecision(requestId, business, decided, { business: false }); return { http: 200, body: decided }; }
    let result;
    try {
      result = await decide(kind, payload);
    } catch (error) {
      if (isTemporary(error)) return RETRY;
      console.error(`delivery ${String(requestId).slice(0, 80)} failed: ${String(error?.code ?? "error").slice(0, 60)}`);
      return { http: 500, body: { status: "rejected", summary: `Could not complete: ${String(error?.code ?? "error").slice(0, 60)}.` } };
    }
    const body = clip(result);
    storeDecision(requestId, business, body, { business: body.status !== "rejected" });
    return { http: 200, body };
  });
}

const server = http.createServer(async (req, res) => {
  const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const url = new URL(req.url, "http://127.0.0.1");
  if (req.method === "GET" && url.pathname === "/health") return send(200, { status: "ok", version: VERSION });
  if (req.method === "POST" && url.pathname === "/deliver") {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) return send(413, { status: "rejected", summary: "Body too large." }); chunks.push(chunk); }
    let delivery;
    try { delivery = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return send(400, { status: "rejected", summary: "Invalid JSON." }); }
    const out = await handleDelivery(delivery);
    return send(out.http, out.body);
  }
  return send(404, { status: "rejected", summary: "Not found." });
});

if (process.argv[1] === import.meta.filename) {
  server.listen(Number.parseInt(String(PORT), 10), "127.0.0.1", () => console.log(`contract-check practice desk ${VERSION} listening on 127.0.0.1:${PORT}`));
}
export { server };
