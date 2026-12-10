/**
 * Owner: Member 2 (Rules).
 * Stage 1: clean-up. Quoted values become placeholders ⟦0⟧, ⟦1⟧ … (kept exactly, RL 1.7),
 * apostrophes are unified, spacing collapsed, everything else lower-cased.
 */

export interface Normalized {
  text: string;
  strings: string[];
}

const QUOTE_RE = /["“”]([^"“”]*)["“”]/g;

export function normalize(raw: string): Normalized {
  const strings: string[] = [];
  const parts = raw.split(QUOTE_RE);
  // split() with one capture group alternates: outside, quoted, outside, quoted, ...
  const text = parts
    .map((part, i) => {
      if (i % 2 === 1) {
        strings.push(part);
        return ` ⟦${strings.length - 1}⟧ `;
      }
      return part.replace(/[’‘`]/g, "'").toLowerCase();
    })
    .join('')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/\(\s+/g, '(')
    .trim();
  return { text, strings };
}

/** Placeholder index in a token like "⟦3⟧", or null. */
export function placeholderIndex(token: string): number | null {
  const m = /^⟦(\d+)⟧$/.exec(token.trim());
  return m ? Number(m[1]) : null;
}

/** Strip surrounding punctuation and spaces. */
export function trimPunct(s: string): string {
  return s.replace(/^[\s,.;:]+|[\s,.;:]+$/g, '');
}
