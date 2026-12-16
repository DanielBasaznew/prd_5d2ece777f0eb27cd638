// A gateway double for the product interface, over a SIMULATED world. Tool names and input schemas are the REAL ones
// recorded from the contract-check world (fixtures/tools.json); every call is validated against them. Result shapes
// are this test's choice (the real tools/list gives descriptions, not output schemas).
import http from "node:http";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const TOOLS = JSON.parse(readFileSync(new URL("../fixtures/tools.json", import.meta.url), "utf8")).tools;

/** Validates args against a JSON schema subset used by the real tools (object, required, additionalProperties, types, bounds, enum). */
export function validate(schema, args) {
  const errors = [];
  for (const r of schema.required ?? []) if (args[r] === undefined) errors.push(`missing ${r}`);
  for (const [k, v] of Object.entries(args)) {
    const p = schema.properties?.[k];
    if (!p) { if (schema.additionalProperties === false) errors.push(`unexpected ${k}`); continue; }
    if (p.type === "string" && (typeof v !== "string" || v.length < (p.minLength ?? 0) || v.length > (p.maxLength ?? Infinity))) errors.push(`bad string ${k}`);
    if (p.type === "integer" && (!Number.isInteger(v) || v < (p.minimum ?? -Infinity))) errors.push(`bad integer ${k}`);
    if (p.enum && !p.enum.includes(v)) errors.push(`bad enum ${k}`);
  }
  return errors;
}

export class Gateway {
  constructor(world, { token = "test-token" } = {}) {
    this.world = world; this.token = token; this.calls = []; this.performed = []; this.keys = new Map(); this.down = new Map();
  }
  async start() {
    this.server = http.createServer(async (req, res) => {
      const send = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      if (req.headers.authorization !== `Bearer ${this.token}`) return send(401, { ok: false, error: { code: "unauthorized", message: "token" } });
      if (req.method === "GET" && req.url === "/tools") return send(200, { tools: TOOLS });
      const chunks = []; for await (const c of req) chunks.push(c);
      const { tool, args = {}, facts } = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      this.calls.push({ tool, args, facts });
      const def = TOOLS.find((t) => t.name === tool);
      if (!def) return send(200, { ok: false, error: { code: "tool_not_allowed", message: tool } });
      if ("idempotency_key" in args) return send(200, { ok: false, error: { code: "product_passed_idempotency_key", message: "the gateway derives it" } });
      const changing = Boolean(def.inputSchema.properties?.idempotency_key);
      if (changing && !(Array.isArray(facts) && facts.length)) return send(200, { ok: false, error: { code: "facts_required", message: tool } });
      const key = changing ? createHash("sha256").update(JSON.stringify([tool, facts])).digest("hex").slice(0, 40) : undefined;
      const full = changing ? { ...args, idempotency_key: key } : args;
      const errors = validate(def.inputSchema, full);
      if (errors.length) return send(200, { ok: false, error: { code: "invalid_arguments", message: errors.join("; ") } });
      const left = this.down.get(tool) ?? 0;
      if (left > 0) { this.down.set(tool, left - 1); return send(200, { ok: false, error: { code: "unavailable", message: `${tool} brownout (503)` } }); }
      if (changing && this.keys.has(key)) return send(200, { ok: true, result: this.keys.get(key) });
      try {
        const result = this.world[tool](full);
        if (changing) { this.keys.set(key, result); this.performed.push({ tool, args: full }); }
        return send(200, { ok: true, result });
      } catch (error) {
        return send(200, { ok: false, error: { code: error.code ?? "error", message: error.message } });
      }
    });
    await new Promise((r) => this.server.listen(0, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${this.server.address().port}`;
  }
  stop() { return new Promise((r) => this.server.close(r)); }
  performedOf(tool, pred = () => true) { return this.performed.filter((p) => p.tool === tool && pred(p.args)); }
}

/** A small SIMULATED shop: tickets and orders (amounts in minor units). */
export function shop() {
  const err = (code, message) => Object.assign(new Error(message), { code });
  const tickets = new Map();
  const orders = new Map();
  const ticket = (id, order_id, text, extra = {}) => tickets.set(id, { ticket_id: id, customer_id: `c-${id}`, order_id, channel: "email", text, status: "open", reply_count: 0, merged_into: null, ...extra });
  const order = (id, paid, refunded = 0, credited = 0) => orders.set(id, { order_id: id, paid, refunded, credited });
  const world = {
    helpdesk_get_ticket: ({ ticket_id }) => { const t = tickets.get(ticket_id); if (!t) throw err("not_found", "ticket"); return { ...t }; },
    helpdesk_reply: ({ ticket_id }) => { const t = tickets.get(ticket_id); if (!t) throw err("not_found", "ticket"); if (t.merged_into) throw err("ticket_merged", "merged"); t.reply_count++; return { ticket_id, reply_count: t.reply_count }; },
    helpdesk_set_status: ({ ticket_id, status }) => { const t = tickets.get(ticket_id); if (!t) throw err("not_found", "ticket"); t.status = status; return { ticket_id, status }; },
    helpdesk_merge: ({ ticket_id, into_ticket_id }) => { tickets.get(ticket_id).merged_into = into_ticket_id; return { ticket_id, merged_into: into_ticket_id }; },
    helpdesk_search: ({ query }) => ({ ticket_ids: [...tickets.values()].filter((t) => t.order_id === query || t.customer_id === query).map((t) => t.ticket_id) }),
    payments_get: ({ order_id }) => { const o = orders.get(order_id); if (!o) throw err("not_found", "order"); return { ...o, remaining: o.paid - o.refunded - o.credited }; },
    payments_refund: ({ order_id, amount }) => { const o = orders.get(order_id); if (!o) throw err("not_found", "order"); if (amount > o.paid - o.refunded - o.credited) throw err("exceeds_remaining", "too much"); o.refunded += amount; return { refund_id: `rf-${order_id}-${o.refunded}`, status: "pending" }; },
    payments_issue_credit: ({ order_id, amount }) => { orders.get(order_id).credited += amount; return { credit_id: `cr-${order_id}` }; },
    teamchat_post: () => ({ posted: true }),
    teamchat_request_approval: () => ({ approval_id: "ap-1", status: "pending" }),
    teamchat_get_approval: ({ approval_id }) => ({ approval_id, status: "pending" }),
  };
  return { world, tickets, orders, ticket, order };
}
