/**
 * Owner: Member 4 (Engine & Ledger).
 * Money events and analyst verdicts. Spec: PS 10.1 - 10.5.
 *
 * Money-out pipeline (PS 10.2), first step that answers ends it, except 5-7 always follow 4:
 *  2. account frozen          -> DECLINE ["ACCOUNT_FROZEN"], matched_rules [], actions []
 *  3. available < amount      -> DECLINE ["INSUFFICIENT_FUNDS"], matched_rules [], actions []
 *  4. rule engine             -> runRules(bank.ruleset ?? default-only, lookup)
 *  5. HOLD over hourly cap    -> APPROVE ["HOLD_CAPACITY_EXCEEDED"], matched_rules unchanged
 *  6. DECLINE + freeze        -> actions [{FREEZE, account_id}], freeze the account
 *  7. apply money effect, balance_after, facts, explanation
 *
 * TODO (Member 4): implement all of the above, plus:
 *  - APPROVE debits; HOLD reserves (lowers available balance) and records a Hold; DECLINE changes nothing.
 *  - Approved INTERNAL transfer credits the receiving A- account immediately; a held one only on LEGIT.
 *  - Hold capacity is per Dhaka clock hour of the held event's ts (dhakaHourKey); only final HOLDs count.
 *  - `facts`: value of every NON-event keyword read by ENABLED rules of the live ruleset
 *    (use factsRead from rules/evaluator.ts + isTableKeyword). Only for events that reached step 4.
 *  - ANALYST_VERDICT on an open HOLD: FRAUD releases, LEGIT captures. Otherwise no money effect.
 *    FRAUD on a TRANSFER adds counterparty.account_id to bank.fraudPayees (whatever its decision was).
 */
import type { BankEvent, BankState, HandlerResult } from '../contract/types.js';

export function handleMoneyIn(bank: BankState, event: BankEvent): HandlerResult {
  // TODO (Member 4): credit amount (even into a frozen account), APPROVE ["NONE"], balance_after.
  void bank;
  void event;
  return {
    status: 200,
    body: { decision: 'APPROVE', reason_codes: ['NONE'], matched_rules: [], actions: [] },
  };
}

export function handleMoneyOut(bank: BankState, event: BankEvent): HandlerResult {
  // TODO (Member 4): steps 2-7 above. Use createFactLookup (facts/lookup.ts) and runRules (rules/engine.ts).
  void bank;
  void event;
  return {
    status: 200,
    body: { decision: 'APPROVE', reason_codes: ['NONE'], matched_rules: [], actions: [] },
  };
}

export function handleVerdict(bank: BankState, event: BankEvent): void {
  // TODO (Member 4): PS 10.4.
  void bank;
  void event;
}
