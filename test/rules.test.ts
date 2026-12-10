/** Owner: Member 2 (Rules). */
import { describe, it, expect } from 'vitest';
import type { CompiledRuleset, Condition, FactValue } from '../src/contract/types.js';
import { evaluate, evaluateLeaf } from '../src/rules/evaluator.js';
import { runRules } from '../src/rules/engine.js';
import { crossCheck, validateRule, isAllowedFact } from '../src/rules/validator.js';
import { checkRule, compileText } from '../src/rules/compiler.js';
import { parseRule } from '../src/rules/parser.js';
import { GOLD } from './rules.gold.js';
import { PARAPHRASES } from './rules.paraphrase.js';
import { FEATURE_PARAPHRASES } from './rules.features.js';

const lookupOf = (facts: Record<string, FactValue>) => (k: string): FactValue => facts[k];

describe('evaluator: operators (RL 1.4)', () => {
  it('missing / null make every op false except is_missing', () => {
    for (const op of ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in', 'contains_any']) {
      expect(evaluateLeaf(op, undefined, 1)).toBe(false);
      expect(evaluateLeaf(op, null, [1])).toBe(false);
    }
    expect(evaluateLeaf('is_missing', undefined, null)).toBe(true);
    expect(evaluateLeaf('is_missing', null, null)).toBe(true);
    expect(evaluateLeaf('is_missing', 0, null)).toBe(false);
  });

  it('booleans are not numbers', () => {
    expect(evaluateLeaf('eq', true, 1)).toBe(false);
    expect(evaluateLeaf('neq', true, 1)).toBe(false);
    expect(evaluateLeaf('gte', true, 0)).toBe(false);
    expect(evaluateLeaf('in', true, [1])).toBe(false);
    expect(evaluateLeaf('not_in', true, [1])).toBe(true);
  });

  it('type mismatch makes neq false', () => {
    expect(evaluateLeaf('neq', '7000', 7000)).toBe(false);
    expect(evaluateLeaf('neq', 7001, 7000)).toBe(true);
  });

  it('numeric comparisons and boundaries', () => {
    expect(evaluateLeaf('gte', 50000, 50000)).toBe(true);
    expect(evaluateLeaf('gt', 50000, 50000)).toBe(false);
    expect(evaluateLeaf('lte', 60, 60)).toBe(true);
    expect(evaluateLeaf('lt', 60, 60)).toBe(false);
  });

  it('in / not_in with empty lists', () => {
    expect(evaluateLeaf('in', 'BD', [])).toBe(false);
    expect(evaluateLeaf('not_in', 'BD', [])).toBe(true);
    expect(evaluateLeaf('in', 'BD', ['IN', 'BD'])).toBe(true);
  });

  it('contains_any is NFC + case-insensitive substring', () => {
    expect(evaluateLeaf('contains_any', 'Invest BONUS now', ['bonus'])).toBe(true);
    expect(evaluateLeaf('contains_any', 'café', ['CAFÉ'])).toBe(true);
    expect(evaluateLeaf('contains_any', 'anything', [''])).toBe(true);
    expect(evaluateLeaf('contains_any', 'anything', [])).toBe(false);
    expect(evaluateLeaf('contains_any', 123, ['1'])).toBe(false);
  });

  it('empty all is true, empty any is false, not inverts', () => {
    const look = lookupOf({});
    expect(evaluate({ all: [] }, look)).toBe(true);
    expect(evaluate({ any: [] }, look)).toBe(false);
    expect(evaluate({ not: { fact: 'x', op: 'eq', value: 1 } }, look)).toBe(true);
  });
});

