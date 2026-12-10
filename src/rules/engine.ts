/**
 * Owner: Member 2 (Rules).
 * Run a compiled ruleset on one event. Spec: RL 1.2, PS 10.2 step 4.
 *
 * - Enabled rules in order (compiler already sorted: priority asc, then id by code point).
 * - Every matching rule is collected; a matching rule with stop = true ends evaluation.
 * - No match: the ruleset default.
 * - Several matches (TEAM DECISION, TEAM_PLAN §5): the most severe decision wins
 *   (DECLINE > HOLD > APPROVE). reason_codes = matched rules' reasons in evaluation order,
 *   without duplicates; NONE is dropped when a real fraud reason is present.
 * - freeze = final decision is DECLINE and any matched DECLINE rule has freeze (PS 10.2 step 6).
 */
import type {
  CompiledRule, CompiledRuleset, FactLookup, FraudReason, RuleDecision, RuleRunResult,
} from '../contract/types.js';
import { evaluate } from './evaluator.js';

const SEVERITY: Record<RuleDecision, number> = { APPROVE: 0, HOLD: 1, DECLINE: 2 };

export function runRules(ruleset: CompiledRuleset, lookup: FactLookup): RuleRunResult {
  const matched = matchRules(ruleset.rules, lookup);
  if (matched.length === 0) {
    return {
      decision: ruleset.default.decision,
      reasonCodes: [ruleset.default.reason],
      matchedRuleIds: [],
      freeze: false,
    };
  }

  const decision = matched
    .map((r) => r.then.decision)
    .reduce((a, b) => (SEVERITY[b] > SEVERITY[a] ? b : a));

  return {
    decision,
    reasonCodes: collectReasons(matched),
    matchedRuleIds: matched.map((r) => r.id),
    freeze: decision === 'DECLINE' && matched.some((r) => r.then.decision === 'DECLINE' && r.then.freeze),
  };
}

function matchRules(rules: CompiledRule[], lookup: FactLookup): CompiledRule[] {
  const matched: CompiledRule[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (!evaluate(rule.when, lookup)) continue;
    matched.push(rule);
    if (rule.stop) break;
  }
  return matched;
}

function collectReasons(matched: CompiledRule[]): FraudReason[] {
  const unique = [...new Set(matched.map((r) => r.then.reason))];
  const real = unique.filter((r) => r !== 'NONE');
  return real.length > 0 ? real : ['NONE'];
}
