/**
 * Owner: Member 2 (Rules).
 * Evaluate a condition tree against facts. Spec: RL 1.3, 1.4.
 *
 * TODO (Member 2):
 *  - all (empty = true), any (empty = false), not.
 *  - For every op except is_missing: leaf is FALSE if fact is undefined, null, or wrong type
 *    (this includes neq and not_in). Booleans are NOT numbers.
 *  - gt/gte/lt/lte: fact and value must both be numbers.
 *  - in / not_in: value is an array; an element of a different type never equals the fact.
 *  - contains_any: fact must be a string; NFC-normalise + lower-case both sides; substring match;
 *    empty-string element matches any present string; empty array = false.
 *  - is_missing: fact is undefined or null.
 *  - Never throws.
 */
import type { Condition, FactLookup } from '../contract/types.js';

export function evaluate(condition: Condition, lookup: FactLookup): boolean {
  // TODO (Member 2): implement.
  void condition;
  void lookup;
  return false;
}

/** Every fact keyword a condition reads (for the response `facts`). */
export function factsRead(condition: Condition): string[] {
  if ('all' in condition) return condition.all.flatMap(factsRead);
  if ('any' in condition) return condition.any.flatMap(factsRead);
  if ('not' in condition) return factsRead(condition.not);
  return [condition.fact];
}
