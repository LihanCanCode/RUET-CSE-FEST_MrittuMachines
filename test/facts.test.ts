/** Owner: Member 3 (Facts). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BankEvent, BankState, EventType, SessionConfig } from '../src/contract/types.js';
import { FEATURES } from '../src/contract/keywords.js';
import { parseTs } from '../src/contract/time.js';
import { createBankState } from '../src/engine/bankState.js';
import { computeBuiltin } from '../src/facts/builtins.js';
import { computeFeature, FEATURE_SPECS } from '../src/facts/features.js';
import { createFactLookup, readEventPath } from '../src/facts/lookup.js';

// ---------- helpers: a tiny night built by hand ----------

const CONFIG: SessionConfig = {
  night_start: '2026-12-10T22:00:00+06:00',
  night_end: '2026-12-11T04:00:00+06:00',
  hold_capacity_per_hour: 5,
  gap_timeout_ms: 1500,
  accounts: [
    { account_id: 'A-1', customer_id: 'C-1', balance: 80000 },
    { account_id: 'A-2', customer_id: 'C-2', balance: 5000 },
    { account_id: 'A-3', customer_id: 'C-3', balance: 5000 },
  ],
  rules: { version: 'T', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] },
};

const customer = (id = 'C-1') => ({
  id, segment: 'SALARIED', age_band: '26-35', account_age_days: 1460,
  last_active_days: 1, avg_monthly_out: 30000, home_geo: 'Rajshahi',
});

let nextSeq = 2;

/** clock: "23:20" or "23:20:59" on 10 Dec, or a full "2026-12-11T00:30:00" timestamp. */
function ts(clock: string): string {
  const full = clock.includes('T') ? clock : `2026-12-10T${clock.length === 5 ? `${clock}:00` : clock}`;
  return `${full}+06:00`;
}

function ev(type: EventType, clock: string, fields: Record<string, unknown> = {}): BankEvent {
  return {
    session_id: 'S-T', seq: nextSeq++, type, ts: ts(clock), received_at: ts(clock),
    customer: customer(), ...fields,
  };
}

const transfer = (clock: string, fields: Record<string, unknown> = {}) =>
  ev('TRANSFER', clock, {
    account_id: 'A-1', amount: 1000, rail: 'NPSB', device_id: 'D-1', geo: 'Dhaka',
    counterparty: { account_id: 'X-9', bank: 'Eastern Bank', name: 'Rakib', first_seen: null },
    ...fields,
  });
const login = (clock: string, success: boolean, fields: Record<string, unknown> = {}) =>
  ev('LOGIN', clock, { device_id: 'D-1', geo: 'Dhaka', success, ...fields });
const card = (clock: string, fields: Record<string, unknown> = {}) =>
  ev('CARD_TXN', clock, {
    account_id: 'A-1', amount: 500, card_id: 'K-1', entry_mode: 'ONLINE',
    merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' }, ...fields,
  });
const cashout = (clock: string, fields: Record<string, unknown> = {}) =>
  ev('MFS_CASHOUT', clock, { account_id: 'A-1', amount: 2000, agent_id: 'AG-1', geo: 'Dhaka', ...fields });
const bill = (clock: string, fields: Record<string, unknown> = {}) =>
  ev('BILL_PAY', clock, { account_id: 'A-1', amount: 800, biller_category: 'ELECTRICITY', ...fields });

function bankWith(history: BankEvent[]): BankState {
  const bank = createBankState(CONFIG);
  for (const event of history) bank.history.push({ seq: event.seq, tsMs: parseTs(event.ts) ?? 0, event });
  return bank;
}

const feature = (keyword: string, current: BankEvent, history: BankEvent[] = []) =>
  computeFeature(keyword, current, bankWith(history));
const builtin = (keyword: string, current: BankEvent, bank: BankState = bankWith([])) =>
  computeBuiltin(keyword, current, bank);

// ---------- Night 0 (official expected facts) ----------

