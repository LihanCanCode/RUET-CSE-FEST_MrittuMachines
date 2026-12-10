/** Owner: Member 4 (Engine & Ledger). Ledger + pipeline tests with a fake rule engine and fake facts. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BankEvent,
  BankState,
  CompiledRuleset,
  DecideBody,
  FactValue,
  RuleRunResult,
  SessionConfig,
} from '../src/contract/types.js';

// ---- fakes for the other members' modules ----
let nextRun: RuleRunResult | null = null;
let fakeFacts: Record<string, FactValue> = {};

vi.mock('../src/rules/engine.js', () => ({
  runRules: (ruleset: CompiledRuleset) =>
    nextRun ?? {
      decision: ruleset.default.decision,
      reasonCodes: [ruleset.default.reason],
      matchedRuleIds: [],
      freeze: false,
    },
}));
vi.mock('../src/facts/lookup.js', () => ({
  createFactLookup: () => (k: string) => fakeFacts[k],
}));

const { createBankState } = await import('../src/engine/bankState.js');
const { handleEvent } = await import('../src/engine/pipeline.js');

// ---- builders ----
const CUSTOMER = {
  id: 'C-1', segment: 'SALARIED', age_band: '26-35', avg_monthly_out: 30000,
  home_geo: 'Dhaka', account_age_days: 1000, last_active_days: 1,
};

function config(capacity = 5): SessionConfig {
  return {
    night_start: '2026-12-10T22:00:00+06:00',
    night_end: '2026-12-11T04:00:00+06:00',
    hold_capacity_per_hour: capacity,
    gap_timeout_ms: 1500,
    accounts: [
      { account_id: 'A-1', customer_id: 'C-1', balance: 50000 },
      { account_id: 'A-2', customer_id: 'C-2', balance: 10000 },
    ],
    rules: { version: 'R-1', default: { decision: 'APPROVE', reason: 'NONE' }, rules: [] },
  };
}

const RULESET: CompiledRuleset = {
  version: 'R-1',
  default: { decision: 'APPROVE', reason: 'NONE' },
  rules: [
    {
      id: 'R-A', priority: 10, enabled: true,
      when: { all: [
        { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
        { fact: 'event.amount', op: 'gte', value: 1000 },
        { fact: 'counterparty.is_new', op: 'eq', value: true },
      ] },
      then: { decision: 'DECLINE', reason: 'ACCOUNT_TAKEOVER', freeze: true }, stop: true,
    },
    {
      id: 'R-B', priority: 20, enabled: true,
      when: { any: [
        { fact: 'f.failed_logins_45m', op: 'gte', value: 2 },
        { fact: 'undefined:risk_score', op: 'gte', value: 5 },
        { fact: 'f.mins_since_sim_swap', op: 'lte', value: 30 },
      ] },
      then: { decision: 'HOLD', reason: 'ACCOUNT_TAKEOVER', freeze: false }, stop: false,
    },
    {
      id: 'R-C', priority: 30, enabled: false,
      when: { fact: 'f.out_count_10m', op: 'gte', value: 1 },
      then: { decision: 'HOLD', reason: 'MULE_ACTIVITY', freeze: false }, stop: false,
    },
  ],
};

let seq = 0;
function ev(type: string, extra: Record<string, unknown>, ts = '2026-12-10T23:00:00+06:00'): BankEvent {
  seq += 1;
  return { session_id: 'S-T', seq, type, ts, received_at: ts, ...extra } as BankEvent;
}
const transfer = (amount: number, extra: Record<string, unknown> = {}, ts?: string) =>
  ev('TRANSFER', {
    customer: CUSTOMER, account_id: 'A-1', amount, rail: 'NPSB', device_id: 'D-1', geo: 'Dhaka',
    counterparty: { account_id: 'X-9', bank: 'B', name: 'N', first_seen: null }, ...extra,
  }, ts);
const salary = (amount: number, account = 'A-1') =>
  ev('SALARY_CREDIT', { customer: CUSTOMER, account_id: account, amount, source: 'ACME' });
const verdict = (refSeq: number, v: 'FRAUD' | 'LEGIT') => ev('ANALYST_VERDICT', { ref_seq: refSeq, verdict: v });
const bill = (amount: number) =>
  ev('BILL_PAY', { customer: CUSTOMER, account_id: 'A-1', amount, biller_category: 'ELECTRICITY' });

function hold(): RuleRunResult {
  return { decision: 'HOLD', reasonCodes: ['ACCOUNT_TAKEOVER'], matchedRuleIds: ['R-B'], freeze: false };
}
function declineFreeze(): RuleRunResult {
  return { decision: 'DECLINE', reasonCodes: ['ACCOUNT_TAKEOVER'], matchedRuleIds: ['R-A'], freeze: true };
}

async function send(bank: BankState, e: BankEvent): Promise<DecideBody> {
  const r = await handleEvent(bank, e);
  expect(r.status).toBe(200);
  return r.body as DecideBody;
}

let bank: BankState;
beforeEach(() => {
  seq = 0;
  nextRun = null;
  fakeFacts = {};
  bank = createBankState(config());
  bank.ruleset = RULESET;
});

describe('money in', () => {
  it('credits even a frozen account, APPROVE ["NONE"], no facts', async () => {
    bank.frozen.add('A-1');
    const b = await send(bank, salary(5000));
    expect(b).toMatchObject({ decision: 'APPROVE', reason_codes: ['NONE'], matched_rules: [], actions: [], balance_after: 55000 });
    expect(b.facts).toBeUndefined();
    expect(typeof b.explanation).toBe('string');
  });
});

describe('steps 2 and 3', () => {
  it('frozen account money-out is DECLINE ["ACCOUNT_FROZEN"] with no facts', async () => {
    bank.frozen.add('A-1');
    const b = await send(bank, bill(100));
    expect(b).toMatchObject({ decision: 'DECLINE', reason_codes: ['ACCOUNT_FROZEN'], matched_rules: [], actions: [], balance_after: 50000 });
    expect(b.facts).toBeUndefined();
  });

  it('insufficient funds is DECLINE; equal amount is approved', async () => {
    const b1 = await send(bank, transfer(50001));
    expect(b1).toMatchObject({ decision: 'DECLINE', reason_codes: ['INSUFFICIENT_FUNDS'], balance_after: 50000 });
    expect(b1.facts).toBeUndefined();
    const b2 = await send(bank, transfer(50000));
    expect(b2).toMatchObject({ decision: 'APPROVE', reason_codes: ['NONE'], balance_after: 0 });
  });

  it('declined events still go into history', async () => {
    await send(bank, transfer(999999));
    expect(bank.history).toHaveLength(1);
  });
});

describe('holds and verdicts', () => {
  it('HOLD reserves; FRAUD releases', async () => {
    nextRun = hold();
    const h = await send(bank, transfer(15000));
    expect(h).toMatchObject({ decision: 'HOLD', reason_codes: ['ACCOUNT_TAKEOVER'], matched_rules: ['R-B'], balance_after: 35000 });
    nextRun = null;
    await send(bank, verdict(1, 'FRAUD'));
    expect(bank.balances.get('A-1')).toBe(50000);
    // repeated verdict changes nothing
    await send(bank, verdict(1, 'FRAUD'));
    expect(bank.balances.get('A-1')).toBe(50000);
  });

  it('HOLD reserves; LEGIT captures (stays debited)', async () => {
    nextRun = hold();
    await send(bank, transfer(15000));
    nextRun = null;
    await send(bank, verdict(1, 'LEGIT'));
    expect(bank.balances.get('A-1')).toBe(35000);
    await send(bank, verdict(1, 'FRAUD')); // already resolved: no money effect
    expect(bank.balances.get('A-1')).toBe(35000);
  });

  it('an open hold lowers the available balance for the funds check', async () => {
    nextRun = hold();
    await send(bank, transfer(40000));
    nextRun = null;
    const b = await send(bank, transfer(20000));
    expect(b).toMatchObject({ decision: 'DECLINE', reason_codes: ['INSUFFICIENT_FUNDS'], balance_after: 10000 });
  });

  it('verdict on a non-HOLD, a future seq, or a non-money event moves no money', async () => {
    await send(bank, transfer(1000)); // seq 1 APPROVE -> 49000
    await send(bank, verdict(1, 'LEGIT'));
    await send(bank, verdict(99, 'FRAUD'));
    await send(bank, ev('LOGIN', { customer: CUSTOMER, device_id: 'D', geo: 'Dhaka', success: false })); // seq 4
    await send(bank, verdict(4, 'FRAUD'));
    expect(bank.balances.get('A-1')).toBe(49000);
  });

  it('FRAUD verdict on a DECLINED transfer marks the payee as confirmed fraud', async () => {
    const d = await send(bank, transfer(999999, { counterparty: { account_id: 'X-BAD', bank: 'B', name: 'N', first_seen: null } }));
    expect(d.decision).toBe('DECLINE');
    expect(bank.fraudPayees.has('X-BAD')).toBe(false);
    await send(bank, verdict(1, 'FRAUD'));
    expect(bank.fraudPayees.has('X-BAD')).toBe(true);
    expect(bank.balances.get('A-1')).toBe(50000);
  });

  it('LEGIT verdict on a transfer does not mark the payee', async () => {
    await send(bank, transfer(1000));
    await send(bank, verdict(1, 'LEGIT'));
    expect(bank.fraudPayees.size).toBe(0);
  });
});

describe('hold capacity', () => {
  it('third HOLD in the hour becomes APPROVE ["HOLD_CAPACITY_EXCEEDED"] and debits; next hour resets', async () => {
    bank = createBankState(config(2));
    bank.ruleset = RULESET;
    nextRun = hold();
    const h1 = await send(bank, transfer(1000, {}, '2026-12-10T23:05:00+06:00'));
    const h2 = await send(bank, transfer(1000, {}, '2026-12-10T23:10:00+06:00'));
    expect([h1.decision, h2.decision]).toEqual(['HOLD', 'HOLD']);
    nextRun = null;
    await send(bank, verdict(1, 'FRAUD')); // resolving does not give capacity back
    nextRun = hold();
    const h3 = await send(bank, transfer(1000, {}, '2026-12-10T23:59:59+06:00'));
    expect(h3).toMatchObject({ decision: 'APPROVE', reason_codes: ['HOLD_CAPACITY_EXCEEDED'], matched_rules: ['R-B'], actions: [] });
    // 50000 - h1 hold + h1 release - h2 hold - h3 debit = 48000
    expect(h3.balance_after).toBe(48000);
    const h4 = await send(bank, transfer(1000, {}, '2026-12-11T00:05:00+06:00'));
    expect(h4.decision).toBe('HOLD');
  });

  it('a default HOLD also uses capacity', async () => {
    bank = createBankState(config(1));
    bank.ruleset = { ...RULESET, default: { decision: 'HOLD', reason: 'NONE' } };
    const a = await send(bank, transfer(100));
    const b = await send(bank, transfer(100));
    expect(a).toMatchObject({ decision: 'HOLD', reason_codes: ['NONE'] });
    expect(b).toMatchObject({ decision: 'APPROVE', reason_codes: ['HOLD_CAPACITY_EXCEEDED'] });
  });
});

describe('freeze', () => {
  it('DECLINE with freeze adds FREEZE and later money-out is ACCOUNT_FROZEN', async () => {
    nextRun = declineFreeze();
    const d = await send(bank, transfer(20000));
    expect(d).toMatchObject({
      decision: 'DECLINE', reason_codes: ['ACCOUNT_TAKEOVER'], matched_rules: ['R-A'],
      actions: [{ type: 'FREEZE', account_id: 'A-1' }], balance_after: 50000,
    });
    nextRun = null;
    const f = await send(bank, bill(10));
    expect(f).toMatchObject({ decision: 'DECLINE', reason_codes: ['ACCOUNT_FROZEN'], matched_rules: [], actions: [] });
    const s = await send(bank, salary(1000));
    expect(s.balance_after).toBe(51000);
  });

  it('DECLINE without freeze has no actions', async () => {
    nextRun = { decision: 'DECLINE', reasonCodes: ['MULE_ACTIVITY'], matchedRuleIds: ['R-A'], freeze: false };
    const d = await send(bank, transfer(100));
    expect(d.actions).toEqual([]);
    expect(bank.frozen.size).toBe(0);
  });
});

describe('internal transfers', () => {
  const internal = (amount: number) =>
    transfer(amount, { rail: 'INTERNAL', counterparty: { account_id: 'A-2', bank: 'Byte City Bank', name: 'B', first_seen: '2025-01-01' } });

  it('approved INTERNAL credits the receiver immediately, even when frozen', async () => {
    bank.frozen.add('A-2');
    const b = await send(bank, internal(3000));
    expect(b.balance_after).toBe(47000);
    expect(bank.balances.get('A-2')).toBe(13000);
  });

  it('held INTERNAL credits the receiver only on LEGIT; FRAUD never', async () => {
    nextRun = hold();
    await send(bank, internal(3000)); // seq 1
    await send(bank, internal(2000)); // seq 2
    expect(bank.balances.get('A-2')).toBe(10000);
    nextRun = null;
    await send(bank, verdict(1, 'LEGIT'));
    expect(bank.balances.get('A-2')).toBe(13000);
    await send(bank, verdict(2, 'FRAUD'));
    expect(bank.balances.get('A-2')).toBe(13000);
    expect(bank.balances.get('A-1')).toBe(47000);
  });
});

describe('facts', () => {
  it('echoes table keywords read by enabled rules only, null for missing', async () => {
    fakeFacts = { 'f.mins_since_sim_swap': 15, 'counterparty.is_new': true, 'f.out_count_10m': 3 };
    nextRun = declineFreeze(); // stop rule matched; later enabled rules' facts still echoed
    const b = await send(bank, transfer(2000));
    expect(b.facts).toEqual({
      'f.mins_since_sim_swap': 15,
      'counterparty.is_new': true,
      'f.failed_logins_45m': null,
    });
    expect(Object.keys(b.facts ?? {})).not.toContain('event.amount');
    expect(Object.keys(b.facts ?? {})).not.toContain('undefined:risk_score');
    expect(Object.keys(b.facts ?? {})).not.toContain('f.out_count_10m'); // disabled rule
  });

  it('ruleset null -> raw default decision with facts {}', async () => {
    bank.ruleset = null;
    bank.config.rules.default = { decision: 'HOLD', reason: 'NONE' };
    const b = await send(bank, transfer(100));
    expect(b).toMatchObject({ decision: 'HOLD', reason_codes: ['NONE'], matched_rules: [], facts: {} });
  });
});
