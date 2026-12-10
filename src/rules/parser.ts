/**
 * Owner: Member 2 (Rules).
 * Strict parser (Stages 1-5). `sure` only when the outcome is clean and the condition has
 * exactly one reading in which every leaf is certain. Otherwise the compiler asks the LLM.
 */
import type { ParseResult } from './types.js';
import { normalize } from './normalize.js';
import { extractOutcome } from './outcome.js';
import { StructureParser } from './structure.js';

export function parseRule(text: string): ParseResult {
  const { text: clean, strings } = normalize(text);
  const outcome = extractOutcome(clean);
  if ('problems' in outcome) return { rule: null, sure: false, problems: outcome.problems };

  const readings = new StructureParser(strings).parse(outcome.condition);
  if (readings.length !== 1) {
    const why = readings.length === 0 ? 'no full reading of the condition' : `${readings.length} readings`;
    return { rule: null, sure: false, problems: [why] };
  }

  return {
    rule: {
      when: readings[0]!,
      then: { decision: outcome.decision, reason: outcome.reason, freeze: outcome.freeze },
      stop: outcome.stop,
    },
    sure: true,
    problems: [],
  };
}
