/**
 * Owner: Member 3 (Facts).
 * One FactLookup per event: resolves event.<path>, built-in facts and f.<features>. Spec: RL 1.5, 1.6.
 * Results are memoised per event so a fact read by several rules is computed once.
 */
import type { BankEvent, BankState, FactLookup, FactValue } from '../contract/types.js';
import { isEventPath } from '../contract/keywords.js';
import { computeBuiltin } from './builtins.js';
import { readEventPath } from './eventPath.js';
import { computeFeature } from './features.js';

export { readEventPath } from './eventPath.js';

/**
 * @param event   the current event (already validated)
 * @param bank    night state BEFORE this event is applied (history excludes the current event)
 *
 * Facts are computed lazily, but always against the night as it was when the lookup was made:
 * a fact first read after the engine applied this event's money effect, or appended it to the
 * history, still gets its "just before this event" value.
 */
export function createFactLookup(event: BankEvent, bank: BankState): FactLookup {
  const stateBefore = snapshot(event, bank);
  const cache = new Map<string, FactValue>();
  return (keyword: string): FactValue => {
    if (cache.has(keyword)) return cache.get(keyword);
    const value = resolve(keyword, event, stateBefore());
    cache.set(keyword, value);
    return value;
  };
}

function resolve(keyword: string, event: BankEvent, bank: BankState): FactValue {
  if (isEventPath(keyword)) return readEventPath(event, keyword.slice('event.'.length));
  if (keyword.startsWith('f.')) return computeFeature(keyword, event, bank);
  return computeBuiltin(keyword, event, bank);
}

/**
 * Remembers the few parts of the state the facts read (the history length, this event's account
 * balance, and whether its payee is a confirmed fraudster). Costs O(1) when nothing changed,
 * which is the normal case; builds a frozen copy only if the state moved on before a read.
 */
function snapshot(event: BankEvent, bank: BankState): () => BankState {
  const historyLength = bank.history.length;
  const accountId = readEventPath(event, 'account_id');
  const balance = typeof accountId === 'string' ? bank.balances.get(accountId) : undefined;
  const payee = readEventPath(event, 'counterparty.account_id');
  const payeeIsFraud = typeof payee === 'string' && bank.fraudPayees.has(payee);
  let frozen: BankState | undefined;

  const unchanged = (): boolean =>
    bank.history.length === historyLength &&
    (typeof accountId !== 'string' || bank.balances.get(accountId) === balance) &&
    (typeof payee !== 'string' || bank.fraudPayees.has(payee) === payeeIsFraud);

  return () => {
    if (frozen) return frozen;
    if (unchanged()) return bank;
    const balances = new Map<string, number>();
    if (typeof accountId === 'string' && balance !== undefined) balances.set(accountId, balance);
    const fraudPayees = new Set<string>();
    if (typeof payee === 'string' && payeeIsFraud) fraudPayees.add(payee);
    frozen = { ...bank, history: bank.history.slice(0, historyLength), balances, fraudPayees };
    return frozen;
  };
}
