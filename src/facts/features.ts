/**
 * Owner: Member 3 (Facts).
 * Features f.<name> computed from bank.history. Spec: RL 1.6, RL 2 "Features".
 *
 * Rules (RL 1.6):
 *  - History = every valid, non-duplicate event already processed tonight, in seq order, any decision.
 *  - A past event counts only if it has the same value at the feature's key as the current event
 *    (account_id / customer.id / card_id / device_id / counterparty.account_id).
 *    If the current event has no value there -> feature is MISSING. A past event with no value never counts.
 *  - "In the W minutes before" = past ts in [t - W, t] (inWindow from contract/time.ts).
 *  - "The current event also counts if it qualifies" only where the table says so (includeCurrent).
 *  - Counts, distinct counts and sums are 0 if none; max, latest value and minutes-since are missing if none.
 *
 * Every keyword of FEATURES (contract/keywords.ts) is one row of SPECS below.
 */
import type { BankEvent, BankState, EventType, FactValue, HistoryEntry } from '../contract/types.js';
import { inWindow, parseTs, wholeMinutesBetween } from '../contract/time.js';
import { readEventPath } from './eventPath.js';

type Key = 'account_id' | 'customer.id' | 'card_id' | 'device_id' | 'counterparty.account_id';

type Aggregate =
  /** Number of qualifying events. 0 if none. */
  | { kind: 'count' }
  /** Number of different values of a field (values of different types differ). 0 if none. */
  | { kind: 'distinct'; field: string }
  /** Sum of event.amount; events without an amount are skipped. 0 if none. */
  | { kind: 'sum' }
  /** Largest event.amount. Missing if none. */
  | { kind: 'max' }
  /** A field of the latest qualifying earlier event. Missing if none, or if it has no value there. */
  | { kind: 'latest'; field: string }
  /** Whole minutes from the latest qualifying earlier event to this one. Missing if none. */
  | { kind: 'minsSince' };

interface FeatureSpec {
  types: ReadonlySet<EventType>;
  key: Key;
  aggregate: Aggregate;
  /** Window W in minutes: past ts in [t - W, t]. Absent: the whole night so far. */
  window?: number;
  /** "The current event also counts if it qualifies." */
  includeCurrent?: boolean;
  /** Extra condition on each counted event, e.g. "whose event.success equals false". */
  filter?: (event: BankEvent) => boolean;
}

const types = (...list: EventType[]): ReadonlySet<EventType> => new Set(list);

const OUT = types('TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY');
const TRANSFER = types('TRANSFER');
const CARD = types('CARD_TXN');
const CASHOUT = types('MFS_CASHOUT');
const LOGIN = types('LOGIN');

const COUNT: Aggregate = { kind: 'count' };
const SUM: Aggregate = { kind: 'sum' };
const MAX: Aggregate = { kind: 'max' };
const MINS_SINCE: Aggregate = { kind: 'minsSince' };
const distinct = (field: string): Aggregate => ({ kind: 'distinct', field });
const latest = (field: string): Aggregate => ({ kind: 'latest', field });

const failedLogin = (e: BankEvent): boolean => readEventPath(e, 'success') === false;
const successfulLogin = (e: BankEvent): boolean => readEventPath(e, 'success') === true;
const amountAtLeast = (min: number) => (e: BankEvent): boolean => {
  const amount = readEventPath(e, 'amount');
  return typeof amount === 'number' && amount >= min;
};
const amountAtMost = (max: number) => (e: BankEvent): boolean => {
  const amount = readEventPath(e, 'amount');
  return typeof amount === 'number' && amount <= max;
};
/** event.counterparty.first_seen is missing or null. */
const newPayee = (e: BankEvent): boolean => readEventPath(e, 'counterparty.first_seen') === undefined;

const failedLogins = (window: number): FeatureSpec => ({
  types: LOGIN, key: 'customer.id', aggregate: COUNT, window, filter: failedLogin,
});
const outCount = (window: number): FeatureSpec => ({ types: OUT, key: 'account_id', aggregate: COUNT, window });
const outSum = (window: number): FeatureSpec => ({ types: OUT, key: 'account_id', aggregate: SUM, window });

