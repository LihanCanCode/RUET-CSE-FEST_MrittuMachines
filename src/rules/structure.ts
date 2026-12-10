/**
 * Owner: Member 2 (Rules).
 * Stage 3: condition text -> all / any / not tree. The desk must mark grouping explicitly (RL 1.7),
 * so we try every split the grouping words allow and keep only readings where EVERY part parses.
 * Exactly one distinct reading = sure; zero or several = unsure.
 */
import type { Condition } from '../contract/types.js';
import { parseLeaf } from './leaf.js';
import { trimPunct } from './normalize.js';

const MAX_SEPARATORS = 12;
const MAX_READINGS = 8;

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
};

const LEAD_FILLER =
  /^(and |or )?(also |then )?(on top of (both of |all of |each of )?(those|that|these|this|them|it|both)|in addition( to (that|those|both of those|all of those))?|as well as that|besides that|plus|furthermore|additionally)\s*,?\s*/;

const ALL_HEADER =
  /^(?:(two|three|four|five|six|seven|eight|\d+) things(?: (?:come together|are (?:all )?true|all hold|hold|happen together|at once|are met))?|(?:all of (?:these|the following)|all these|each of these)(?: things| conditions)?(?: (?:are (?:all )?true|hold|apply|are met))?)\s*:\s*(.*)$/;
const ANY_HEADER =
  /^(?:any one of (?:these|the following)|any of (?:these|the following)|at least one of (?:these|the following)|one of these)(?: things| conditions)?(?: (?:is true|holds|applies|is met))?\s*:\s*(.*)$/;