describe('Night 0 (P-03)', () => {
  it('seq 6 TRANSFER gets exactly the expected facts', () => {
    const night = JSON.parse(readFileSync(new URL('./fixtures/night0.json', import.meta.url), 'utf8')) as {
      deliveries: { event: BankEvent; status: number; body: { facts?: Record<string, unknown> } }[];
    };
    const ordered = [...night.deliveries].sort((a, b) => a.event.seq - b.event.seq);
    const target = ordered.find((d) => d.event.seq === 6);
    const earlier = ordered.filter((d) => d.event.seq < 6 && d.status === 200).map((d) => d.event);
    const bank = bankWith(earlier);
    const lookup = createFactLookup(target!.event, bank);
    expect(target!.body.facts).toBeDefined();
    for (const [keyword, expected] of Object.entries(target!.body.facts!)) {
      expect({ keyword, value: lookup(keyword) ?? null }).toEqual({ keyword, value: expected });
    }
  });
});

// ---------- features ----------

describe('features: table coverage', () => {
  it('has exactly one spec per FEATURES keyword', () => {
    expect([...FEATURE_SPECS.keys()].sort()).toEqual([...FEATURES].sort());
  });

  it('a feature the table does not define is missing', () => {
    expect(feature('f.out_count_45m', transfer('23:20'))).toBeUndefined();
    expect(feature('f.risk_score', transfer('23:20'))).toBeUndefined();
  });
});

describe('features: windows and "earlier"', () => {
  it('f.failed_logins_45m counts failed logins in [t-45m, t], not the current event', () => {
    const history = [
      login('22:34:59', false), // 45m01s before: outside
      login('22:35:00', false), // exactly 45m before: inside
      login('23:00', true), // success: not a failure
      login('23:05', false, { customer: customer('C-2') }), // other customer
      login('23:19', false),
    ];
    expect(feature('f.failed_logins_45m', transfer('23:20'), history)).toBe(2);
    expect(feature('f.failed_logins_20m', transfer('23:20'), history)).toBe(1);
    expect(feature('f.failed_25m', transfer('23:20'), history)).toBe(1);
    expect(feature('f.failed_logins_60m', transfer('23:20'), [])).toBe(0);
  });

  it('f.mins_since_sim_swap is whole minutes rounded down from the latest swap; missing if none', () => {
    expect(feature('f.mins_since_sim_swap', transfer('23:20'), [ev('SIM_SWAP', '23:04:01')])).toBe(15);
    expect(feature('f.mins_since_sim_swap', transfer('23:20'), [ev('SIM_SWAP', '22:00'), ev('SIM_SWAP', '23:10')])).toBe(10);
    expect(feature('f.mins_since_sim_swap', transfer('23:20'), [ev('SIM_SWAP', '23:10', { customer: customer('C-2') })])).toBeUndefined();
    expect(feature('f.mins_since_sim_swap', transfer('23:20'))).toBeUndefined();
  });

  it('mins_since features have no window: an event hours ago still counts', () => {
    expect(feature('f.mins_since_out', transfer('2026-12-11T01:00:00'), [bill('22:00')])).toBe(180);
  });

  it('f.out_count_10m counts the four outgoing types of the same account only', () => {
    const history = [
      transfer('23:09:59'), // outside the window
      transfer('23:11'), cashout('23:12'), card('23:13'), bill('23:14'),
      ev('SALARY_CREDIT', '23:15', { account_id: 'A-1', amount: 9000, source: 'ACME' }),
      transfer('23:16', { account_id: 'A-2', customer: customer('C-2') }),
    ];
    expect(feature('f.out_count_10m', transfer('23:20'), history)).toBe(4);
    expect(feature('f.out_cnt_60m', transfer('23:20'), history)).toBe(5);
    expect(feature('f.mins_since_out', transfer('23:20'), history)).toBe(6);
  });

  it('counts and sums are 0 when nothing counts; max is missing', () => {
    expect(feature('f.out_sum_60m', transfer('23:20'))).toBe(0);
    expect(feature('f.cp_senders_30m', card('23:20'))).toBeUndefined(); // no payee on a card payment
    expect(feature('f.tr_max_60m', transfer('23:20'))).toBeUndefined();
    expect(feature('f.cash_max_45m', transfer('23:20'))).toBeUndefined();
  });
});

