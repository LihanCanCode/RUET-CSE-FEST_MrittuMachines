/**
 * Owner: Member 3 (Facts).
 * Features f.<name> computed from bank.history. Spec: RL 1.6, RL 2 "Features".
 *
 * Rules (RL 1.6):
 *  - History = every valid, non-duplicate event already processed tonight, in seq order, any decision.
 *  - A past event counts only if it has the same value at the feature's key as the current event
 *    (account_id / customer.id / card_id / device_id / counterparty.account_id).
 *    If the current event has no value there -> feature is MISSING.
 *  - "In the W minutes before" = past ts in [t - W, t] (use inWindow from contract/time.ts).
 *  - Read each row carefully: "current event also counts" vs "does not count",
 *    "0 if none" vs "missing if none".
 *
 * TODO (Member 3): implement every keyword in FEATURES (contract/keywords.ts).
 * Suggested: a table of small spec objects { types, key, window, includeCurrent, aggregate, empty }
 * instead of 49 hand-written functions.
 */
import type { BankEvent, BankState, FactValue } from '../contract/types.js';

export function computeFeature(keyword: string, event: BankEvent, bank: BankState): FactValue {
  // TODO (Member 3): implement.
  void keyword;
  void event;
  void bank;
  return undefined;
}
