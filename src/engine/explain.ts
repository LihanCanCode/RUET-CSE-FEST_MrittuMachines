/**
 * Owner: Member 4 (Engine & Ledger).
 * Human-readable `explanation` for money events (PS 8.2). Not scored, but required on every money event.
 * Format seen in Night 0:
 *   "HOLD by R-ATO-03 (ACCOUNT_TAKEOVER); facts: f.mins_since_sim_swap=15, counterparty.is_new=true, ..."
 */
import type { DecideBody } from '../contract/types.js';

export function explain(body: DecideBody): string {
  const by = body.matched_rules.length > 0 ? ` by ${body.matched_rules.join(', ')}` : '';
  const facts = Object.entries(body.facts ?? {})
    .map(([k, v]) => `${k}=${v === undefined ? 'null' : String(v)}`)
    .join(', ');
  return `${body.decision}${by} (${body.reason_codes.join(', ')})${facts ? `; facts: ${facts}` : ''}.`;
}
