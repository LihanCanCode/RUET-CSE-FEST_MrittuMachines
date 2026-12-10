/**
 * Owner: Member 2 (Rules).
 * One JSON line per compiled rule on stderr, so every LLM fallback is visible
 * (each one shows a phrase the parser is missing). Silence with RULES_LOG=off.
 */
import type { CoreRule } from './types.js';

export type CompileSource = 'parser' | 'llm' | 'failed';

export function logCompile(source: CompileSource, text: string, rule: CoreRule | null, problems: string[] = []): CoreRule | null {
  if (process.env.RULES_LOG !== 'off') {
    const line = { at: 'rule-compile', source, text: text.slice(0, 160), problems: problems.slice(0, 5) };
    process.stderr.write(`${JSON.stringify(line)}\n`);
  }
  return rule;
}
