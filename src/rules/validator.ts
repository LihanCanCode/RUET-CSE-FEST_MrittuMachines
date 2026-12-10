/**
 * Owner: Member 2 (Rules).
 * Stage 6: structural checks for any compiled rule (from the parser or the LLM),
 * plus cross-checks against the original text. A rule is only accepted if this passes.
 */
import type { CompiledRule, Condition, Op } from '../contract/types.js';
import { FEATURES, isTableKeyword } from '../contract/keywords.js';

const OPS: ReadonlySet<string> = new Set<Op>([
  'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'contains_any', 'is_missing',
]);
const DECISIONS = new Set(['APPROVE', 'HOLD', 'DECLINE']);
const REASONS = new Set([
  'ACCOUNT_TAKEOVER', 'MULE_ACTIVITY', 'SOCIAL_ENGINEERING_SCAM', 'CARD_TESTING',
  'DORMANT_REACTIVATION', 'NONE',
]);
const MAX_DEPTH = 8;

/** Feature families with a window, e.g. "f.failed_logins_{N}m". */
const FEATURE_FAMILIES = new Set(FEATURES.map((f) => f.replace(/\d+/g, '{N}')));

/** Placeholder prefix for facts the keyword table does not define (read as missing, RL 1.6 item 5). */
export const UNDEFINED_FACT_PREFIX = 'undefined.';

export function isAllowedFact(fact: string): boolean {
  if (fact.startsWith('event.')) return /^event(\.[a-z_]+)+$/.test(fact);
  if (fact.startsWith(UNDEFINED_FACT_PREFIX)) return true;
  if (isTableKeyword(fact)) return true;
  // A known feature family with a window the table does not define reads as missing.
  return /^f\.[a-z_]+\d+[a-z_]*$/.test(fact) && FEATURE_FAMILIES.has(fact.replace(/\d+/g, '{N}'));
}

/** Returns a list of problems; empty means valid. */
export function validateRule(rule: CompiledRule): string[] {
  const problems: string[] = [];
  if (!DECISIONS.has(rule.then?.decision)) problems.push('bad decision');
  if (!REASONS.has(rule.then?.reason)) problems.push('bad reason');
  if (typeof rule.then?.freeze !== 'boolean') problems.push('freeze not boolean');
  if (rule.then?.freeze && rule.then.decision !== 'DECLINE') problems.push('freeze on non-DECLINE');
  if (typeof rule.stop !== 'boolean') problems.push('stop not boolean');
  validateCondition(rule.when, 0, problems);
  return problems;
}

function validateCondition(c: unknown, depth: number, problems: string[]): void {
  if (depth > MAX_DEPTH) return void problems.push('too deep');
  if (c === null || typeof c !== 'object' || Array.isArray(c)) return void problems.push('condition not an object');
  const node = c as Record<string, unknown>;
  const keys = Object.keys(node);

  if (keys.length === 1 && (keys[0] === 'all' || keys[0] === 'any')) {
    const list = node[keys[0]];
    if (!Array.isArray(list)) return void problems.push(`${keys[0]} not an array`);
    return list.forEach((child) => validateCondition(child, depth + 1, problems));
  }
  if (keys.length === 1 && keys[0] === 'not') return validateCondition(node.not, depth + 1, problems);
  validateLeaf(node, problems);
}

function validateLeaf(node: Record<string, unknown>, problems: string[]): void {
  const { fact, op, value } = node;
  if (typeof fact !== 'string' || !isAllowedFact(fact)) problems.push(`unknown fact ${String(fact)}`);
  if (typeof op !== 'string' || !OPS.has(op)) return void problems.push(`bad op ${String(op)}`);
  if (!valueFitsOp(op as Op, value)) problems.push(`bad value for ${op}: ${JSON.stringify(value)}`);
}

function isScalar(v: unknown): boolean {
  return v === null || ['string', 'number', 'boolean'].includes(typeof v);
}

