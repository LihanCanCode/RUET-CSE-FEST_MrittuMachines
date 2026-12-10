/**
 * Owner: Member 2 (Rules). Types internal to the rules module.
 */
import type { CompiledRule } from '../contract/types.js';

/** What a rule text compiles to: everything except the JSON fields id / priority / enabled. */
export type CoreRule = Pick<CompiledRule, 'when' | 'then' | 'stop'>;

/** Parser result: `sure` is false when any part could not be decided with certainty. */
export interface ParseResult {
  rule: CoreRule | null;
  sure: boolean;
  problems: string[];
}