describe('features: the key', () => {
  it('is missing when the current event has no value at the key', () => {
    expect(feature('f.card_30m', transfer('23:20'), [card('23:10')])).toBeUndefined();
    expect(feature('f.dev_big_60m', card('23:20'), [transfer('23:10', { amount: 20000 })])).toBeUndefined();
    expect(feature('f.payers_60m', cashout('23:20'))).toBeUndefined();
  });

  it('a past event with no value at the key never counts', () => {
    // MFS cash-outs carry no device_id, so only the transfer counts for the device.
    const history = [transfer('23:10', { amount: 20000 }), cashout('23:11', { amount: 20000 })];
    expect(feature('f.dev_big_60m', transfer('23:20'), history)).toBe(1);
  });

  it('keys compare by value and type', () => {
    const history = [login('23:00', true, { device_id: '7' }), login('23:01', true, { device_id: 7 })];
    expect(feature('f.devices_60m', transfer('23:20'), history)).toBe(2);
    expect(feature('f.dev_people_60m', transfer('23:20', { device_id: 7 }), history)).toBe(1);
  });
});

describe('features: "the current event also counts"', () => {
  it('f.out_sum_30m_inc includes the current amount, f.out_sum_30m does not', () => {
    const history = [transfer('23:00', { amount: 3000 }), card('23:05', { amount: 200 })];
    const current = transfer('23:20', { amount: 15000 });
    expect(feature('f.out_sum_30m', current, history)).toBe(3200);
    expect(feature('f.out_sum_30m_inc', current, history)).toBe(18200);
    expect(feature('f.out_sum_15m', current, history)).toBe(200);
  });

  it('payee sender counts: distinct senders, current sender only where the table says so', () => {
    const toX9 = (clock: string, account: string, cust: string) =>
      transfer(clock, { account_id: account, customer: customer(cust) });
    const history = [toX9('23:10', 'A-1', 'C-1'), toX9('23:11', 'A-1', 'C-1'), toX9('23:12', 'A-2', 'C-2')];
    const current = toX9('23:20', 'A-3', 'C-3');
    expect(feature('f.payers_60m', current, history)).toBe(2);
    expect(feature('f.senders_15m', current, history)).toBe(3);
    expect(feature('f.senders_to_cp_60m', current, history)).toBe(3);
    expect(feature('f.cp_senders_30m', current, history)).toBe(3);
    expect(feature('f.senders_15m', toX9('23:20', 'A-1', 'C-1'), history)).toBe(2);
  });

  it('f.agents_90m adds the current agent only on an MFS cash-out', () => {
    const history = [cashout('23:00', { agent_id: 'AG-1' }), cashout('23:05', { agent_id: 'AG-1' })];
    expect(feature('f.agents_90m', cashout('23:20', { agent_id: 'AG-2' }), history)).toBe(2);
    expect(feature('f.agents_90m', transfer('23:20'), history)).toBe(1);
    expect(feature('f.agents_90m', transfer('23:20'))).toBe(0);
  });

  it('f.card_max_120m includes the current card payment, f.card_max_30m does not', () => {
    const history = [card('23:00', { amount: 700 })];
    expect(feature('f.card_max_120m', card('23:20', { amount: 900 }), history)).toBe(900);
    expect(feature('f.card_max_30m', card('23:20', { amount: 900 }), history)).toBe(700);
    expect(feature('f.card_max_30m', card('23:20'))).toBeUndefined();
    expect(feature('f.card_max_120m', card('23:20', { amount: 40 }))).toBe(40);
  });
});

describe('features: filters', () => {
  it('f.dev_big_60m counts amounts of 10000 or more', () => {
    const history = [transfer('23:00', { amount: 10000 }), transfer('23:01', { amount: 9999 })];
    expect(feature('f.dev_big_60m', transfer('23:20'), history)).toBe(1);
  });

  it('f.small_card_10m counts card payments of 100 or less', () => {
    const history = [card('23:15', { amount: 100 }), card('23:16', { amount: 101 }), card('23:17', { amount: 1 })];
    expect(feature('f.small_card_10m', card('23:20'), history)).toBe(2);
    expect(feature('f.card_cnt_5m', card('23:20'), history)).toBe(3);
  });

  it('f.out_new_sum_90m sums transfers to payees never paid before', () => {
    const known = { account_id: 'X-1', bank: 'B', name: 'N', first_seen: '2026-01-01' };
    const history = [transfer('23:00', { amount: 4000 }), transfer('23:01', { amount: 500, counterparty: known })];
    expect(feature('f.out_new_sum_90m', transfer('23:20'), history)).toBe(4000);
  });

  it('f.cust_amt_60m sums transfers and skips logins, which have no amount', () => {
    const history = [login('23:00', true), transfer('23:05', { amount: 2500 })];
    expect(feature('f.cust_amt_60m', card('23:20'), history)).toBe(2500);
  });

  it('login success filters for minutes since', () => {
    const history = [login('23:00', false), login('23:10', true), login('23:15', false)];
    expect(feature('f.mins_since_fail', transfer('23:20'), history)).toBe(5);
    expect(feature('f.mins_since_login', transfer('23:20'), history)).toBe(10);
    expect(feature('f.dev_fail_30m', transfer('23:20'), history)).toBe(2);
  });
});