describe('engine', () => {
  const leaf = (fact: string, value: number): Condition => ({ fact, op: 'gte', value });
  const ruleset: CompiledRuleset = {
    version: 'T',
    default: { decision: 'APPROVE', reason: 'NONE' },
    rules: [
      { id: 'A', priority: 10, enabled: true, when: leaf('f.a', 1), then: { decision: 'HOLD', reason: 'ACCOUNT_TAKEOVER', freeze: false }, stop: false },
      { id: 'B', priority: 20, enabled: true, when: leaf('f.b', 1), then: { decision: 'DECLINE', reason: 'MULE_ACTIVITY', freeze: true }, stop: true },
      { id: 'C', priority: 30, enabled: true, when: leaf('f.c', 1), then: { decision: 'HOLD', reason: 'CARD_TESTING', freeze: false }, stop: false },
    ],
  };

  it('no match returns the default', () => {
    expect(runRules(ruleset, lookupOf({}))).toEqual({ decision: 'APPROVE', reasonCodes: ['NONE'], matchedRuleIds: [], freeze: false });
  });

  it('stop ends evaluation; most severe decision wins', () => {
    const r = runRules(ruleset, lookupOf({ 'f.a': 1, 'f.b': 1, 'f.c': 1 }));
    expect(r).toEqual({ decision: 'DECLINE', reasonCodes: ['ACCOUNT_TAKEOVER', 'MULE_ACTIVITY'], matchedRuleIds: ['A', 'B'], freeze: true });
  });

  it('team decision: HOLD + DECLINE both matching (no stop) gives DECLINE, reasons in rule order', () => {
    const scenario: CompiledRuleset = {
      version: 'S',
      default: { decision: 'APPROVE', reason: 'NONE' },
      rules: [
        { id: 'R-MULE-01', priority: 10, enabled: true, when: leaf('f.senders_to_cp_60m', 3), then: { decision: 'HOLD', reason: 'MULE_ACTIVITY', freeze: false }, stop: false },
        { id: 'R-SCAM-01', priority: 20, enabled: true, when: leaf('event.amount', 20000), then: { decision: 'DECLINE', reason: 'SOCIAL_ENGINEERING_SCAM', freeze: false }, stop: false },
      ],
    };
    const r = runRules(scenario, lookupOf({ 'f.senders_to_cp_60m': 4, 'event.amount': 25000 }));
    expect(r).toEqual({
      decision: 'DECLINE',
      reasonCodes: ['MULE_ACTIVITY', 'SOCIAL_ENGINEERING_SCAM'],
      matchedRuleIds: ['R-MULE-01', 'R-SCAM-01'],
      freeze: false,
    });
  });

  it('APPROVE "no fraud reason" + HOLD: NONE is dropped', () => {
    const scenario: CompiledRuleset = {
      ...ruleset,
      rules: [
        { id: 'OK', priority: 1, enabled: true, when: leaf('f.a', 1), then: { decision: 'APPROVE', reason: 'NONE', freeze: false }, stop: false },
        { id: 'ATO', priority: 2, enabled: true, when: leaf('f.a', 1), then: { decision: 'HOLD', reason: 'ACCOUNT_TAKEOVER', freeze: false }, stop: false },
      ],
    };
    const r = runRules(scenario, lookupOf({ 'f.a': 1 }));
    expect(r.decision).toBe('HOLD');
    expect(r.reasonCodes).toEqual(['ACCOUNT_TAKEOVER']);
  });

  it('disabled rules are skipped', () => {
    const off = { ...ruleset, rules: ruleset.rules.map((r) => (r.id === 'B' ? { ...r, enabled: false } : r)) };
    const r = runRules(off, lookupOf({ 'f.b': 1, 'f.c': 1 }));
    expect(r.matchedRuleIds).toEqual(['C']);
  });
});

