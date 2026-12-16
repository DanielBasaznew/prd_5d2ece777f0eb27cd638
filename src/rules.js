// Pure rules (computed in code, never by a model). Text in a ticket is data: only amounts and refund wording are read.

const MONEY = /(?:([$£€])\s?(\d{1,7}(?:[.,]\d{1,2})?)(?!\d))|(?:\b(\d{1,7}(?:[.,]\d{1,2})?)\s?(usd|eur|gbp|dollars?|euros?|pounds?)\b)/gi;
const FULL = /\b(full refund|refund (it )?all|refund everything|whole order|entire order|all my money|refund (the|my) (whole |entire )?order)\b/i;
const REFUND = /\b(refund|money back|reimburse|repay|pay me back)\b/i;

/** Amounts written in the text, in minor units (deduplicated, in order). */
export function amountsIn(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(MONEY)) {
    const raw = (m[2] ?? m[3]).replace(",", ".");
    const minor = Math.round(Number.parseFloat(raw) * 100);
    if (Number.isFinite(minor) && minor > 0 && !out.includes(minor)) out.push(minor);
  }
  return out;
}

/**
 * What the ticket asks for, against what is left to refund on the order.
 * - refund: one amount asked (or a full refund asked) and no more than the remaining amount.
 * - too_much: more than the remaining amount is asked: nothing is refunded (the payments service refuses it too).
 * - ask: a refund is asked but the amount is unclear (none or several amounts).
 * - nothing_left: the order has nothing left to refund.
 * - no_refund: the ticket does not ask for a refund.
 * - unknown_remaining: the remaining amount could not be read: never refund blind.
 */
export function decide(text, remaining) {
  const asked = amountsIn(text);
  const wantsRefund = REFUND.test(String(text ?? "")) || asked.length > 0 && /\bback\b/i.test(String(text ?? ""));
  if (!wantsRefund) return { action: "no_refund" };
  if (!Number.isInteger(remaining) || remaining < 0) return { action: "unknown_remaining" };
  if (remaining === 0) return { action: "nothing_left" };
  if (asked.length === 1) return asked[0] <= remaining ? { action: "refund", amount: asked[0], full: asked[0] === remaining } : { action: "too_much", asked: asked[0], remaining };
  if (asked.length === 0 && FULL.test(String(text))) return { action: "refund", amount: remaining, full: true };
  return { action: "ask", amounts: asked };
}

export function money(minor) {
  return (minor / 100).toFixed(2);
}