describe('features: latest value', () => {
  it('f.last_memo is the latest transfer memo; missing when that transfer has none', () => {
    expect(feature('f.last_memo', transfer('23:20'), [transfer('23:00', { memo: 'rent' })])).toBe('rent');
    expect(feature('f.last_memo', transfer('23:20'), [transfer('23:00', { memo: 'rent' }), transfer('23:05', { memo: null })])).toBeUndefined();
    expect(feature('f.last_memo', transfer('23:20'), [transfer('23:00', { memo: '' })])).toBe('');
    expect(feature('f.last_memo', transfer('23:20'))).toBeUndefined();
  });

  it('f.last_out_memo also sees MFS cash-outs; f.last_memo does not', () => {
    const history = [transfer('23:00', { memo: 'rent' }), cashout('23:05', { memo: 'bKash' })];
    expect(feature('f.last_out_memo', bill('23:20'), history)).toBe('bKash');
    expect(feature('f.last_memo', bill('23:20'), history)).toBe('rent');
  });

  it('f.new_device and f.last_reset_method read the latest event of the customer', () => {
    const history = [
      ev('DEVICE_CHANGE', '23:00', { old_device_id: 'D-1', new_device_id: 'D-2' }),
      ev('DEVICE_CHANGE', '23:05', { old_device_id: 'D-2', new_device_id: 'D-3' }),
      ev('PASSWORD_RESET', '23:06', { device_id: 'D-3', method: 'CALL_CENTER' }),
    ];
    expect(feature('f.new_device', transfer('23:20'), history)).toBe('D-3');
    expect(feature('f.mins_since_device_change', transfer('23:20'), history)).toBe(15);
    expect(feature('f.last_reset_method', transfer('23:20'), history)).toBe('CALL_CENTER');
    expect(feature('f.mins_since_reset', transfer('23:20'), history)).toBe(14);
  });
});

// ---------- built-in facts ----------

