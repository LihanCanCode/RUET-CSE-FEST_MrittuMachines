/**
 * Owner: Member 4 (Engine & Ledger).
 * Money events and analyst verdicts. Spec: PS 10.1 - 10.5.
 *
 * Money-out pipeline (PS 10.2), first step that answers ends it, except 5-7 always follow 4:
 *  2. account frozen          -> DECLINE ["ACCOUNT_FROZEN"], matched_rules [], actions []
 *  3. available < amount      -> DECLINE ["INSUFFICIENT_FUNDS"], matched_rules [], actions []
 *  4. rule engine             -> runRules(bank.ruleset, lookup), or the raw default if no ruleset
 *  5. HOLD over hourly cap    -> APPROVE ["HOLD_CAPACITY_EXCEEDED"], matched_rules unchanged
 *  6. DECLINE + freeze        -> actions [{FREEZE, account_id}], freeze the account
 *  7. apply money effect, balance_after, facts, explanation
 *
 * Team decisions applied here:
 *  - A2  a default HOLD uses hold capacity like any other final HOLD.
 *  - A3  `facts` covers every ENABLED rule of the live ruleset, even if a stop rule ended evaluation.
 *  - A4  responses from steps 2-3 (and money in) carry no `facts` key.
 *  - A5  ruleset null (failed SESSION_START compile) -> raw default, facts {}.
 *  - A6/A7 verdicts only move money for a processed event whose stored decision is an open HOLD.
 *  - A10 money into a frozen account (incl. INTERNAL credit) is always credited.
 */
import type {
  BankEvent,
  BankState,
  CompiledRuleset,
  DecideBody,
  FactLookup,
  FactValue,
  FreezeAction,
  HandlerResult,
  ReasonCode,
  RuleDecision,
} from '../contract/types.js';
import { isTableKeyword } from '../contract/keywords.js';
import { dhakaHourKey, parseTs } from '../contract/time.js';
import { createFactLookup } from '../facts/lookup.js';
import { runRules } from '../rules/engine.js';
import { factsRead } from '../rules/evaluator.js';
import { explain } from './explain.js';

// ---------- small helpers ----------

function amountOf(event: BankEvent): number {
  return typeof event.amount === 'number' ? event.amount : 0;
}

function accountOf(event: BankEvent): string {
  return typeof event.account_id === 'string' ? event.account_id : '';
}

function balanceOf(bank: BankState, accountId: string): number {
  return bank.balances.get(accountId) ?? 0;
}

function credit(bank: BankState, accountId: string, amount: number): void {
  bank.balances.set(accountId, balanceOf(bank, accountId) + amount);
}

/** Receiving A- account of an INTERNAL transfer, or null. */
function internalReceiver(event: BankEvent): string | null {
  if (event.type !== 'TRANSFER' || event.rail !== 'INTERNAL') return null;
  const cp = event.counterparty as { account_id?: unknown } | null | undefined;
  return cp && typeof cp.account_id === 'string' ? cp.account_id : null;
}

function counterpartyAccount(event: BankEvent): string | null {
  const cp = event.counterparty as { account_id?: unknown } | null | undefined;
  return cp && typeof cp.account_id === 'string' ? cp.account_id : null;
}

function finish(body: DecideBody): HandlerResult {
  body.explanation = explain(body);
  return { status: 200, body };
}

/**
 * Every table keyword (built-in fact or feature) read by an ENABLED rule, in first-seen order,
 * with its value for this event; missing -> null. event.* and undefined names are not echoed.
 */
export function collectFacts(ruleset: CompiledRuleset | null, lookup: FactLookup): Record<string, FactValue> {
  const facts: Record<string, FactValue> = {};
  if (!ruleset) return facts;
  for (const rule of ruleset.rules) {
    if (!rule.enabled) continue;
    for (const keyword of factsRead(rule.when)) {
      if (!isTableKeyword(keyword) || keyword in facts) continue;
      const value = lookup(keyword);
      facts[keyword] = value === undefined ? null : value;
    }
  }
  return facts;
}

// ---------- money in (PS 10.2 step 1) ----------