const EMPTY_ALL = /^all of an empty list of conditions\b/;
const EMPTY_ANY = /^any (one )?of an empty list of conditions\b/;
const NOT_RE = /^it(?: is|'s) not (?:the case|true) that\s+(.*)$/;

type Sep = { start: number; end: number; kind: 'and' | 'or' | 'comma' };

export class StructureParser {
  private readonly memo = new Map<string, Condition[]>();
  /** Lists built from plain separators (no "both" / "either" / header). They are never nested in another list. */
  private readonly unmarked = new WeakSet<Condition>();

  constructor(private readonly strings: string[]) {}

  /** All distinct full readings of `text`. */
  parse(raw: string): Condition[] {
    const text = clean(raw);
    const hit = this.memo.get(text);
    if (hit) return hit;
    this.memo.set(text, []); // guards against cycles
    const out = dedupe(this.readings(text)).slice(0, MAX_READINGS);
    this.memo.set(text, out);
    return out;
  }

  private readings(text: string): Condition[] {
    if (EMPTY_ALL.test(text)) return [{ all: [] }];
    if (EMPTY_ANY.test(text)) return [{ any: [] }];

    const not = NOT_RE.exec(text);
    if (not) return this.parse(not[1]!).map((c) => ({ not: c }));

    const allHead = ALL_HEADER.exec(text);
    if (allHead) return this.headerList(allHead[2]!, 'all', countOf(allHead[1]));
    const anyHead = ANY_HEADER.exec(text);
    if (anyHead) return this.headerList(anyHead[1]!, 'any', null);

    // "either A or B, and C": the pair may be only the first item of a plain list, so try both.
    const both = /^both\s+(.*)$/.exec(text);
    if (both) return [...this.pair(both[1]!, 'and').map((p) => ({ all: p })), ...this.plainList(text)];
    const either = /^either\s+(.*)$/.exec(text);
    if (either) return [...this.pair(either[1]!, 'or').map((p) => ({ any: p })), ...this.plainList(text)];

    const results: Condition[] = [];
    const leaf = parseLeaf(text, this.strings);
    if (leaf) results.push(leaf);
    results.push(...this.plainList(text));
    return results;
  }

  /**
   * "both X and Y" / "either X or Y": split at one top-level conjunction.
   * An arm is never an unmarked list: "either A or B, and C" must not read as either(A, B-and-C).
   */
  private pair(body: string, kind: 'and' | 'or'): Condition[][] {
    const out: Condition[][] = [];
    const marked = (c: Condition) => !this.unmarked.has(c);
    for (const sep of separators(body).filter((s) => s.kind === kind)) {
      const left = this.parse(body.slice(0, sep.start)).filter(marked);
      const right = this.parse(body.slice(sep.end)).filter(marked);
      for (const l of left) for (const r of right) out.push([l, r]);
    }
    return out;
  }

  /** "N things: A, B, and C" / "all of these: …" / "any one of these: …". */
  private headerList(body: string, node: 'all' | 'any', expected: number | null): Condition[] {
    return this.partitions(body, true)
      .filter((items) => expected === null || items.length === expected)
      .map((items) => (node === 'all' ? { all: items } : { any: items }));
  }

  /** "A, B, and C" (all) or "A, B, or C" (any) without a header. */
  private plainList(text: string): Condition[] {
    const out: Condition[] = [];
    for (const { items, kind } of this.typedPartitions(text, false)) {
      const node: Condition | null = kind === 'and' ? { all: items } : kind === 'or' ? { any: items } : null;
      if (!node) continue;
      this.unmarked.add(node);
      out.push(node);
    }
    return out;
  }

  private partitions(text: string, header: boolean): Condition[][] {
    return this.typedPartitions(text, header).map((p) => p.items);
  }

  /** Every way to cut `text` at top-level separators into >= 2 parseable items. */
  private typedPartitions(text: string, header: boolean): { items: Condition[]; kind: 'and' | 'or' | 'comma' }[] {
    const seps = separators(text);
    if (seps.length === 0 || seps.length > MAX_SEPARATORS) return [];
    const out: { items: Condition[]; kind: 'and' | 'or' | 'comma' }[] = [];

    for (let mask = 1; mask < 1 << seps.length; mask++) {
      const chosen = seps.filter((_, i) => mask & (1 << i));
      const kind = listKind(chosen, header);
      if (kind === null) continue;
      const pieces = cut(text, chosen);
      const parsed = pieces.map((p) => this.parse(p).filter((c) => !this.unmarked.has(c)));
      if (parsed.some((p) => p.length !== 1)) continue;
      out.push({ items: parsed.map((p) => p[0]!), kind });
      if (out.length > MAX_READINGS) break;
    }
    return out;
  }
}

/** A list uses one conjunction type; a plain (header-less) list must end with "and"/"or". */
function listKind(chosen: Sep[], header: boolean): 'and' | 'or' | 'comma' | null {
  const conj = new Set(chosen.filter((s) => s.kind !== 'comma').map((s) => s.kind));
  if (conj.size > 1) return null;
  const only = [...conj][0] as 'and' | 'or' | undefined;
  if (header) return only === 'or' ? null : (only ?? 'comma');
  if (!only || chosen[chosen.length - 1]!.kind === 'comma') return null;
  return only;
}

/** Top-level separators (outside parentheses): ", and", ", or", "and", "or", ",", ";". */
function separators(text: string): Sep[] {
  const seps: Sep[] = [];
  const re = /\s*[,;]\s*and\s+|\s*[,;]\s*or\s+|\s+and\s+|\s+or\s+|\s*[,;]\s*/g;
  for (const m of text.matchAll(re)) {
    if (depthAt(text, m.index!) !== 0) continue;
    const word = m[0].trim().replace(/^[,;]\s*/, '');
    const kind = word === 'and' ? 'and' : word === 'or' ? 'or' : 'comma';
    seps.push({ start: m.index!, end: m.index! + m[0].length, kind });
  }
  return seps;
}

function depthAt(text: string, index: number): number {
  let depth = 0;
  for (let i = 0; i < index; i++) {
    if (text[i] === '(') depth++;
    if (text[i] === ')') depth = Math.max(0, depth - 1);
  }
  return depth;
}

function cut(text: string, chosen: Sep[]): string[] {
  const pieces: string[] = [];
  let from = 0;
  for (const s of chosen) {
    pieces.push(text.slice(from, s.start));
    from = s.end;
  }
  pieces.push(text.slice(from));
  return pieces;
}

function clean(raw: string): string {
  let t = trimPunct(raw);
  for (let i = 0; i < 3; i++) t = trimPunct(t.replace(LEAD_FILLER, ''));
  return t;
}

function countOf(word: string | undefined): number | null {
  if (!word) return null;
  return NUMBER_WORDS[word] ?? (/^\d+$/.test(word) ? Number(word) : null);
}

function dedupe(list: Condition[]): Condition[] {
  return [...new Map(list.map((c) => [JSON.stringify(c), c])).values()];
}
