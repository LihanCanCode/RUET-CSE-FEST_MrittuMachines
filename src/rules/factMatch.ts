/**
 * Owner: Member 2 (Rules).
 * Stage 5: fact phrase -> keyword. Extracts properties (measure, kinds, key, window, current, filter,
 * target), consumes the words it understood, and requires (a) no leftover meaningful words and
 * (b) EXACTLY ONE matching keyword. Anything else returns null (= unsure -> LLM).
 */
import {
  DIRECT_FACTS, FEATURE_SPECS, FILLER, familyName,
  type FeatureSpec, type Filter, type Key, type Kinds, type Measure, type Target,
} from './factTable.js';
import { isTableKeyword } from '../contract/keywords.js';

export interface FactHints {
  /** The comparison value carried a "minutes (ago)" unit, e.g. "60 minutes ago or less". */
  minutes?: boolean;
  /** A feature's own number filter was cut out before operator parsing. */
  filter?: Filter;
  /** The comparison value carried a money unit ("Taka"): never a count, distinct count or minutes. */
  money?: boolean;
}

interface Props {
  measure: Measure | null;
  kinds: Kinds | null;
  key: Key | null;
  window: number | null;
  current: boolean | null;
  filter: Filter;
  target: Target;
}

/** Consumes every match of `re` in a mutable text holder; returns the matches. */
class Phrase {
  constructor(public text: string) {}
  take(re: RegExp): RegExpExecArray[] {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
    const hits = [...this.text.matchAll(g)] as RegExpExecArray[];
    if (hits.length > 0) this.text = this.text.replace(g, ' ');
    return hits;
  }
  leftover(): string[] {
    return tokens(this.text).filter((w) => !FILLER.has(w));
  }
}