export function handleMoneyIn(bank: BankState, event: BankEvent): HandlerResult {
  const accountId = accountOf(event);
  credit(bank, accountId, amountOf(event));
  return finish({
    decision: 'APPROVE',
    reason_codes: ['NONE'],
    matched_rules: [],
    actions: [],
    balance_after: balanceOf(bank, accountId),
  });
}

// ---------- money out (PS 10.2 steps 2-7) ----------

export function handleMoneyOut(bank: BankState, event: BankEvent): HandlerResult {
  const accountId = accountOf(event);
  const amount = amountOf(event);
  const available = balanceOf(bank, accountId);

  // Step 2: frozen account.
  if (bank.frozen.has(accountId)) {
    return finish({
      decision: 'DECLINE',
      reason_codes: ['ACCOUNT_FROZEN'],
      matched_rules: [],
      actions: [],
      balance_after: available,
    });
  }

  // Step 3: funds.
  if (available < amount) {
    return finish({
      decision: 'DECLINE',
      reason_codes: ['INSUFFICIENT_FUNDS'],
      matched_rules: [],
      actions: [],
      balance_after: available,
    });
  }

  // Step 4: rule engine. The lookup sees the state BEFORE this event's money effect.
  const lookup = createFactLookup(event, bank);
  let decision: RuleDecision;
  let reasonCodes: ReasonCode[];
  let matchedRules: string[];
  let freeze: boolean;
  if (bank.ruleset) {
    const run = runRules(bank.ruleset, lookup);
    decision = run.decision;
    reasonCodes = [...run.reasonCodes];
    matchedRules = [...run.matchedRuleIds];
    freeze = run.freeze;
  } else {
    const def = bank.config.rules?.default ?? { decision: 'APPROVE' as const, reason: 'NONE' as const };
    decision = def.decision;
    reasonCodes = [def.reason];
    matchedRules = [];
    freeze = false;
  }
  const facts = collectFacts(bank.ruleset, lookup);

  // Step 5: hold capacity, per Dhaka clock hour of the event's ts.
  if (decision === 'HOLD') {
    const hourKey = dhakaHourKey(parseTs(event.ts) ?? 0);
    const used = bank.holdsUsedPerHour.get(hourKey) ?? 0;
    if (used >= bank.config.hold_capacity_per_hour) {
      decision = 'APPROVE';
      reasonCodes = ['HOLD_CAPACITY_EXCEEDED'];
    } else {
      bank.holdsUsedPerHour.set(hourKey, used + 1);
    }
  }

  // Step 6: freeze.
  const actions: FreezeAction[] = [];
  if (decision === 'DECLINE' && freeze) {
    actions.push({ type: 'FREEZE', account_id: accountId });
    bank.frozen.add(accountId);
  }

  // Step 7: apply the money effect.
  const receiver = internalReceiver(event);
  if (decision === 'APPROVE') {
    credit(bank, accountId, -amount);
    if (receiver) credit(bank, receiver, amount);
  } else if (decision === 'HOLD') {
    credit(bank, accountId, -amount);
    bank.holds.set(event.seq, {
      seq: event.seq,
      accountId,
      amount,
      internalCreditAccountId: receiver,
      open: true,
    });
  }

  return finish({
    decision,
    reason_codes: reasonCodes,
    matched_rules: matchedRules,
    actions,
    balance_after: balanceOf(bank, accountId),
    facts,
  });
}

// ---------- analyst verdicts (PS 10.4) ----------

export function handleVerdict(bank: BankState, event: BankEvent): void {
  const refSeq = event.ref_seq;
  if (typeof refSeq !== 'number') return;
  const ref = bank.processed.get(refSeq);
  if (!ref) return; // never processed, given up, or still in the future: no effect

  const verdict = event.verdict;

  if (ref.decision === 'HOLD') {
    const hold = bank.holds.get(refSeq);
    if (hold && hold.open) {
      hold.open = false;
      if (verdict === 'FRAUD') {
        credit(bank, hold.accountId, hold.amount); // released
      } else if (verdict === 'LEGIT' && hold.internalCreditAccountId) {
        credit(bank, hold.internalCreditAccountId, hold.amount); // captured, receiver credited
      }
    }
  }

  if (verdict === 'FRAUD' && ref.event.type === 'TRANSFER') {
    const payee = counterpartyAccount(ref.event);
    if (payee) bank.fraudPayees.add(payee);
  }
}
