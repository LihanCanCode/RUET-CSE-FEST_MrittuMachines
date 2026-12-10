/**
 * Owner: Member 2 (Rules).
 * Stage 4: one leaf text -> { fact, op, value }. Returns null when not certain.
 * Order: implicit leaves (the phrase is fact + value), then explicit operator phrases.
 */
import type { Condition, Op } from '../contract/types.js';
import { matchFact, tokens, type FactHints } from './factMatch.js';
import { FILLER, type Filter } from './factTable.js';
import { placeholderIndex, trimPunct } from './normalize.js';

/** The yes/no facts of the keyword table. */
const BOOLEAN_FACTS = new Set([
  'event.success', 'txn.geo_is_home', 'counterparty.is_new', 'counterparty.confirmed_fraud',
]);

const NUM = '(-?\\d+)';
const UNIT = '((?: (?:taka|tk|minutes?|mins?|days?|hours?|percent))(?: ago)?)?';

interface OpPattern {
  re: RegExp;
  op: Op;
  value: 'num' | 'raw' | 'list' | 'none' | 'empty';
}

/** Checked in order: bounded comparisons first, plain "is" last. */
const OP_PATTERNS: OpPattern[] = [
  { re: new RegExp(`\\b${NUM}${UNIT} or more\\b`), op: 'gte', value: 'num' },
  { re: new RegExp(`\\bat least ${NUM}${UNIT}`), op: 'gte', value: 'num' },
  { re: new RegExp(`\\b${NUM}${UNIT} or less\\b`), op: 'lte', value: 'num' },
  { re: new RegExp(`\\b${NUM}${UNIT} or fewer\\b`), op: 'lte', value: 'num' },
  { re: new RegExp(`\\bno more than ${NUM}${UNIT}`), op: 'lte', value: 'num' },
  { re: new RegExp(`\\bmore than ${NUM}${UNIT}`), op: 'gt', value: 'num' },
  { re: new RegExp(`\\bless than ${NUM}${UNIT}`), op: 'lt', value: 'num' },
  { re: new RegExp(`\\bfewer than ${NUM}${UNIT}`), op: 'lt', value: 'num' },
  { re: /\b(is|was|are) one of an empty list of values\b.*$/, op: 'in', value: 'empty' },
  { re: /\b(is|was|are) none of an empty list of values\b.*$/, op: 'not_in', value: 'empty' },
  { re: /\bcontains any of these,? ignoring case:? (.+)$/, op: 'contains_any', value: 'list' },
  { re: /\bcontains any of (.+?),? ignoring case$/, op: 'contains_any', value: 'list' },
  { re: /\b(?:is|was|are) none of(?: these| the following)?:? (.+)$/, op: 'not_in', value: 'list' },
  { re: /\b(?:is|was|are) one of(?: these| the following)?:? (.+)$/, op: 'in', value: 'list' },
  { re: /\b(?:is|was|are) missing or null$/, op: 'is_missing', value: 'none' },
  { re: /\b(?:is|was|are) (?:not equal to|something other than|different from) (.+)$/, op: 'neq', value: 'raw' },
  { re: /\b(?:is equal to|equals|is exactly|is|was|are) (.+)$/, op: 'eq', value: 'raw' },
];

/** Plain-word enum values per fact (RL 1.7 "published enum values"). */
const ENUMS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'event.rail': { npsb: 'NPSB', beftn: 'BEFTN', rtgs: 'RTGS', internal: 'INTERNAL' },
  'event.entry_mode': { online: 'ONLINE', pos: 'POS', 'point of sale': 'POS', 'a point of sale': 'POS' },
  'event.verdict': { fraud: 'FRAUD', legit: 'LEGIT' },
  'event.customer.segment': {
    student: 'STUDENT', salaried: 'SALARIED', business: 'BUSINESS', elderly: 'ELDERLY',
    'expat family': 'EXPAT_FAMILY', 'expat-family': 'EXPAT_FAMILY', general: 'GENERAL',
  },
  'event.type': {
    login: 'LOGIN', 'device change': 'DEVICE_CHANGE', 'sim swap': 'SIM_SWAP', 'password reset': 'PASSWORD_RESET',
    'beneficiary add': 'BENEFICIARY_ADD', transfer: 'TRANSFER', 'mfs cash-out': 'MFS_CASHOUT',
    'mfs cashout': 'MFS_CASHOUT', 'card payment': 'CARD_TXN', 'bill payment': 'BILL_PAY',
    'salary credit': 'SALARY_CREDIT', 'incoming remittance': 'REMITTANCE_IN', 'analyst verdict': 'ANALYST_VERDICT',
  },
};

/** Implicit leaves: the phrase itself is the fact and the value. Remaining words must be filler. */
interface Implicit {
  cue: RegExp;
  absorb?: RegExp;
  leaf: (m: RegExpExecArray) => Condition | null;
}