function valueFitsOp(op: Op, value: unknown): boolean {
  switch (op) {
    case 'gt': case 'gte': case 'lt': case 'lte':
      // RL strict types: 'at least the string "10000"' is a legal rule that never matches
      // (the evaluator returns false for a non-number), so any scalar is accepted here.
      return typeof value === 'number' ? Number.isInteger(value) : isScalar(value);
    case 'in': case 'not_in':
      return Array.isArray(value) && value.every(isScalar);
    case 'contains_any':
      return Array.isArray(value) && value.every((v) => typeof v === 'string');
    case 'is_missing':
      return true;
    default:
      return isScalar(value);
  }
}

// ---------- Cross-checks against the original text ----------

/** Quoted values in the text, exactly as written. */
export function quotedValues(text: string): string[] {
  return [...text.matchAll(/["“]([^"”]*)["”]/g)].map((m) => m[1] ?? '');
}

/** Numbers outside quotes in the text. */
export function textNumbers(text: string): number[] {
  const unquoted = text.replace(/["“][^"”]*["”]/g, ' ');
  return [...unquoted.matchAll(/(?<![\w.-])-?\d+/g)].map((m) => Number(m[0]));
}

/** Feature definitions that contain their own numbers (not comparison values). */
const OWN_NUMBERS: Readonly<Record<string, number[]>> = {
  'f.small_card_10m': [100],
  'f.dev_big_60m': [10000],
};

function collect(c: Condition, facts: string[], values: unknown[]): void {
  if ('all' in c) return c.all.forEach((x) => collect(x, facts, values));
  if ('any' in c) return c.any.forEach((x) => collect(x, facts, values));
  if ('not' in c) return collect(c.not, facts, values);
  facts.push(c.fact);
  if (c.op === 'is_missing') return;
  if (Array.isArray(c.value)) values.push(...c.value);
  else values.push(c.value);
}

/**
 * Every number and quoted value in the text must be used by the rule, and every number /
 * string value in the rule must come from the text. Returns problems; empty means consistent.
 */
const NOT_MARKER = /\bit(?: is|'s|’s) not (?:the case|true) that\b/;

function hasNot(c: Condition): boolean {
  if ('not' in c) return true;
  if ('all' in c) return c.all.some(hasNot);
  if ('any' in c) return c.any.some(hasNot);
  return false;
}

export function crossCheck(text: string, rule: CompiledRule): string[] {
  const facts: string[] = [];
  const values: unknown[] = [];
  collect(rule.when, facts, values);

  const ruleNumbers = new Set<number>();
  values.forEach((v) => {
    if (typeof v === 'number') ruleNumbers.add(v);
    // Enum strings said in words with digits: "aged 60 or more" -> "60+", "18-25".
    if (typeof v === 'string' && isEnumLike(v)) (v.match(/\d+/g) ?? []).forEach((n) => ruleNumbers.add(Number(n)));
  });
  facts.forEach((f) => {
    (f.match(/\d+/g) ?? []).forEach((n) => ruleNumbers.add(Number(n)));
    (OWN_NUMBERS[f] ?? []).forEach((n) => ruleNumbers.add(n));
  });

  const problems: string[] = [];
  const inText = new Set(textNumbers(text));
  inText.forEach((n) => !ruleNumbers.has(n) && problems.push(`number ${n} in text not used`));
  values.forEach((v) => typeof v === 'number' && !inText.has(v) && problems.push(`number ${v} not in text`));

  const quoted = quotedValues(text);
  const stringValues = values.filter((v): v is string => typeof v === 'string');
  quoted.forEach((q) => !stringValues.includes(q) && problems.push(`quoted "${q}" not used`));
  stringValues.forEach((s) => !quoted.includes(s) && !isEnumLike(s) && problems.push(`string "${s}" not in text`));

  // A NOT group needs the RL 1.7 marker. "is none of" is not_in: on a missing value not_in is false
  // but not(in) is true, so the two are NOT interchangeable.
  if (hasNot(rule.when) && !NOT_MARKER.test(text.toLowerCase())) problems.push('not-group without "it is not the case that"');
  return problems;
}

/** Published enum values may be said in plain words (RL 1.7), so they need not be quoted. */
function isEnumLike(s: string): boolean {
  return /^[A-Z0-9_+-]+$/.test(s);
}
