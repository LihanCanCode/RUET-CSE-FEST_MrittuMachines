/**
 * Owner: Member 4 (Engine & Ledger).
 * Handles one VALIDATED, IN-ORDER, NON-DUPLICATE event. The gateway guarantees that.
 * Spec: PS 8, PS 10, RL 1.8.
 */
import type { BankEvent, BankState, HandlerResult, RawRuleset } from '../contract/types.js';
import { ACK_BODY } from '../contract/types.js';
import { MONEY_IN_TYPES, MONEY_OUT_TYPES } from '../contract/constants.js';
import { parseTs } from '../contract/time.js';
import { compileRuleset } from '../rules/compiler.js';
import { handleMoneyIn, handleMoneyOut, handleVerdict } from './ledger.js';

export async function handleEvent(bank: BankState, event: BankEvent): Promise<HandlerResult> {
  const result = await dispatch(bank, event);
  record(bank, event, result);
  return result;
}

async function dispatch(bank: BankState, event: BankEvent): Promise<HandlerResult> {
  switch (event.type) {
    case 'SESSION_START':
      return applyRuleset(bank, bank.config.rules);
    case 'RULES_UPDATE':
      return applyRuleset(bank, event.rules as RawRuleset);
    case 'ANALYST_VERDICT':
      handleVerdict(bank, event);
      return { status: 200, body: ACK_BODY };
    default:
      if (MONEY_IN_TYPES.has(event.type)) return handleMoneyIn(bank, event);
      if (MONEY_OUT_TYPES.has(event.type)) return handleMoneyOut(bank, event);
      return { status: 200, body: ACK_BODY };
  }
}

/** RL 1.8: on failure answer 422; SESSION_START keeps ruleset null, RULES_UPDATE keeps the previous one. */
async function applyRuleset(bank: BankState, raw: RawRuleset): Promise<HandlerResult> {
  const compiled = await compileRuleset(raw);
  if (!compiled.ok) return { status: 422, body: { error: 'COMPILATION_FAILED' } };
  bank.ruleset = compiled.ruleset;
  return { status: 200, body: ACK_BODY };
}

/** Append to history (RL 1.6 item 1) and remember the decision (for ANALYST_VERDICT). */
function record(bank: BankState, event: BankEvent, result: HandlerResult): void {
  bank.history.push({ seq: event.seq, tsMs: parseTs(event.ts) ?? 0, event });
  const decision = 'decision' in result.body ? result.body.decision : 'ACK';
  bank.processed.set(event.seq, { event, decision });
}