describe('built-in facts', () => {
  it('counterparty.is_new is true when first_seen is null (TRANSFER only)', () => {
    expect(builtin('counterparty.is_new', transfer('23:20'))).toBe(true);
    const known = { account_id: 'X-1', bank: 'B', name: 'N', first_seen: '2026-01-01' };
    expect(builtin('counterparty.is_new', transfer('23:20', { counterparty: known }))).toBe(false);
    expect(builtin('counterparty.is_new', cashout('23:20'))).toBeUndefined();
  });

  it('txn.amount_pct_of_monthly_avg uses max(1, avg_monthly_out) and floors', () => {
    expect(builtin('txn.amount_pct_of_monthly_avg', transfer('23:20', { amount: 15000 }))).toBe(50);
    expect(builtin('txn.amount_pct_of_monthly_avg', transfer('23:20', { amount: 10001 }))).toBe(33);
    const broke = { ...customer(), avg_monthly_out: 0 };
    expect(builtin('txn.amount_pct_of_monthly_avg', transfer('23:20', { amount: 7, customer: broke }))).toBe(700);
    expect(builtin('txn.amount_pct_of_monthly_avg', login('23:20', true))).toBeUndefined();
  });

  it('counterparty.first_seen_days counts Dhaka calendar days', () => {
    const seen = (date: string | null) => ({ account_id: 'X-1', bank: 'B', name: 'N', first_seen: date });
    // 00:30 in Dhaka is still the previous day in UTC: the Dhaka calendar says 1 day.
    expect(builtin('counterparty.first_seen_days', transfer('2026-12-11T00:30:00', { counterparty: seen('2026-12-10') }))).toBe(1);
    expect(builtin('counterparty.first_seen_days', transfer('23:59:59', { counterparty: seen('2026-12-10') }))).toBe(0);
    expect(builtin('counterparty.first_seen_days', transfer('23:20', { counterparty: seen('2025-12-10') }))).toBe(365);
    expect(builtin('counterparty.first_seen_days', transfer('23:20', { counterparty: seen(null) }))).toBeUndefined();
  });

  it('txn.hour is the Dhaka clock hour, money-out only', () => {
    expect(builtin('txn.hour', transfer('23:20'))).toBe(23);
    expect(builtin('txn.hour', card('2026-12-11T00:30:00'))).toBe(0);
    expect(builtin('txn.hour', login('23:20', true))).toBeUndefined();
  });

  it('txn.geo_is_home compares geo with home_geo exactly; missing without a geo', () => {
    expect(builtin('txn.geo_is_home', transfer('23:20', { geo: 'Rajshahi' }))).toBe(true);
    expect(builtin('txn.geo_is_home', transfer('23:20', { geo: 'rajshahi' }))).toBe(false);
    expect(builtin('txn.geo_is_home', cashout('23:20', { geo: 'Dhaka' }))).toBe(false);
    expect(builtin('txn.geo_is_home', card('23:20'))).toBeUndefined();
    expect(builtin('txn.geo_is_home', login('23:20', true, { geo: 'Rajshahi' }))).toBeUndefined();
  });

  it('account.balance is the available balance before the event, money-out only', () => {
    const bank = bankWith([]);
    bank.balances.set('A-1', 61234);
    expect(builtin('account.balance', transfer('23:20'), bank)).toBe(61234);
    expect(builtin('account.balance', ev('SALARY_CREDIT', '23:20', { account_id: 'A-1', amount: 5, source: 'X' }), bank)).toBeUndefined();
  });

  it('counterparty.confirmed_fraud reads the fraud payees (TRANSFER only)', () => {
    const bank = bankWith([]);
    expect(builtin('counterparty.confirmed_fraud', transfer('23:20'), bank)).toBe(false);
    bank.fraudPayees.add('X-9');
    expect(builtin('counterparty.confirmed_fraud', transfer('23:20'), bank)).toBe(true);
    expect(builtin('counterparty.confirmed_fraud', card('23:20'), bank)).toBeUndefined();
  });

  it('counterparty.mins_since_beneficiary_add uses this customer\'s latest add of this payee', () => {
    const add = (clock: string, payee: string, cust = 'C-1') =>
      ev('BENEFICIARY_ADD', clock, { customer: customer(cust), beneficiary: { account_id: payee, bank: 'B', name: 'N' } });
    const bank = bankWith([add('22:00', 'X-9'), add('23:02:30', 'X-9'), add('23:10', 'X-9', 'C-2'), add('23:15', 'X-1')]);
    expect(builtin('counterparty.mins_since_beneficiary_add', transfer('23:20'), bank)).toBe(17);
    expect(builtin('counterparty.mins_since_beneficiary_add', transfer('23:20'), bankWith([]))).toBeUndefined();
  });

  it('a name outside the keyword table is missing', () => {
    expect(builtin('customer.risk_score', transfer('23:20'))).toBeUndefined();
  });
});

describe('event fields', () => {
  it('absent, null, objects and arrays are missing; "" is present', () => {
    const event = transfer('23:20', { memo: null, tags: ['a'] });
    expect(readEventPath(event, 'memo')).toBeUndefined();
    expect(readEventPath(event, 'counterparty')).toBeUndefined();
    expect(readEventPath(event, 'tags')).toBeUndefined();
    expect(readEventPath(event, 'counterparty.first_seen')).toBeUndefined();
    expect(readEventPath(transfer('23:20', { memo: '' }), 'memo')).toBe('');
    expect(createFactLookup(event, bankWith([]))('event.customer.segment')).toBe('SALARIED');
  });
});

// ---------- edge cases ----------

