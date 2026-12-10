/**
 * Owner: Member 2 (Rules).
 * English rule text -> CompiledRule. Spec: RL 1.1 - 1.8. Plan: TEAM_PLAN §5.1, docs/M2_RULES_PLAN.md.
 *
 *   text -> runtime cache -> parser (sure + valid?) -> LLM (valid?) -> null (=> 422)
 *
 * The cache only holds texts compiled while the server runs. No preloaded answers.
 */
import type { CompileResult, CompiledRule, RawRule, RawRuleset } from '../contract/types.js';
import type { CoreRule } from './types.js';
import { parseRule } from './parser.js';
import { llmTranslate, toCoreRule } from './llm.js';
import { crossCheck, validateRule } from './validator.js';
import { logCompile } from './log.js';

/** Text -> compiled core (or null). Stores the promise so concurrent identical texts compile once. */
const cache = new Map<string, Promise<CoreRule | null>>();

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

async function compileRule(rule: RawRule): Promise<CompiledRule | null> {
  const core = await compileText(rule.text);
  return core ? { id: rule.id, priority: rule.priority, enabled: rule.enabled, ...core } : null;
}

export function compileText(text: string): Promise<CoreRule | null> {
  const hit = cache.get(text);
  if (hit) return hit;
  const pending = translate(text).catch(() => null);
  cache.set(text, pending);
  // Do not keep failures: a transient LLM error must not fail the same text forever.
  void pending.then((core) => core === null && cache.delete(text));
  return pending;
}

/** Problems of a candidate rule; empty means it can be accepted. */
export function checkRule(text: string, core: CoreRule): string[] {
  const asRule: CompiledRule = { id: '', priority: 0, enabled: true, ...core };
  const problems = validateRule(asRule);
  // crossCheck walks the condition tree and assumes it is well formed; an LLM answer may not be
  // (e.g. a string inside "all"), so it runs only on a rule that passed validation.
  return problems.length > 0 ? problems : crossCheck(text, asRule);
}

async function translate(text: string): Promise<CoreRule | null> {
  const parsed = safeParse(text);
  if (parsed.rule && parsed.sure) {
    const problems = checkRule(text, parsed.rule);
    if (problems.length === 0) return logCompile('parser', text, parsed.rule);
    parsed.problems.push(...problems);
  }

  const isValid = (raw: unknown): boolean => {
    const core = toCoreRule(raw);
    return core !== null && checkRule(text, core).length === 0;
  };
  const llmRule = toCoreRule(await llmTranslate(text, parsed.problems.join('; ') || undefined, isValid));
  if (llmRule) return logCompile('llm', text, llmRule);

  logCompile('failed', text, null, parsed.problems);
  return null;
}

function safeParse(text: string): ReturnType<typeof parseRule> {
  try {
    return parseRule(text);
  } catch (error: unknown) {
    return { rule: null, sure: false, problems: [`parser crashed: ${String(error)}`] };
  }
}

function byPriorityThenId(a: CompiledRule, b: CompiledRule): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