export function tokens(s: string): string[] {
  return s
    .replace(/[()[\],.;:!?"]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter(Boolean);
}

const OUT_LIST =
  /\(?\b(an? )?transfers?, (an? )?mfs cash-?outs?, (an? )?card payments?,? (or|and) (an? )?bill payments?\)?/;

const KIND_PATTERNS: [RegExp, Kinds][] = [
  [/\boutgoing (payments?|transactions?)\b/, 'OUT'],
  [/\b(transfers?|transferred) or (log ?ins?|logins?|logged in)\b|\b(log ?ins?|logins?) or transfers?\b/, 'TRANSFER|LOGIN'],
  [/\btransfers? or (mfs )?cash-?outs?\b|\b(mfs )?cash-?outs? or transfers?\b/, 'TRANSFER|CASHOUT'],
  [/\bfailed (to )?(log ?in|login)s?( attempts?)?\b|\b(unsuccessful|failed) (log ?ins?|logins?|login attempts?)\b|\b(log ?ins?|logins?) that failed\b/, 'LOGIN_FAIL'],
  [/\bsuccessful(ly)? (log ?ins?|logins?|logged in)\b|\blogged in successfully\b|\b(log ?ins?|logins?) that (worked|succeeded)\b/, 'LOGIN_OK'],
  [/\b(log ?ins?|logins?|logged in|log-ins?)\b/, 'LOGIN'],
  [/\bsim( card)? (was |were |got |has been |had been )?(swapped|swap|replaced|changed)\b|\bsim swaps?\b|\bswapped (the |their )?sim\b/, 'SIMSWAP'],
  [/\bpassword (was |has been |got |had been )?reset\b|\bpassword resets?\b|\breset (the |their )?password\b/, 'RESET'],
  [/\bdevice changes?\b|\bchanged (the |their )?devices?\b|\bmoved the account (from an old device )?to a new (one|device)\b|\bswitched devices?\b/, 'DEVCHANGE'],
  [/\b(mfs )?cash-?outs?\b|\bcashed out\b/, 'CASHOUT'],
  [/\bcard (payments?|transactions?|txns?|purchases?)\b|\bpaid by card\b/, 'CARD'],
  [/\bbill payments?\b|\bpaid (a |any )?bills?\b|\bbills?\b/, 'BILL'],
  [/\btransfers?\b|\btransferred\b/, 'TRANSFER'],
];

const TARGETS: [RegExp, Target, Measure][] = [
  [/\b(different|distinct|separate|unique) (mfs )?agents?( ids?)?\b/, 'agent', 'distinct'],
  [/\b(different|distinct|separate|unique) (sending |sender |source )?accounts?\b|\b(different|distinct) (senders|payers)\b/, 'account', 'distinct'],
  [/\b(different|distinct|separate|unique) (customers|people|persons)\b/, 'customer', 'distinct'],
  [/\b(different|distinct|separate|unique) devices?\b/, 'device', 'distinct'],
  [/\bmemo\b/, 'memo', 'last'],
  [/\b(reset )?method\b/, 'method', 'last'],
  [/\bnew device( id)?\b/, 'newDevice', 'last'],
];

const KEYS: [RegExp, Key][] = [
  [/\b(same|this|that) payee('s)?( account)?\b|\bpayee('s)? account\b|\bthe payee\b|\bthis receiving account\b/, 'payee'],
  [/\b(same|this|that) card\b|\bthe card\b/, 'card'],
  [/\b(same|this|that) device\b|\bthe device\b/, 'device'],
  [/\b(same|this|that|the) customer\b|\bthey\b|\btheir\b/, 'customer'],
  [/\b(same|this|that|the|its|their) account\b/, 'account'],
];

const WINDOW_RE =
  /\b((in|within|during|over) )?the (last |past |previous )?(\d+) minutes?( (before|prior to|leading up to|up to)( this| the current)?( one| event| payment| transfer| login| card payment| cash-?out| transaction)?)?\b/;
const INCLUDE_RE =
  /\b(including|counting|together with) (this|the current)( one| event| payment| transfer| cash-?out| card payment| transaction)?\b|\b(this|the current) (one|event|payment|transfer|transaction|cash-?out|card payment) (included|counts|counted|too|as well)\b/;
const EXCLUDE_RE =
  /\b(not counting|excluding|without counting|apart from|besides|other than) (this|the current)( one| event| payment| transfer| cash-?out| card payment| transaction)?\b/;
const SUM_RE = /\b(total|sum|combined|altogether|added up|add up)( amounts?| values?)?( of)?( amounts?)?\b|\bamounts? (added up|in total|combined)\b/;
const MAX_RE = /\b(largest|biggest|highest|maximum|max)( single)?( amount| value)?( of| among)?\b/;
const MINS_RE = /\bminutes? (since|ago|have passed|has passed)\b|\bhow (long|many minutes) ago\b|\bsince\b/;
const NEW_PAYEE_RE = /\bto (new )?payees? (that |whom |who )?(they|the customer|this customer|it) (have|has|had) never paid( before)?\b|\bto new payees\b|\bwhose payee (was|is) new\b/;

function extractProps(p: Phrase, hints: FactHints): Props | null {
  const props: Props = {
    measure: null, kinds: null, key: null, window: null, current: null,
    filter: hints.filter ?? 'none', target: 'none',
  };
  if (p.take(OUT_LIST).length > 0) props.kinds = 'OUT';
  if (p.take(NEW_PAYEE_RE).length > 0) props.filter = 'newPayee';

  for (const [re, target, measure] of TARGETS) {
    if (p.take(re).length === 0) continue;
    if (props.target !== 'none') return null;
    props.target = target;
    props.measure = measure;
  }
  for (const [re, kinds] of KIND_PATTERNS) {
    if (p.take(re).length === 0) continue;
    if (props.kinds !== null && props.kinds !== kinds && !(props.kinds === 'OUT' && kinds === 'OUT')) return null;
    props.kinds = kinds;
  }
  const win = p.take(WINDOW_RE);
  if (win.length > 1) return null;
  if (win.length === 1) props.window = Number(win[0]![4]);
  // Exclusion first: "not counting this one" contains "counting this one".
  const excluded = p.take(EXCLUDE_RE).length > 0;
  const included = p.take(INCLUDE_RE).length > 0;
  if (excluded && included) return null;
  if (excluded || included) props.current = included;

  const measures: Measure[] = [];
  if (p.take(SUM_RE).length > 0) measures.push('sum');
  if (p.take(MAX_RE).length > 0) measures.push('max');
  if (p.take(MINS_RE).length > 0 || hints.minutes) measures.push('minsSince');
  if (props.measure) measures.push(props.measure);
  if (new Set(measures).size > 1) return null;
  const stated = measures[0];
  if (hints.money) {
    // "sent 20000 Taka in outgoing payments in the 15 minutes before" = a sum, never a count.
    if (stated && stated !== 'sum' && stated !== 'max') return null;
    props.measure = stated ?? (props.window !== null ? 'sum' : null);
  } else {
    props.measure = stated ?? (props.window !== null ? 'count' : null);
  }

  for (const [re, key] of KEYS) {
    if (p.take(re).length === 0) continue;
    if (props.key !== null && props.key !== key) return null;
    props.key = key;
  }
  return props;
}

function specMatches(s: FeatureSpec, pr: Props, ignoreWindow: boolean): boolean {
  if (s.measure !== pr.measure || s.kinds !== pr.kinds) return false;
  if (pr.key !== null && s.key !== pr.key) return false;
  if (pr.current !== null && s.current !== pr.current) return false;
  if (s.filter !== pr.filter || s.target !== pr.target) return false;
  if (ignoreWindow) return s.window !== null && pr.window !== null;
  return s.window === pr.window;
}

function matchFeature(phrase: string, hints: FactHints): string | null {
  const p = new Phrase(` ${phrase} `);
  const props = extractProps(p, hints);
  if (!props || props.kinds === null || props.measure === null) return null;
  if (p.leftover().length > 0) return null;

  const exact = FEATURE_SPECS.filter((s) => specMatches(s, props, false));
  if (exact.length === 1) return exact[0]!.keyword;
  if (exact.length > 1) return null;

  // A known family with a window the table does not define -> that name, read as missing.
  const family = FEATURE_SPECS.filter((s) => specMatches(s, props, true));
  const names = [...new Set(family.map((s) => familyName(s, props.window!)))].sort();
  // Every such name is outside the keyword table, so each one reads as missing: any is correct.
  if (names.length > 0 && names.every((n) => !isTableKeyword(n))) return names[0]!;
  return null;
}

const DIRECT_INDEX: ReadonlyMap<string, string | null> = (() => {
  const index = new Map<string, string | null>();
  for (const [phrase, keyword] of Object.entries(DIRECT_FACTS)) {
    const k = directKey(phrase);
    index.set(k, index.has(k) && index.get(k) !== keyword ? null : keyword);
  }
  return index;
})();

function directKey(phrase: string): string {
  return tokens(phrase).filter((w) => !FILLER.has(w)).join(' ');
}

function matchDirect(phrase: string): string | null {
  const key = directKey(phrase);
  return key.length > 0 ? (DIRECT_INDEX.get(key) ?? null) : null;
}

/** Fact phrase -> keyword, or null if not exactly one keyword fits. */
export function matchFact(phrase: string, hints: FactHints = {}): string | null {
  const feature = matchFeature(phrase, hints);
  // Under a minutes unit only a minutes built-in may match directly (e.g. mins_since_beneficiary_add).
  const raw = hints.filter ? null : matchDirect(phrase);
  const direct = raw && hints.minutes && !raw.includes('mins') ? null : raw;
  if (feature && direct && feature !== direct) return null;
  return feature ?? direct;
}