describe('validator', () => {
  it('accepts every gold rule and its text', () => {
    for (const g of GOLD) {
      const rule = { id: 'X', priority: 1, enabled: true, ...g.expected };
      expect(validateRule(rule)).toEqual([]);
      expect(crossCheck(g.text, rule)).toEqual([]);
    }
  });

  it('allowed facts', () => {
    expect(isAllowedFact('f.failed_logins_45m')).toBe(true);
    expect(isAllowedFact('f.failed_logins_40m')).toBe(true);
    expect(isAllowedFact('f.made_up_thing')).toBe(false);
    expect(isAllowedFact('event.customer.segment')).toBe(true);
    expect(isAllowedFact('undefined.risk_score')).toBe(true);
  });

  it('cross-check catches a wrong number', () => {
    const g = GOLD[0]!;
    const bad = JSON.parse(JSON.stringify(g.expected).replace('50000', '5000'));
    expect(crossCheck(g.text, { id: 'X', priority: 1, enabled: true, ...bad }).length).toBeGreaterThan(0);
  });

  // A real Groq answer put a string inside "all"; crossCheck threw and the error crashed the process.
  it('checkRule rejects a malformed LLM condition instead of throwing', () => {
    const g = GOLD[0]!;
    for (const when of [{ all: ['fact'] }, { any: [null] }, { not: 'x' }, { all: [{ any: [7] }] }]) {
      const malformed = { ...g.expected, when } as unknown as typeof g.expected;
      expect(() => checkRule(g.text, malformed)).not.toThrow();
      expect(checkRule(g.text, malformed).length).toBeGreaterThan(0);
    }
  });
});

describe('parser (no LLM)', () => {
  for (const g of GOLD) {
    it(`gold: ${g.name}`, () => {
      const r = parseRule(g.text);
      expect(r.sure).toBe(true);
      expect(r.rule).toEqual(g.expected);
    });
  }

  it('never accepts a wrong translation on the paraphrase set', () => {
    for (const c of PARAPHRASES) {
      const r = parseRule(c.text);
      const accepted = r.sure && r.rule !== null && checkRule(c.text, r.rule).length === 0;
      if (accepted) expect(r.rule, c.text).toEqual(c.expected);
    }
  });

  it('solves at least 90% of the paraphrase set without the LLM', () => {
    const solved = PARAPHRASES.filter((c) => {
      const r = parseRule(c.text);
      return r.sure && JSON.stringify(r.rule) === JSON.stringify(c.expected);
    }).length;
    expect(solved / PARAPHRASES.length).toBeGreaterThanOrEqual(0.9);
  });

  it('never accepts a wrong translation on the feature coverage set', () => {
    for (const c of FEATURE_PARAPHRASES) {
      const r = parseRule(c.text);
      const accepted = r.sure && r.rule !== null && checkRule(c.text, r.rule).length === 0;
      if (accepted) expect(r.rule, c.text).toEqual(c.expected);
    }
  });

  it('solves at least 90% of the feature coverage set without the LLM', () => {
    const solved = FEATURE_PARAPHRASES.filter((c) => {
      const r = parseRule(c.text);
      return r.sure && JSON.stringify(r.rule) === JSON.stringify(c.expected);
    }).length;
    expect(solved / FEATURE_PARAPHRASES.length).toBeGreaterThanOrEqual(0.9);
  });

  it('is unsure (not wrong) when "this one" inclusion is not stated and both versions exist', () => {
    const text = "If the combined amount of the account's outgoing payments in the 30 minutes before this one is at least 80000 Taka, hold it for the analysts as an account takeover and keep checking the rest.";
    expect(parseRule(text).sure).toBe(false);
  });

  it('is unsure (not wrong) about a fact the keyword table does not define', () => {
    expect(parseRule("If the customer's risk score is more than 80, decline it as an account takeover and don't check any further rules.").sure).toBe(false);
  });
});

describe.skipIf(process.env.RUN_LLM !== '1')('compiler end-to-end (calls the LLM, opt-in: RUN_LLM=1)', () => {
  it('undefined fact goes to the LLM and becomes a missing placeholder', async () => {
    const c = PARAPHRASES[PARAPHRASES.length - 1]!;
    expect(await compileText(c.text)).toEqual(c.expected);
  }, 20000);

  for (const g of GOLD) {
    it(`compiles: ${g.name}`, async () => {
      expect(await compileText(g.text)).toEqual(g.expected);
    }, 20000);
  }
});