describe('edge cases: the lookup always sees the night just before this event', () => {
  it('a fact first read after the engine changed the state still gets its "before" value', () => {
    const bank = bankWith([transfer('23:15', { amount: 2000 })]);
    const event = transfer('23:20', { amount: 30000 });
    const lookup = createFactLookup(event, bank);
    // The engine applies the money effect, records the event, and a verdict marks the payee.
    bank.balances.set('A-1', 50000);
    bank.history.push({ seq: event.seq, tsMs: parseTs(event.ts) ?? 0, event });
    bank.fraudPayees.add('X-9');
    expect(lookup('account.balance')).toBe(80000);
    expect(lookup('f.out_count_10m')).toBe(1); // the earlier transfer only, not this one
    expect(lookup('f.out_sum_30m_inc')).toBe(32000); // this event counted once, not twice
    expect(lookup('f.mins_since_out')).toBe(5); // the earlier transfer, not this event (0)
    expect(lookup('counterparty.confirmed_fraud')).toBe(false);
  });

  it('reads before and after a change agree, and the live state is untouched', () => {
    const bank = bankWith([card('23:10')]);
    const event = card('23:20');
    const lookup = createFactLookup(event, bank);
    expect(lookup('f.card_30m')).toBe(1);
    bank.history.push({ seq: event.seq, tsMs: parseTs(event.ts) ?? 0, event });
    expect(lookup('f.card_30m')).toBe(1);
    expect(lookup('f.card_count_10m')).toBe(1);
    expect(bank.history).toHaveLength(2);
  });

  it('with no change in between, lazy reads equal direct computation', () => {
    const history = [login('23:00', false), transfer('23:05'), cashout('23:10'), card('23:12')];
    const bank = bankWith(history);
    const event = transfer('23:20');
    const lookup = createFactLookup(event, bank);
    for (const keyword of FEATURE_SPECS.keys()) {
      expect({ keyword, value: lookup(keyword) }).toEqual({ keyword, value: computeFeature(keyword, event, bank) });
    }
  });
});

describe('edge cases: keys', () => {
  it('an empty-string key is a real value and matches only ""', () => {
    const history = [login('23:00', false, { device_id: '' }), login('23:05', false, { device_id: 'D-1' })];
    expect(feature('f.dev_fail_30m', login('23:20', true, { device_id: '' }), history)).toBe(1);
  });

  it('keys match strictly by type: number 7 and string "7" are different cards', () => {
    const history = [card('23:10', { card_id: 7 }), card('23:12', { card_id: '7' })];
    expect(feature('f.card_30m', card('23:20', { card_id: '7' }), history)).toBe(1);
  });

  it('a past event with no value at the key never counts', () => {
    const history = [login('23:00', false, { device_id: null }), ev('LOGIN', '23:05', { geo: 'Dhaka', success: false })];
    expect(feature('f.dev_fail_30m', login('23:20', true), history)).toBe(0);
  });

  it('the current event with no value at the key makes the feature missing, not 0', () => {
    expect(feature('f.dev_fail_30m', transfer('23:20', { device_id: null }), [login('23:00', false)])).toBeUndefined();
    expect(feature('f.card_30m', transfer('23:20'))).toBeUndefined(); // a transfer has no card_id
  });

  it('a keyword that looks like an object property is just missing', () => {
    const lookup = createFactLookup(transfer('23:20'), bankWith([]));
    for (const keyword of ['f.constructor', 'f.__proto__', 'f.toString', 'toString', 'hasOwnProperty', 'f.', '']) {
      expect({ keyword, value: lookup(keyword) }).toEqual({ keyword, value: undefined });
    }
  });
});

describe('edge cases: windows and time', () => {
  it('a window crosses midnight on the Dhaka clock', () => {
    const history = [bill('23:54:59'), bill('23:55:00'), bill('2026-12-11T00:01:00')];
    expect(feature('f.out_count_10m', transfer('2026-12-11T00:05:00'), history)).toBe(2);
    expect(feature('f.mins_since_out', transfer('2026-12-11T00:05:00'), [bill('23:55:00')])).toBe(10);
  });

  it('minutes since round down: 59 seconds is 0 minutes, 60 seconds is 1', () => {
    expect(feature('f.mins_since_sim_swap', transfer('23:20:00'), [ev('SIM_SWAP', '23:19:01')])).toBe(0);
    expect(feature('f.mins_since_sim_swap', transfer('23:20:00'), [ev('SIM_SWAP', '23:19:00')])).toBe(1);
  });

  it('txn.hour at the edges of the Dhaka day', () => {
    expect(builtin('txn.hour', transfer('2026-12-11T00:00:00'))).toBe(0);
    expect(builtin('txn.hour', transfer('23:59:59'))).toBe(23);
  });
});