/** One row per feature of the keyword table (RL 2). */
export const FEATURE_SPECS: ReadonlyMap<string, FeatureSpec> = new Map<string, FeatureSpec>([
  ['f.agents_90m', { types: CASHOUT, key: 'account_id', aggregate: distinct('agent_id'), window: 90, includeCurrent: true }],
  ['f.bills_20m', { types: types('BILL_PAY'), key: 'account_id', aggregate: COUNT, window: 20 }],
  ['f.card_30m', { types: CARD, key: 'card_id', aggregate: COUNT, window: 30 }],
  ['f.card_cnt_5m', { types: CARD, key: 'card_id', aggregate: COUNT, window: 5 }],
  ['f.card_count_10m', { types: CARD, key: 'card_id', aggregate: COUNT, window: 10 }],
  ['f.card_max_120m', { types: CARD, key: 'card_id', aggregate: MAX, window: 120, includeCurrent: true }],
  ['f.card_max_30m', { types: CARD, key: 'card_id', aggregate: MAX, window: 30 }],
  ['f.card_txn_15m', { types: CARD, key: 'card_id', aggregate: COUNT, window: 15 }],
  ['f.cash_count_60m', { types: CASHOUT, key: 'customer.id', aggregate: COUNT, window: 60 }],
  ['f.cash_max_45m', { types: CASHOUT, key: 'account_id', aggregate: MAX, window: 45 }],
  ['f.cashouts_10m', { types: CASHOUT, key: 'account_id', aggregate: COUNT, window: 10 }],
  ['f.cp_senders_30m', { types: TRANSFER, key: 'counterparty.account_id', aggregate: distinct('account_id'), window: 30, includeCurrent: true }],
  ['f.cust_amt_60m', { types: types('TRANSFER', 'LOGIN'), key: 'customer.id', aggregate: SUM, window: 60 }],
  ['f.dev_big_60m', { types: types('TRANSFER', 'MFS_CASHOUT'), key: 'device_id', aggregate: COUNT, window: 60, filter: amountAtLeast(10000) }],
  ['f.dev_fail_30m', { types: LOGIN, key: 'device_id', aggregate: COUNT, window: 30, filter: failedLogin }],
  ['f.dev_people_60m', { types: types('LOGIN', 'TRANSFER'), key: 'device_id', aggregate: distinct('customer.id'), window: 60 }],
  ['f.devices_60m', { types: LOGIN, key: 'customer.id', aggregate: distinct('device_id'), window: 60 }],
  ['f.failed_25m', failedLogins(25)],
  ['f.failed_logins_20m', failedLogins(20)],
  ['f.failed_logins_30m', failedLogins(30)],
  ['f.failed_logins_45m', failedLogins(45)],
  ['f.failed_logins_60m', failedLogins(60)],
  ['f.last_memo', { types: TRANSFER, key: 'account_id', aggregate: latest('memo') }],
  ['f.last_out_memo', { types: types('TRANSFER', 'MFS_CASHOUT'), key: 'account_id', aggregate: latest('memo') }],
  ['f.last_reset_method', { types: types('PASSWORD_RESET'), key: 'customer.id', aggregate: latest('method') }],
  ['f.mins_since_device_change', { types: types('DEVICE_CHANGE'), key: 'customer.id', aggregate: MINS_SINCE }],
  ['f.mins_since_fail', { types: LOGIN, key: 'customer.id', aggregate: MINS_SINCE, filter: failedLogin }],
  ['f.mins_since_login', { types: LOGIN, key: 'customer.id', aggregate: MINS_SINCE, filter: successfulLogin }],
  ['f.mins_since_out', { types: OUT, key: 'account_id', aggregate: MINS_SINCE }],
  ['f.mins_since_reset', { types: types('PASSWORD_RESET'), key: 'customer.id', aggregate: MINS_SINCE }],
  ['f.mins_since_sim_swap', { types: types('SIM_SWAP'), key: 'customer.id', aggregate: MINS_SINCE }],
  ['f.new_device', { types: types('DEVICE_CHANGE'), key: 'customer.id', aggregate: latest('new_device_id') }],
  ['f.out_cnt_60m', outCount(60)],
  ['f.out_count_10m', outCount(10)],
  ['f.out_count_15m', outCount(15)],
  ['f.out_count_20m', outCount(20)],
  ['f.out_count_25m', outCount(25)],
  ['f.out_count_30m', outCount(30)],
  ['f.out_new_sum_90m', { types: TRANSFER, key: 'account_id', aggregate: SUM, window: 90, filter: newPayee }],
  ['f.out_sum_30m_inc', { types: OUT, key: 'account_id', aggregate: SUM, window: 30, includeCurrent: true }],
  ['f.out_sum_15m', outSum(15)],
  ['f.out_sum_30m', outSum(30)],
  ['f.out_sum_60m', outSum(60)],
  ['f.out_sum_90m', outSum(90)],
  ['f.payers_60m', { types: TRANSFER, key: 'counterparty.account_id', aggregate: distinct('account_id'), window: 60 }],
  ['f.senders_15m', { types: TRANSFER, key: 'counterparty.account_id', aggregate: distinct('account_id'), window: 15, includeCurrent: true }],
  ['f.senders_to_cp_60m', { types: TRANSFER, key: 'counterparty.account_id', aggregate: distinct('account_id'), window: 60, includeCurrent: true }],
  ['f.small_card_10m', { types: CARD, key: 'card_id', aggregate: COUNT, window: 10, filter: amountAtMost(100) }],
  ['f.tr_max_60m', { types: TRANSFER, key: 'account_id', aggregate: MAX, window: 60 }],
]);

