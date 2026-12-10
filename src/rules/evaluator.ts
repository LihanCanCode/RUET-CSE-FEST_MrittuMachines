/**
 * Owner: Member 2 (Rules).
 * Evaluate a condition tree against facts. Spec: RL 1.3, 1.4.
 * Every condition is exactly true or false; nothing ever throws.
 */
import type { Condition, FactLookup, FactValue } from '../contract/types.js';

export function evaluate(condition: Condition, lookup: FactLookup): boolean {
  if ('all' in condition) return condition.all.every((c) => evaluate(c, lookup));
  if ('any' in condition) return condition.any.some((c) => evaluate(c, lookup));
  if ('not' in condition) return !evaluate(condition.not, lookup);
  return evaluateLeaf(condition.op, lookup(condition.fact), condition.value);
}

function isMissing(v: FactValue): v is null | undefined {
  return v === undefined || v === null;
}

function sameScalar(a: unknown, b: unknown): boolean {
  return typeof a === typeof b && a === b;
}

function normalizeText(s: string): string {
  return s.normalize('NFC').toLowerCase();
}

export function evaluateLeaf(op: string, fact: FactValue, value: unknown): boolean {
  if (op === 'is_missing') return isMissing(fact);
  if (isMissing(fact)) return false;

  switch (op) {
    case 'eq':
      return sameScalar(fact, value);
    case 'neq':
      return typeof fact === typeof value && value !== null && fact !== value;
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte':
      return typeof fact === 'number' && typeof value === 'number' && compare(op, fact, value);
    case 'in':
      return Array.isArray(value) && value.some((el) => sameScalar(fact, el));
    case 'not_in':
      return Array.isArray(value) && !value.some((el) => sameScalar(fact, el));
    case 'contains_any':
      return typeof fact === 'string' && Array.isArray(value) && containsAny(fact, value);
    default:
      return false;
  }
}

function compare(op: 'gt' | 'gte' | 'lt' | 'lte', a: number, b: number): boolean {
  if (op === 'gt') return a > b;
  if (op === 'gte') return a >= b;
  if (op === 'lt') return a < b;
  return a <= b;
}

function containsAny(fact: string, needles: unknown[]): boolean {
  const hay = normalizeText(fact);
  return needles.some((n) => typeof n === 'string' && hay.includes(normalizeText(n)));
}

/** Every fact keyword a condition reads (for the response `facts`). */
export function factsRead(condition: Condition): string[] {
  if ('all' in condition) return condition.all.flatMap(factsRead);
  if ('any' in condition) return condition.any.flatMap(factsRead);
  if ('not' in condition) return factsRead(condition.not);
  return [condition.fact];
}
