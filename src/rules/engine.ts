/**
 * Owner: Member 2 (Rules).
 * Run a compiled ruleset on one event. Spec: RL 1.2, PS 10.2 step 4.
 *
 * TODO (Member 2):
 *  - Walk enabled rules in order (already sorted). Collect every matching rule.
 *  - A matching rule with stop = true ends evaluation.
 *  - Final decision / reason_codes when several rules match: confirm against Night 0 and the spec
 *    (reason_codes = matched rules' reasons in evaluation order; decision precedence must be decided).
 *  - No match -> default decision and [default.reason].
 *  - freeze = any matched DECLINE rule with then.freeze.
 */
import type { CompiledRuleset, FactLookup, RuleRunResult } from '../contract/types.js';

export function runRules(ruleset: CompiledRuleset, lookup: FactLookup): RuleRunResult {
  // TODO (Member 2): implement.
  void lookup;
  return {
    decision: ruleset.default.decision,
    reasonCodes: [ruleset.default.reason],
    matchedRuleIds: [],
    freeze: false,
  };
}
