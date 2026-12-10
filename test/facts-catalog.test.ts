/** Owner: Member 3 (Facts). Tests for src/facts/catalog.ts, the keyword catalog for the rule compiler. */
import { describe, expect, it } from 'vitest';
import type { BankEvent, BankState, EventType, FactValue, SessionConfig } from '../src/contract/types.js';
import { BUILTIN_FACTS, FEATURES } from '../src/contract/keywords.js';
import { parseTs } from '../src/contract/time.js';
import { createBankState } from '../src/engine/bankState.js';
import { computeBuiltin } from '../src/facts/builtins.js';
import { catalogAsPromptText, describeKeyword, KEYWORD_CATALOG, type FactType } from '../src/facts/catalog.js';
import { readEventPath } from '../src/facts/eventPath.js';
import { computeFeature, FEATURE_SPECS } from '../src/facts/features.js';

const ofKind = (kind: string) => KEYWORD_CATALOG.filter((info) => info.kind === kind).map((info) => info.keyword);

/** null counts as missing (RL 1.5). */
function hasType(value: FactValue, type: FactType): boolean {
  if (value === undefined || value === null) return true;
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value);
  return typeof value === type;
}

// ---------- coverage ----------

describe('catalog coverage', () => {
  it('has no duplicate keyword', () => {
    const keywords = KEYWORD_CATALOG.map((info) => info.keyword);
    expect(new Set(keywords).size).toBe(keywords.length);
  });

  it('built-in entries are exactly BUILTIN_FACTS', () => {
    expect(ofKind('builtin').sort()).toEqual([...BUILTIN_FACTS].sort());
  });

  it('feature entries are exactly FEATURES', () => {
    expect(ofKind('feature').sort()).toEqual([...FEATURES].sort());
  });

  it('event entries are event.* paths and nothing else is', () => {
    for (const info of KEYWORD_CATALOG) {
      expect({ keyword: info.keyword, isEvent: info.keyword.startsWith('event.') })
        .toEqual({ keyword: info.keyword, isEvent: info.kind === 'event' });
    }
    expect(ofKind('event')).toContain('event.ref_seq');
    expect(ofKind('event')).toContain('event.verdict');
  });

  it('every entry has a one-line meaning and an appliesTo note', () => {
    for (const info of KEYWORD_CATALOG) {
      expect(info.meaning, info.keyword).toMatch(/^\S.*\S$/);
      expect(info.meaning, info.keyword).not.toMatch(/\n|\s{2}|\{N\}| N is /);
      expect(info.appliesTo.length, info.keyword).toBeGreaterThan(0);
    }
  });
});

// ---------- consistency with FEATURE_SPECS ----------

describe('catalog agrees with FEATURE_SPECS', () => {
  const featureEntries = KEYWORD_CATALOG.filter((info) => info.kind === 'feature');

  it.each(featureEntries.map((info) => [info.keyword, info] as const))('%s', (keyword, info) => {
    const spec = FEATURE_SPECS.get(keyword);
    expect(spec).toBeDefined();
    if (!spec) return;
    const { meaning } = info;

    // Window: "in the W minutes before this event", only where the spec has one.
    const window = /in the (\d+) minutes before this event/.exec(meaning)?.[1];
    expect(window === undefined ? undefined : Number(window)).toBe(spec.window);
    if (spec.window !== undefined) {
      expect(meaning).toContain(`${spec.window} minutes`);
      expect(meaning).toContain(spec.includeCurrent ? 'The current event also counts' : 'The current event does not count');
    }
    if (!spec.includeCurrent) expect(meaning).not.toContain('also counts');

    // Event types: the first all-caps list in brackets, e.g. "(TRANSFER, MFS_CASHOUT)".
    const listed = /\(([A-Z_]+(?:, [A-Z_]+)*)\)/.exec(meaning)?.[1]?.split(', ') ?? [];
    expect(listed.sort()).toEqual([...spec.types].sort());

    // Key, e.g. "(account_id)".
    expect(meaning).toContain(`(${spec.key})`);

    // Filter: "whose event.<field> ..." only where the spec has one.
    expect(/whose event\./.test(meaning)).toBe(spec.filter !== undefined);

    // Aggregate and type.
    const { aggregate } = spec;
    const opening: Record<typeof aggregate.kind, string> = {
      count: 'Number of earlier ',
      distinct: aggregate.kind === 'distinct' ? `Number of different values of event.${aggregate.field} ` : '',
      sum: 'Sum of event.amount over ',
      max: 'Largest event.amount among ',
      latest: aggregate.kind === 'latest' ? `The event.${aggregate.field} of the latest earlier event ` : '',
      minsSince: 'Whole minutes, rounded down, from the latest earlier event ',
    };
    expect(meaning.startsWith(opening[aggregate.kind])).toBe(true);
    expect(info.type).toBe(aggregate.kind === 'latest' ? 'string' : 'integer');
  });
});

