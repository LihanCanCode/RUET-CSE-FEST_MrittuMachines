/**
 * SHARED CONTRACT - FROZEN.
 * Owner: Team Leader. Do NOT edit without telling the whole team first.
 */
import type { EventType } from './types.js';

export const EVENT_TYPES: readonly EventType[] = [
  'ANALYST_VERDICT', 'BENEFICIARY_ADD', 'BILL_PAY', 'CARD_TXN', 'DEVICE_CHANGE',
  'LOGIN', 'MFS_CASHOUT', 'PASSWORD_RESET', 'REMITTANCE_IN', 'RULES_UPDATE',
  'SALARY_CREDIT', 'SESSION_END', 'SESSION_START', 'SIM_SWAP', 'TRANSFER',
];

/** PS 10.1: only these bring money in. */
export const MONEY_IN_TYPES: ReadonlySet<EventType> = new Set(['SALARY_CREDIT', 'REMITTANCE_IN']);

/** PS 10.1: every other event type carrying an amount takes money out. */
export const MONEY_OUT_TYPES: ReadonlySet<EventType> = new Set([
  'TRANSFER', 'MFS_CASHOUT', 'CARD_TXN', 'BILL_PAY',
]);

/** "Outgoing payments" as the desk says it: transfers, MFS cash-outs, card payments, bill payments. */
export const OUTGOING_TYPES = MONEY_OUT_TYPES;

export const RAILS = ['NPSB', 'BEFTN', 'RTGS', 'INTERNAL'] as const;
export const ENTRY_MODES = ['ONLINE', 'POS'] as const;
export const VERDICTS = ['FRAUD', 'LEGIT'] as const;
export const SEGMENTS = ['STUDENT', 'SALARIED', 'BUSINESS', 'ELDERLY', 'EXPAT_FAMILY', 'GENERAL'] as const;
export const AGE_BANDS = ['18-25', '26-35', '36-45', '46-59', '60+'] as const;

/**
 * PS 7.3: required fields per event type, besides the envelope.
 * `memo` is optional (may be absent or null) and is not listed.
 */
export const REQUIRED_FIELDS: Readonly<Record<EventType, readonly string[]>> = {
  ANALYST_VERDICT: ['ref_seq', 'verdict'],
  BENEFICIARY_ADD: ['customer', 'beneficiary'],
  BILL_PAY: ['customer', 'account_id', 'amount', 'biller_category'],
  CARD_TXN: ['customer', 'account_id', 'amount', 'card_id', 'merchant', 'entry_mode'],
  DEVICE_CHANGE: ['customer', 'old_device_id', 'new_device_id'],
  LOGIN: ['customer', 'device_id', 'geo', 'success'],
  MFS_CASHOUT: ['customer', 'account_id', 'amount', 'agent_id', 'geo'],
  PASSWORD_RESET: ['customer', 'device_id', 'method'],
  REMITTANCE_IN: ['customer', 'account_id', 'amount', 'source_country'],
  RULES_UPDATE: ['rules'],
  SALARY_CREDIT: ['customer', 'account_id', 'amount', 'source'],
  SESSION_END: [],
  SESSION_START: ['config'],
  SIM_SWAP: ['customer'],
  TRANSFER: ['customer', 'account_id', 'amount', 'rail', 'device_id', 'geo', 'counterparty'],
};

export const ENVELOPE_FIELDS = ['session_id', 'seq', 'type', 'ts', 'received_at'] as const;

/** PS 6.2 / 12 */
export const REQUEST_TIMEOUT_MS = 8000;
