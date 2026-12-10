/**
 * Owner: Member 2 (Rules).
 * English rule text -> CompiledRule. Spec: RL 1.1 - 1.8, RL 2 (keyword table).
 *
 * TODO (Member 2):
 *  - compileRule(text): parse outcome (decision / reason / freeze / stop) and the condition tree.
 *  - Only emit facts that are `event.<path>` or in contract/keywords.ts. Anything the table does not
 *    define must still compile, as a fact name that resolves to MISSING (RL 1.6 item 5).
 *  - Values keep their JSON type exactly: "the number 1" -> 1, "the string \"7000\"" -> "7000".
 *  - Sort rules by priority asc, then id by code point (not localeCompare).
 *  - Any failure -> { ok: false } (gateway answers 422 COMPILATION_FAILED).
 *  - Cache by rule text so a repeated text never recompiles.
 */
import type { CompileResult, CompiledRule, RawRule, RawRuleset } from '../contract/types.js';

export async function compileRuleset(raw: RawRuleset): Promise<CompileResult> {
  try {
    const compiled = await Promise.all(raw.rules.map(compileRule));
    if (compiled.some((r) => r === null)) return { ok: false };
    const rules = (compiled as CompiledRule[]).sort(byPriorityThenId);
    return { ok: true, ruleset: { version: raw.version, default: raw.default, rules } };
  } catch {
    return { ok: false };
  }
}

/** Compile one rule. Return null if the text cannot be understood. */
async function compileRule(rule: RawRule): Promise<CompiledRule | null> {
  // TODO (Member 2): real translation of rule.text.
  void rule;
  return null;
}

function byPriorityThenId(a: CompiledRule, b: CompiledRule): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
