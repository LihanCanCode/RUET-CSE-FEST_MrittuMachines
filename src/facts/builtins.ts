/**
 * Owner: Member 3 (Facts).
 * Built-in facts. Spec: RL 1.5 item 2, RL 2 "Built-in facts".
 *
 * Each returns undefined (missing) when it does not apply to the event:
 *  - account.balance, txn.hour, txn.amount_pct_of_monthly_avg: money-out events only
 *  - txn.geo_is_home: money-out events that carry a geo (TRANSFER, MFS_CASHOUT)
 *  - counterparty.*: TRANSFER only
 */
import type { BankEvent, BankState, EventType, FactValue } from '../contract/types.js';
import { MONEY_OUT_TYPES } from '../contract/constants.js';
import { dhakaDayNumber, dhakaHour, parseDate, parseTs, wholeMinutesBetween } from '../contract/time.js';
import { readEventPath } from './eventPath.js';

/** Money-out types whose schema carries a geo (PS 7.3). */
const GEO_TYPES: ReadonlySet<EventType> = new Set(['TRANSFER', 'MFS_CASHOUT']);

export function computeBuiltin(keyword: string, event: BankEvent, bank: BankState): FactValue {
  switch (keyword) {
    case 'account.balance':
      return accountBalance(event, bank);
    case 'txn.hour':
      return txnHour(event);
    case 'txn.geo_is_home':
      return geoIsHome(event);
    case 'txn.amount_pct_of_monthly_avg':
      return amountPctOfMonthlyAvg(event);
    case 'counterparty.is_new':
      return counterpartyIsNew(event);
    case 'counterparty.first_seen_days':
      return firstSeenDays(event);
    case 'counterparty.confirmed_fraud':
      return confirmedFraud(event, bank);
    case 'counterparty.mins_since_beneficiary_add':
      return minsSinceBeneficiaryAdd(event, bank);
    default:
      return undefined; // Not in the keyword table -> missing (RL 1.6 item 5).
  }
}

function isMoneyOut(event: BankEvent): boolean {
  return MONEY_OUT_TYPES.has(event.type);
}

/** What the customer could still spend from account_id just before this event. */
function accountBalance(event: BankEvent, bank: BankState): FactValue {
  if (!isMoneyOut(event)) return undefined;
  const accountId = readEventPath(event, 'account_id');
  if (typeof accountId !== 'string') return undefined;
  return bank.balances.get(accountId);
}

/** Hour 0-23 on a Dhaka clock when the event happened. */
function txnHour(event: BankEvent): FactValue {
  if (!isMoneyOut(event)) return undefined;
  const t = parseTs(event.ts);
  return t === null ? undefined : dhakaHour(t);
}

/** geo is exactly customer.home_geo. */
function geoIsHome(event: BankEvent): FactValue {
  if (!GEO_TYPES.has(event.type)) return undefined;
  const geo = readEventPath(event, 'geo');
  if (geo === undefined) return undefined;
  return geo === readEventPath(event, 'customer.home_geo');
}

/** floor(amount * 100 / max(1, avg_monthly_out)), exact even past 2^53. */
function amountPctOfMonthlyAvg(event: BankEvent): FactValue {
  if (!isMoneyOut(event)) return undefined;
  const amount = readEventPath(event, 'amount');
  const avg = readEventPath(event, 'customer.avg_monthly_out');
  if (typeof amount !== 'number' || typeof avg !== 'number') return undefined;
  const divisor = Math.max(1, avg);
  if (!Number.isSafeInteger(amount) || !Number.isSafeInteger(divisor)) {
    return Math.floor((amount * 100) / divisor);
  }
  // BigInt division truncates toward zero; step down once for a negative, inexact quotient.
  const top = BigInt(amount) * 100n;
  const bottom = BigInt(divisor);
  const quotient = top / bottom;
  return Number(top % bottom !== 0n && top < 0n ? quotient - 1n : quotient);
}

function counterparty(event: BankEvent): Record<string, unknown> | undefined {
  if (event.type !== 'TRANSFER') return undefined;
  const cp = event.counterparty;
  if (cp === null || typeof cp !== 'object' || Array.isArray(cp)) return undefined;
  return cp as Record<string, unknown>;
}

/** The customer has never paid this payee: first_seen is null. */
function counterpartyIsNew(event: BankEvent): FactValue {
  const cp = counterparty(event);
  if (!cp || !('first_seen' in cp)) return undefined;
  return cp.first_seen === null;
}

/** Dhaka calendar days from first_seen to the event; missing if first_seen is null. */
function firstSeenDays(event: BankEvent): FactValue {
  const firstSeen = counterparty(event)?.first_seen;
  const day = parseDate(firstSeen);
  const t = parseTs(event.ts);
  if (day === null || t === null) return undefined;
  return dhakaDayNumber(t) - dhakaDayNumber(day);
}

/** A FRAUD verdict on an earlier transfer to this payee (PS 10.4). */
function confirmedFraud(event: BankEvent, bank: BankState): FactValue {
  if (!counterparty(event)) return undefined;
  const payee = readEventPath(event, 'counterparty.account_id');
  if (payee === undefined) return undefined;
  return typeof payee === 'string' && bank.fraudPayees.has(payee);
}

/** Whole minutes since this customer last added this payee as a beneficiary; missing if never. */
function minsSinceBeneficiaryAdd(event: BankEvent, bank: BankState): FactValue {
  if (!counterparty(event)) return undefined;
  const customer = readEventPath(event, 'customer.id');
  const payee = readEventPath(event, 'counterparty.account_id');
  const t = parseTs(event.ts);
  if (customer === undefined || payee === undefined || t === null) return undefined;
  for (let i = bank.history.length - 1; i >= 0; i -= 1) {
    const past = bank.history[i];
    if (!past || past.event.type !== 'BENEFICIARY_ADD') continue;
    if (readEventPath(past.event, 'customer.id') !== customer) continue;
    if (readEventPath(past.event, 'beneficiary.account_id') !== payee) continue;
    return wholeMinutesBetween(past.tsMs, t);
  }
  return undefined;
}