// ---------- types match real values ----------

const CONFIG: SessionConfig = {
  night_start: '2026-12-10T22:00:00+06:00',
  night_end: '2026-12-11T04:00:00+06:00',
  hold_capacity_per_hour: 5,
  gap_timeout_ms: 1500,
  accounts: [{ account_id: 'A-1', customer_id: 'C-1', balance: 80000 }],
  rules: { version: 'T', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] },
};

const CUSTOMER = {
  id: 'C-1', segment: 'SALARIED', age_band: '26-35', account_age_days: 1460,
  last_active_days: 1, avg_monthly_out: 30000, home_geo: 'Rajshahi',
};

let nextSeq = 2;

function ev(type: EventType, clock: string, fields: Record<string, unknown> = {}): BankEvent {
  const ts = `2026-12-10T${clock}:00+06:00`;
  return { session_id: 'S-T', seq: nextSeq++, type, ts, received_at: ts, customer: CUSTOMER, ...fields };
}

const payee = (first_seen: string | null) => ({ account_id: 'X-9', bank: 'Eastern Bank', name: 'Rakib', first_seen });
const transfer = (clock: string, fields: Record<string, unknown> = {}) => ev('TRANSFER', clock, {
  account_id: 'A-1', amount: 12000, rail: 'NPSB', device_id: 'D-1', geo: 'Dhaka', counterparty: payee(null), ...fields,
});
const card = (clock: string, amount: number) => ev('CARD_TXN', clock, {
  account_id: 'A-1', amount, card_id: 'K-1', entry_mode: 'ONLINE',
  merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' },
});
const cashout = (clock: string) => ev('MFS_CASHOUT', clock, {
  account_id: 'A-1', amount: 2000, agent_id: 'AG-1', geo: 'Dhaka', memo: 'Cash',
});
const bill = (clock: string) => ev('BILL_PAY', clock, { account_id: 'A-1', amount: 800, biller_category: 'ELECTRICITY' });

const HISTORY: BankEvent[] = [
  ev('SALARY_CREDIT', '22:05', { account_id: 'A-1', amount: 50000, source: 'Acme Ltd' }),
  ev('REMITTANCE_IN', '22:10', { account_id: 'A-1', amount: 20000, source_country: 'AE' }),
  ev('LOGIN', '22:50', { device_id: 'D-1', geo: 'Dhaka', success: false }),
  ev('LOGIN', '22:55', { device_id: 'D-1', geo: 'Dhaka', success: true }),
  ev('SIM_SWAP', '23:00'),
  ev('DEVICE_CHANGE', '23:02', { old_device_id: 'D-0', new_device_id: 'D-1' }),
  ev('PASSWORD_RESET', '23:05', { device_id: 'D-1', method: 'SMS_OTP' }),
  ev('BENEFICIARY_ADD', '23:07', { beneficiary: { account_id: 'X-9', bank: 'Eastern Bank', name: 'Rakib' } }),
  transfer('23:10', { memo: 'rent' }),
  cashout('23:15'),
  card('23:18', 50),
  card('23:20', 500),
  bill('23:22'),
  transfer('23:25', { memo: 'gift', counterparty: payee('2026-11-01') }),
  { session_id: 'S-T', seq: nextSeq++, type: 'ANALYST_VERDICT', ts: '2026-12-10T23:26:00+06:00',
    received_at: '2026-12-10T23:26:00+06:00', ref_seq: 3, verdict: 'LEGIT' },
];

