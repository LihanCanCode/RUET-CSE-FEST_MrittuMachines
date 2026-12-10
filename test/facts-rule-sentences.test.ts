/** Owner: Member 3 (Facts). Test sentences for Member 2's rule compiler (TEAM_PLAN §4.1). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUILTIN_FACTS, FEATURES, isTableKeyword } from '../src/contract/keywords.js';
import type { CompiledRule, Condition, FraudReason, Op, RawRuleset, RuleDecision } from '../src/contract/types.js';
import { compileRuleset } from '../src/rules/compiler.js';
import { llmAvailable } from '../src/rules/llm.js';
import {
  CASES,
  ENUM_EVENT_FIELDS,
  EVENT_FIELDS,
  NIGHT0_R1,
  NIGHT0_R1_ATO02,
  NIGHT0_R2_ATO02,
  NIGHT0_R2_ATO03,
  UNKNOWN_FACT,
  caseRuleset,
  type ExpectedRule,
} from './facts-rule-sentences.cases.js';

const OPS: readonly Op[] = ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'contains_any', 'is_missing'];
const DECISIONS: readonly RuleDecision[] = ['APPROVE', 'HOLD', 'DECLINE'];
const REASON_WORDS: Record<FraudReason, string> = {
  ACCOUNT_TAKEOVER: 'as an account takeover',
  MULE_ACTIVITY: 'as mule activity',
  SOCIAL_ENGINEERING_SCAM: 'as a social engineering scam',
  CARD_TESTING: 'as card testing',
  DORMANT_REACTIVATION: 'as a dormant reactivation',
  NONE: 'with no fraud reason',
};
const DECISION_WORDS: Record<RuleDecision, RegExp> = {
  APPROVE: /\bapprove it\b/i,
  HOLD: /\bhold it\b/i,
  DECLINE: /\bdecline it\b/i,
};

/** Only compile cases once the compiler handles Night 0 R-1 (it is a stub until then). */
const ready = await compileRuleset(NIGHT0_R1).then(
  (r) => r.ok,
  () => false,
);

// ---------- helpers ----------

type Leaf = { fact: string; op: Op; value: unknown };

function leaves(c: Condition): Leaf[] {
  if ('fact' in c) return [c];
  if ('all' in c) return c.all.flatMap(leaves);
  if ('any' in c) return c.any.flatMap(leaves);
  return leaves(c.not);
}

function groups(c: Condition): Condition[] {
  if ('fact' in c) return [];
  const kids = 'all' in c ? c.all : 'any' in c ? c.any : [c.not];
  return [c, ...kids.flatMap(groups)];
}

function depth(c: Condition): number {
  if ('fact' in c) return 1;
  const kids = 'all' in c ? c.all : 'any' in c ? c.any : [c.not];
  return 1 + Math.max(0, ...kids.map(depth));
}

function isPlaceholderFact(f: unknown): boolean {
  return typeof f === 'string' && f.length > 0 && !f.startsWith('event.') && !isTableKeyword(f);
}

/**
 * Copy of the compiled `actual` condition with the two freedoms the spec allows aligned to `expected`:
 * - where expected says UNKNOWN_FACT, any placeholder fact name is accepted (not event.*, not a table keyword);
 * - is_missing ignores its value (RL 1.4), so the actual value is read as null.
 * Everything else must match exactly.
 */
function align(expected: Condition, actual: unknown): unknown {
  if (actual === null || typeof actual !== 'object') return actual;
  const a = actual as Record<string, unknown>;
  if ('fact' in expected) {
    if (!('fact' in a)) return actual;
    const out: Record<string, unknown> = { ...a };
    if (expected.fact === UNKNOWN_FACT && isPlaceholderFact(a.fact)) out.fact = UNKNOWN_FACT;
    if (a.op === 'is_missing') out.value = null;
    return out;
  }
  const pairUp = (exp: Condition[], act: unknown): unknown =>
    Array.isArray(act) && act.length === exp.length ? act.map((x, i) => align(exp[i] as Condition, x)) : act;
  if ('all' in expected) return 'all' in a ? { ...a, all: pairUp(expected.all, a.all) } : actual;
  if ('any' in expected) return 'any' in a ? { ...a, any: pairUp(expected.any, a.any) } : actual;
  return 'not' in a ? { ...a, not: align(expected.not, a.not) } : actual;
}