const SEGMENT_WORDS = 'elderly|student|salaried|business|expat[ -]family|general';
const AGE_BANDS: Readonly<Record<string, string>> = {
  '60 or more': '60+', '60 and over': '60+', '60 or older': '60+',
  '18 to 25': '18-25', '18-25': '18-25', '26 to 35': '26-35', '26-35': '26-35',
  '36 to 45': '36-45', '36-45': '36-45', '46 to 59': '46-59', '46-59': '46-59',
};

const IMPLICITS: Implicit[] = [
  {
    cue: /\b(never (been )?paid( (them|this payee|that payee|it))?( before)?|new payee|payee is new|first time (they|the customer) (pay|paid))\b/,
    // "the payee is someone this customer has never paid before"
    absorb: /\b(transfer|payment|payee|going|goes|sent|paid|whom|that|who|to|and|someone|somebody)\b/g,
    leaf: () => ({ fact: 'counterparty.is_new', op: 'eq', value: true }),
  },
  {
    cue: /\b((have|has|had) (already |previously )?paid (this|that|the) payee before|payee (they|the customer|this customer) (have|has) paid before|(already|previously) paid (this|that|the) payee)\b/,
    absorb: /\b(transfer|payment|payee|to)\b/g,
    leaf: () => ({ fact: 'counterparty.is_new', op: 'eq', value: false }),
  },
  {
    cue: /\b(confirmed|known) (as )?(an? )?(fraudster|fraudulent payee)\b|\bconfirmed fraud(ster)?\b/,
    absorb: /\b(payee|transfer|to|bank's|analysts|analysts'|by|have|has)\b/g,
    leaf: () => ({ fact: 'counterparty.confirmed_fraud', op: 'eq', value: true }),
  },
  {
    cue: /\b(sent |made |going |paid )?(by|over|via|through|on|using) (the )?(npsb|beftn|rtgs|internal)( rail)?\b/,
    absorb: /\b(transfer|payment|sent|money)\b/g,
    leaf: (m) => ({ fact: 'event.rail', op: 'eq', value: m[4]!.toUpperCase() }),
  },
  {
    cue: new RegExp(`\\b(${SEGMENT_WORDS})( segment)? customers?\\b|\\bcustomers? in the (${SEGMENT_WORDS}) segment\\b|\\bcustomer is (an? )?(${SEGMENT_WORDS})( customer)?\\b`),
    leaf: (m) => {
      const word = (m[1] ?? m[3] ?? m[5] ?? '').replace('-', ' ');
      const v = ENUMS['event.customer.segment']![word];
      return v ? { fact: 'event.customer.segment', op: 'eq', value: v } : null;
    },
  },
  {
    cue: /\baged (60 or more|60 and over|60 or older|18 to 25|18-25|26 to 35|26-35|36 to 45|36-45|46 to 59|46-59)\b/,
    absorb: /\b(customers?|who|are|is)\b/g,
    leaf: (m) => ({ fact: 'event.customer.age_band', op: 'eq', value: AGE_BANDS[m[1]!] }),
  },
  {
    cue: /\b(made |paid |used |done )?online\b/,
    absorb: /\b(card|payment|it|was)\b/g,
    leaf: () => ({ fact: 'event.entry_mode', op: 'eq', value: 'ONLINE' }),
  },
  {
    cue: /\b(made |paid |used |done )?(at|in) (a )?(point of sale|pos)\b/,
    absorb: /\b(card|payment|it|was)\b/g,
    leaf: () => ({ fact: 'event.entry_mode', op: 'eq', value: 'POS' }),
  },
  {
    cue: /^(it's|it is|this is|the event is) (an? )?(transfer|mfs cash-?out|card payment|bill payment|login|sim swap|password reset|device change|beneficiary add|salary credit|incoming remittance)$/,
    leaf: (m) => {
      const v = ENUMS['event.type']![m[3]!.replace('cashout', 'cash-out')];
      return v ? { fact: 'event.type', op: 'eq', value: v } : null;
    },
  },
];

function onlyFiller(rest: string): boolean {
  return tokens(rest).every((w) => FILLER.has(w));
}

function parseImplicit(text: string): Condition | null {
  const found: Condition[] = [];
  for (const im of IMPLICITS) {
    const m = im.cue.exec(text);
    if (!m) continue;
    let rest = text.replace(im.cue, ' ');
    if (im.absorb) rest = rest.replace(im.absorb, ' ');
    const leaf = im.leaf(m);
    if (leaf && onlyFiller(rest)) found.push(leaf);
  }
  return found.length === 1 ? found[0]! : null;
}

// ---------- Values ----------

function scalarOf(raw: string, fact: string, strings: string[]): unknown {
  const t = trimPunct(raw).replace(/^(the value |exactly )/, '');
  const ph = placeholderIndex(t.replace(/^the string /, ''));
  if (ph !== null) return strings[ph];
  const num = /^(?:the number )?(-?\d+)(?: (?:taka|tk|minutes?|days?))?$/.exec(t);
  if (num) return Number(num[1]);
  if (t === 'true' || t === 'false') return t === 'true';
  if (t === 'null') return null;
  const enumValue = ENUMS[fact]?.[t.replace(/^(an?|the) /, '')];
  return enumValue ?? undefined;
}

function listOf(raw: string, fact: string, strings: string[]): unknown[] | undefined {
  const items = trimPunct(raw.replace(/^these:?\s*/, ''))
    .split(/\s*,\s*(?:or |and )?|\s+(?:or|and)\s+/)
    .filter((s) => s.length > 0);
  const values = items.map((i) => scalarOf(i, fact, strings));
  return values.some((v) => v === undefined) ? undefined : values;
}

// ---------- Own-number filters of features (cut out before operator parsing) ----------

const OWN_FILTERS: { re: RegExp; filter: Filter; context: RegExp }[] = [
  {
    re: /\b((of|for|worth|with amounts? of|whose amounts? (is|was|are|were)) )?(100 (taka )?or less|no more than 100( taka)?)( each)?\b/,
    filter: 'small',
    context: /\bcard\b/,
  },
  {
    re: /\b((of|for|worth|with amounts? of|whose amounts? (is|was|are|were)) )?(10000 (taka )?or more|at least 10000( taka)?)( each)?\b/,
    filter: 'big',
    context: /\bdevice\b/,
  },
];

// ---------- Leaf ----------

/** Every match of a pattern at every start position (overlapping), e.g. each "is" in a phrase. */
function allMatches(re: RegExp, text: string): RegExpExecArray[] {
  const sticky = new RegExp(re.source, 'y');
  const out: RegExpExecArray[] = [];
  for (let k = 0; k < text.length; k++) {
    if (k > 0 && /\w/.test(text[k - 1]!) && /\w/.test(text[k]!)) continue;
    sticky.lastIndex = k;
    const m = sticky.exec(text);
    if (m) out.push(m);
  }
  return out;
}

/** All certain explicit readings (operator phrase + value + fact) of a leaf text. */
function parseExplicit(text: string, strings: string[], hints: FactHints): Condition[] {
  const readings: Condition[] = [];
  for (const pat of OP_PATTERNS) {
    for (const m of allMatches(pat.re, text)) {
      const unit = pat.value === 'num' ? (m[2] ?? '') : '';
      // "3 days ago or less": the "days ago" belongs to the fact ("first paid this payee ... days ago").
      const ago = / ago$/.test(unit) ? unit : '';
      const factPhrase = trimPunct(text.slice(0, m.index) + ago + ' ' + text.slice(m.index + m[0].length));
      const fact = matchFact(factPhrase, {
        ...hints,
        minutes: hints.minutes || /minute|mins?\b/.test(unit),
        money: /\b(taka|tk)\b/.test(unit),
      });
      if (!fact) continue;
      const value = valueFor(pat, m, fact, strings);
      if (value === undefined) continue;
      // A bare true/false only fits a yes/no fact ("the number 1" stays allowed: it is spelled out).
      if (typeof value === 'boolean' && !BOOLEAN_FACTS.has(fact)) continue;
      readings.push({ fact, op: pat.op, value });
    }
  }
  return readings;
}

function valueFor(pat: OpPattern, m: RegExpExecArray, fact: string, strings: string[]): unknown {
  switch (pat.value) {
    case 'num': return Number(m[1]);
    case 'empty': return [];
    case 'none': return null;
    case 'list': return listOf(m[1]!, fact, strings);
    default: return scalarOf(m[1]!, fact, strings);
  }
}

/** Every certain reading of one leaf text: explicit, explicit with a feature's own filter cut out, implicit. */
function readingsOf(text: string, strings: string[]): Condition[] {
  const readings: Condition[] = [...parseExplicit(text, strings, {})];
  for (const own of OWN_FILTERS) {
    if (!own.re.test(text) || !own.context.test(text)) continue;
    const cut = trimPunct(text.replace(own.re, ' ').replace(/\s+/g, ' '));
    readings.push(...parseExplicit(cut, strings, { filter: own.filter }));
  }
  const implicit = parseImplicit(text);
  if (implicit) readings.push(implicit);
  return readings;
}

/** One leaf text -> condition, or null when not exactly one reading is certain. */
export function parseLeaf(raw: string, strings: string[]): Condition | null {
  const text = trimPunct(raw);
  // A leading "that"/"whether" may be a list marker or part of the fact ("whether the payee is new"):
  // read both ways; disagreeing readings make the leaf unsure.
  const stripped = text.replace(/^(that|whether) /, '');
  const readings = readingsOf(stripped, strings);
  if (stripped !== text) readings.push(...readingsOf(text, strings));

  const distinct = new Map(readings.map((r) => [JSON.stringify(r), r]));
  return distinct.size === 1 ? [...distinct.values()][0]! : null;
}