const CURRENT: BankEvent[] = [
  transfer('23:30', { counterparty: payee('2026-11-01') }),
  card('23:30', 900),
  cashout('23:30'),
  bill('23:30'),
];

function bankWith(history: BankEvent[]): BankState {
  const bank = createBankState(CONFIG);
  for (const event of history) bank.history.push({ seq: event.seq, tsMs: parseTs(event.ts) ?? 0, event });
  return bank;
}

describe('catalog types match real values', () => {
  const bank = bankWith(HISTORY);

  it.each(FEATURES.map((keyword) => [keyword] as const))('%s', (keyword) => {
    const type = describeKeyword(keyword)?.type;
    expect(type).toBeDefined();
    const values = CURRENT.map((current) => computeFeature(keyword, current, bank));
    for (const value of values) expect({ keyword, value, ok: hasType(value, type!) }).toMatchObject({ ok: true });
    // The history is built so that every feature has a value on at least one of the current events.
    expect(values.some((value) => value !== undefined && value !== null)).toBe(true);
  });

  it.each(BUILTIN_FACTS.map((keyword) => [keyword] as const))('%s', (keyword) => {
    const type = describeKeyword(keyword)?.type;
    expect(type).toBeDefined();
    const value = computeBuiltin(keyword, CURRENT[0]!, bank);
    expect(value).not.toBeUndefined();
    expect({ keyword, value, ok: hasType(value, type!) }).toMatchObject({ ok: true });
  });

  it('every event field has its catalog type on every sample event that carries it', () => {
    const events = [...HISTORY, ...CURRENT];
    for (const info of KEYWORD_CATALOG.filter((entry) => entry.kind === 'event')) {
      const values = events.map((e) => readEventPath(e, info.keyword.slice('event.'.length)));
      for (const value of values) {
        expect({ keyword: info.keyword, value, ok: hasType(value, info.type) }).toMatchObject({ ok: true });
      }
      expect(values.some((value) => value !== undefined), info.keyword).toBe(true);
    }
  });
});

// ---------- lookups and prompt text ----------

describe('describeKeyword', () => {
  it('finds a built-in fact, a feature and an event field', () => {
    expect(describeKeyword('counterparty.is_new')).toMatchObject({ kind: 'builtin', type: 'boolean', appliesTo: 'TRANSFER only' });
    expect(describeKeyword('f.failed_logins_45m')).toMatchObject({
      kind: 'feature',
      type: 'integer',
      meaning: 'Number of earlier logins (LOGIN) of the same customer (customer.id) whose event.success equals false, '
        + 'whose time is in the 45 minutes before this event (both ends of the window included). '
        + 'The current event does not count. 0 if none.',
    });
    expect(describeKeyword('f.last_reset_method')).toMatchObject({ kind: 'feature', type: 'string' });
    expect(describeKeyword('event.amount')).toMatchObject({ kind: 'event', type: 'integer' });
    expect(describeKeyword('event.success')).toMatchObject({ kind: 'event', type: 'boolean' });
  });

  it('returns undefined for a keyword the table does not define', () => {
    expect(describeKeyword('f.unknown')).toBeUndefined();
    expect(describeKeyword('f.out_count_45m')).toBeUndefined();
    expect(describeKeyword('f.out_count_{N}m')).toBeUndefined();
  });
});

describe('catalogAsPromptText', () => {
  const lines = catalogAsPromptText().split('\n');

  it('has one "keyword (type): meaning" line per catalog entry', () => {
    expect(lines).toHaveLength(KEYWORD_CATALOG.length);
    expect(lines[0]).toBe(`account.balance (integer): ${describeKeyword('account.balance')!.meaning}`);
  });

  it('starts exactly one line with each keyword', () => {
    for (const info of KEYWORD_CATALOG) {
      const starting = lines.filter((line) => line.startsWith(`${info.keyword} (`));
      expect({ keyword: info.keyword, count: starting.length }).toEqual({ keyword: info.keyword, count: 1 });
    }
  });
});
