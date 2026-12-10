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
 */
export function createFactLookup(event: BankEvent, bank: BankState): FactLookup {
  const cache = new Map<string, FactValue>();
  return (keyword: string): FactValue => {
    if (cache.has(keyword)) return cache.get(keyword);
    const value = resolve(keyword, event, bank);
    cache.set(keyword, value);
    return value;
  };
}

function resolve(keyword: string, event: BankEvent, bank: BankState): FactValue {
  if (isEventPath(keyword)) return readEventPath(event, keyword.slice('event.'.length));
  if (keyword.startsWith('f.')) return computeFeature(keyword, event, bank);
  return computeBuiltin(keyword, event, bank);
}