function comparable(rule: CompiledRule, expected: ExpectedRule): ExpectedRule {
  return {
    when: align(expected.when, rule.when) as Condition,
    then: {
      decision: rule.then.decision,
      reason: rule.then.reason,
      freeze: (rule.then.freeze as boolean | undefined) ?? false,
    },
    stop: rule.stop,
  };
}

function fixtureRulesets(): RawRuleset[] {
  const night = JSON.parse(readFileSync(new URL('./fixtures/night0.json', import.meta.url), 'utf8')) as {
    deliveries: { event: { type: string; config?: { rules: RawRuleset }; rules?: RawRuleset } }[];
  };
  const out: RawRuleset[] = [];
  for (const { event } of night.deliveries) {
    if (event.type === 'SESSION_START' && event.config) out.push(event.config.rules);
    if (event.type === 'RULES_UPDATE' && event.rules) out.push(event.rules);
  }
  return out;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- 1. The data itself (always runs) ----------

describe('Member 3 rule sentences: the case data', () => {
  it('has unique names and non-empty texts', () => {
    const names = CASES.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    for (const c of CASES) expect(c.text.trim().length, c.name).toBeGreaterThan(0);
  });

  it('copies the three Night 0 texts verbatim from test/fixtures/night0.json', () => {
    const rulesets = fixtureRulesets();
    expect(rulesets[0]).toEqual(NIGHT0_R1);
    const texts = rulesets.flatMap((r) => r.rules.map((x) => x.text));
    for (const t of [NIGHT0_R1_ATO02, NIGHT0_R2_ATO02, NIGHT0_R2_ATO03]) expect(texts).toContain(t);
    const night0Cases = CASES.filter((c) => c.group === 'night0').map((c) => c.text);
    expect(night0Cases).toEqual([NIGHT0_R1_ATO02, NIGHT0_R2_ATO02, NIGHT0_R2_ATO03]);
  });

  it('uses only real keywords, valid operators and values of the right type', () => {
    const eventFields = new Set<string>(EVENT_FIELDS);
    for (const c of CASES) {
      for (const l of leaves(c.expected.when)) {
        const where = `${c.name}: ${JSON.stringify(l)}`;
        const known = l.fact === UNKNOWN_FACT || eventFields.has(l.fact) || isTableKeyword(l.fact);
        expect(known, where).toBe(true);
        expect(OPS, where).toContain(l.op);
        const v = l.value;
        const scalar = (x: unknown): boolean => ['string', 'number', 'boolean'].includes(typeof x);
        switch (l.op) {
          case 'eq':
          case 'neq':
            expect(scalar(v), where).toBe(true);
            break;
          case 'gt':
          case 'gte':
          case 'lt':
          case 'lte':
            expect(Number.isInteger(v), where).toBe(true);
            break;
          case 'in':
          case 'not_in':
            expect(Array.isArray(v) && v.every(scalar), where).toBe(true);
            break;
          case 'contains_any':
            expect(Array.isArray(v) && v.every((x) => typeof x === 'string'), where).toBe(true);
            break;
          case 'is_missing':
            expect(v, where).toBeNull();
            break;
        }
      }
      expect(depth(c.expected.when), c.name).toBeLessThanOrEqual(5);
    }
  });

  it('uses valid outcomes (freeze only on DECLINE)', () => {
    for (const c of CASES) {
      const { decision, reason, freeze } = c.expected.then;
      expect(DECISIONS, c.name).toContain(decision);
      expect(Object.keys(REASON_WORDS), c.name).toContain(reason);
      expect(typeof freeze, c.name).toBe('boolean');
      expect(typeof c.expected.stop, c.name).toBe('boolean');
      if (freeze) expect(decision, c.name).toBe('DECLINE');
    }
  });

  it('covers all 8 built-in facts and all 49 features', () => {
    const used = new Set(CASES.flatMap((c) => leaves(c.expected.when).map((l) => l.fact)));
    expect(BUILTIN_FACTS.length + FEATURES.length).toBe(57);
    const missing = [...BUILTIN_FACTS, ...FEATURES].filter((k) => !used.has(k));
    expect(missing).toEqual([]);
  });

  it('covers every operator, decision, reason, freeze and stop value', () => {
    const ops = new Set(CASES.flatMap((c) => leaves(c.expected.when).map((l) => l.op)));
    expect([...ops].sort()).toEqual([...OPS].sort());
    expect(new Set(CASES.map((c) => c.expected.then.decision)).size).toBe(3);
    expect(new Set(CASES.map((c) => c.expected.then.reason)).size).toBe(6);
    expect(new Set(CASES.map((c) => c.expected.then.freeze)).size).toBe(2);
    expect(new Set(CASES.map((c) => c.expected.stop)).size).toBe(2);
  });

  it('says every outcome with the RL 1.7 words, matching the expected outcome', () => {
    for (const c of CASES) {
      const { decision, reason, freeze } = c.expected.then;
      for (const d of DECISIONS) expect(DECISION_WORDS[d].test(c.text), `${c.name}: ${d}`).toBe(d === decision);
      for (const [r, words] of Object.entries(REASON_WORDS)) {
        expect(c.text.includes(words), `${c.name}: ${r}`).toBe(r === reason);
      }
      expect(c.text.includes('freeze the account'), c.name).toBe(freeze);
      expect(c.text.includes("don't check any further rules"), c.name).toBe(c.expected.stop);
      expect(c.text.includes('keep checking the rest'), c.name).toBe(!c.expected.stop);
    }
  });

  it('keeps the RL 1.7 conventions (no vague or banned words, four kinds, values said exactly)', () => {
    const banned = /\b(over|under|above|below|up to|within|between|around|about|unless|stop|block|reject|flag|allow)\b/i;
    const fourKinds =
      /\((transfers, MFS cash-outs, card payments or bill payments|a transfer, MFS cash-out, card payment or bill payment)\)/;
    const opWords: Partial<Record<Op, RegExp>> = {
      gte: /\b(or more|at least)\b/,
      lte: /\b(or less|no more than)\b/,
      gt: /(?<!no )\bmore than\b/,
      lt: /\bless than\b/,
      neq: /\b(is not equal to|is something other than)\b/,
      in: /\b(is one of|one of an empty list of values, which is never true)\b/,
      not_in: /\bis none of\b/,
      contains_any: /contains any of these, ignoring case:/,
      is_missing: /\bis missing or null\b/,
    };
    const enumFields = new Set<string>(ENUM_EVENT_FIELDS);
    for (const c of CASES) {
      expect(banned.test(c.text), `${c.name}: banned word`).toBe(false);
      if (/outgoing payment/.test(c.text)) expect(fourKinds.test(c.text), `${c.name}: four kinds`).toBe(true);
      for (const g of groups(c.expected.when)) {
        if ('not' in g) expect(c.text, c.name).toContain('it is not the case that');
        if ('all' in g && g.all.length === 0) {
          expect(c.text, c.name).toContain('all of an empty list of conditions are met, which is always true');
        }
      }
      for (const l of leaves(c.expected.when)) {
        const where = `${c.name}: ${JSON.stringify(l)}`;
        const re = opWords[l.op];
        if (re) expect(re.test(c.text), `${where}: operator words`).toBe(true);
        const values = Array.isArray(l.value) ? (l.value as unknown[]) : [l.value];
        for (const v of values) {
          if (typeof v === 'number') {
            expect(new RegExp(`(^|[^\\d-])${escapeRe(String(v))}(?!\\d)`).test(c.text), `${where}: number`).toBe(true);
          } else if (typeof v === 'string' && !enumFields.has(l.fact)) {
            expect(c.text, `${where}: quoted value`).toContain(`"${v}"`);
          }
        }
      }
    }
  });
});

// ---------- 2. Member 2's compiler against the cases (skipped while it is a stub) ----------
//
// A WRONG compiled rule always fails. A text the strict parser cannot compile goes to the LLM fallback
// (TEAM_PLAN §5.1); without GEMINI_API_KEY that fallback is off, so such a case is SKIPPED, not failed:
// it marks a phrase missing from the parser's list, and the team's `npm test` stays green.

describe.skipIf(!ready)('rule compiler: Member 3 test sentences', () => {
  for (const c of CASES) {
    it(`[${c.group}] ${c.name}`, async (ctx) => {
      const result = await compileRuleset(caseRuleset(c.text));
      if (!result.ok && !llmAvailable()) {
        ctx.skip('parser cannot compile this phrase yet and the LLM fallback has no GEMINI_API_KEY here');
        return;
      }
      expect(result.ok, 'must compile (a text the table does not define still compiles, never 422)').toBe(true);
      if (!result.ok) return;
      expect(result.ruleset.rules).toHaveLength(1);
      const [rule] = result.ruleset.rules;
      if (!rule) return;
      expect(comparable(rule, c.expected)).toEqual(c.expected);
    }, 15_000);
  }
});