describe('edge cases: aggregates', () => {
  it('distinct counts: "7" and 7 differ, repeats count once, null is skipped', () => {
    const history = ['D-1', 'D-1', 'D-2', 7, '7', null].map((device) => login('23:00', true, { device_id: device }));
    expect(feature('f.devices_60m', transfer('23:20'), history)).toBe(4);
  });

  it('includeCurrent adds a current value that is already in the history only once', () => {
    expect(feature('f.agents_90m', cashout('23:20'), [cashout('23:00'), cashout('23:10')])).toBe(1);
    expect(feature('f.agents_90m', cashout('23:20', { agent_id: 'AG-2' }), [cashout('23:00')])).toBe(2);
  });

  it('max over a very long history does not overflow the call stack', () => {
    const bank = bankWith([]);
    const past = card('23:00', { amount: 50 });
    const pastMs = parseTs(past.ts) ?? 0;
    for (let i = 0; i < 200_000; i += 1) bank.history.push({ seq: past.seq, tsMs: pastMs, event: past });
    bank.history.push({ seq: past.seq, tsMs: pastMs, event: card('23:01', { amount: 99 }) });
    expect(computeFeature('f.card_max_30m', card('23:20', { amount: 1 }), bank)).toBe(99);
    expect(computeFeature('f.card_max_120m', card('23:20', { amount: 120 }), bank)).toBe(120);
  });

  it('empty results: counts and sums are 0, max and latest are missing', () => {
    expect(feature('f.out_sum_30m', transfer('23:20'))).toBe(0);
    expect(feature('f.cash_count_60m', transfer('23:20'))).toBe(0);
    expect(feature('f.tr_max_60m', transfer('23:20'))).toBeUndefined();
    expect(feature('f.last_reset_method', transfer('23:20'))).toBeUndefined();
  });

  it('f.out_new_sum_90m treats a null first_seen as a new payee, and a date as known', () => {
    const known = { account_id: 'X-1', bank: 'B', name: 'N', first_seen: '2026-01-01' };
    const history = [transfer('23:00', { amount: 300 }), transfer('23:05', { amount: 4000, counterparty: known })];
    expect(feature('f.out_new_sum_90m', transfer('23:20'), history)).toBe(300);
  });
});

describe('edge cases: built-in facts', () => {
  it('txn.amount_pct_of_monthly_avg stays exact when amount x 100 passes 2^53', () => {
    const avg3 = { ...customer(), avg_monthly_out: 3 };
    // A plain float division gives 300239975158032960 here.
    expect(builtin('txn.amount_pct_of_monthly_avg', transfer('23:20', { amount: 9007199254740990, customer: avg3 })))
      .toBe(300239975158033000);
  });

  it('txn.amount_pct_of_monthly_avg treats a negative average like 0 (divide by 1)', () => {
    const odd = { ...customer(), avg_monthly_out: -5 };
    expect(builtin('txn.amount_pct_of_monthly_avg', transfer('23:20', { amount: 7, customer: odd }))).toBe(700);
  });

  it('counterparty facts with a broken counterparty are missing, never a crash', () => {
    const noKey = { account_id: 'X-1', bank: 'B', name: 'N' };
    expect(builtin('counterparty.is_new', transfer('23:20', { counterparty: noKey }))).toBeUndefined();
    const badDate = { account_id: 'X-1', bank: 'B', name: 'N', first_seen: '2026-02-30' };
    expect(builtin('counterparty.first_seen_days', transfer('23:20', { counterparty: badDate }))).toBeUndefined();
    for (const counterparty of [null, 'X-9', ['X-9']]) {
      expect(builtin('counterparty.is_new', transfer('23:20', { counterparty }))).toBeUndefined();
      expect(builtin('counterparty.confirmed_fraud', transfer('23:20', { counterparty }))).toBeUndefined();
    }
  });
});

describe('edge cases: event fields', () => {
  it('only the event\'s own fields count, never inherited ones', () => {
    const event = transfer('23:20');
    for (const path of ['constructor', '__proto__', 'toString', 'customer.toString', 'account_id.length', '']) {
      expect({ path, value: readEventPath(event, path) }).toEqual({ path, value: undefined });
    }
    const inherited = Object.assign(Object.create({ geo: 'Inherited' }) as BankEvent, { ...event, geo: undefined });
    delete (inherited as Record<string, unknown>).geo;
    expect(readEventPath(inherited, 'geo')).toBeUndefined();
  });
});