export function computeFeature(keyword: string, event: BankEvent, bank: BankState): FactValue {
  const spec = FEATURE_SPECS.get(keyword);
  if (!spec) return undefined; // Not in the table -> missing (RL 1.6 item 5).

  const keyValue = readEventPath(event, spec.key);
  const t = parseTs(event.ts);
  if (keyValue === undefined || t === null) return undefined;

  const counts = (e: BankEvent): boolean => spec.types.has(e.type) && (spec.filter?.(e) ?? true);
  const sameKey = (past: HistoryEntry): boolean => readEventPath(past.event, spec.key) === keyValue;
  const { aggregate } = spec;

  if (aggregate.kind === 'latest' || aggregate.kind === 'minsSince') {
    const last = findLast(bank.history, (past) => counts(past.event) && sameKey(past));
    if (!last) return undefined;
    return aggregate.kind === 'latest'
      ? readEventPath(last.event, aggregate.field)
      : wholeMinutesBetween(last.tsMs, t);
  }

  const window = spec.window;
  const counted: BankEvent[] = [];
  for (const past of bank.history) {
    if (window !== undefined && !inWindow(past.tsMs, t, window)) continue;
    if (counts(past.event) && sameKey(past)) counted.push(past.event);
  }
  if (spec.includeCurrent && counts(event)) counted.push(event);

  switch (aggregate.kind) {
    case 'count':
      return counted.length;
    case 'distinct':
      return distinctValues(counted, aggregate.field);
    case 'sum':
      return amounts(counted).reduce((total, amount) => total + amount, 0);
    case 'max': {
      // A loop, not Math.max(...list): spreading a very long list can overflow the call stack.
      let largest: number | undefined;
      for (const amount of amounts(counted)) {
        if (largest === undefined || amount > largest) largest = amount;
      }
      return largest;
    }
  }
}

function amounts(events: BankEvent[]): number[] {
  const list: number[] = [];
  for (const e of events) {
    const amount = readEventPath(e, 'amount');
    if (typeof amount === 'number') list.push(amount);
  }
  return list;
}

/** Different values of a field; a string "7" and a number 7 are different values. */
function distinctValues(events: BankEvent[], field: string): number {
  const seen = new Set<string>();
  for (const e of events) {
    const value = readEventPath(e, field);
    if (value !== undefined) seen.add(`${typeof value}:${String(value)}`);
  }
  return seen.size;
}

function findLast(history: HistoryEntry[], match: (entry: HistoryEntry) => boolean): HistoryEntry | undefined {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const entry = history[i];
    if (entry && match(entry)) return entry;
  }
  return undefined;
}
