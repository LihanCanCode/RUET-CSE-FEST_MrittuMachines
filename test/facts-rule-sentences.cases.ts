/** Owner: Member 3 (Facts). Test sentences for Member 2's rule compiler (TEAM_PLAN §4.1). */
/**
 * Rule texts written the way the desk speaks (RL 1.7), each with the one compiled rule it means.
 * Every phrase names exactly one keyword of the RL 2 table (window, key, event types, whether the
 * current event counts, filters). Runner: test/facts-rule-sentences.test.ts.
 *
 * `when` uses UNKNOWN_FACT where the text names something the table does not define (RL 1.1, 1.6 item 5,
 * TEAM_PLAN §5.1): the compiler must still succeed and emit a placeholder fact that is neither
 * `event.*` nor a table keyword. `then.freeze` is always written out (not said = false).
 */
import type { Condition, FraudReason, Op, RawRuleset, RuleDecision } from '../src/contract/types.js';

/** Marker for "a fact the table does not define": any name that is not event.* and not a table keyword. */
export const UNKNOWN_FACT = '<UNKNOWN>';

/** The event fields of the RL 2 keyword table ("Event fields"). Cases use no other event path. */
export const EVENT_FIELDS = [
  'event.type', 'event.amount', 'event.account_id', 'event.customer.id', 'event.customer.segment',
  'event.customer.age_band', 'event.customer.account_age_days', 'event.customer.last_active_days',
  'event.customer.avg_monthly_out', 'event.customer.home_geo', 'event.geo', 'event.device_id',
  'event.rail', 'event.memo', 'event.counterparty.account_id', 'event.counterparty.bank',
  'event.counterparty.name', 'event.counterparty.first_seen', 'event.agent_id', 'event.card_id',
  'event.merchant.id', 'event.merchant.category', 'event.merchant.country', 'event.entry_mode',
  'event.biller_category', 'event.source', 'event.source_country', 'event.success',
  'event.old_device_id', 'event.new_device_id', 'event.method', 'event.beneficiary.account_id',
  'event.beneficiary.bank', 'event.beneficiary.name', 'event.ref_seq', 'event.verdict',
] as const;

/** Published enum fields: the desk may say their values in plain words (RL 1.7), so the text need not quote them. */
export const ENUM_EVENT_FIELDS = [
  'event.type', 'event.rail', 'event.customer.segment', 'event.customer.age_band', 'event.entry_mode', 'event.verdict',
] as const;

export type CaseGroup = 'night0' | 'builtin' | 'feature' | 'operator' | 'enum' | 'unknown' | 'outcome';

export interface ExpectedRule {
  when: Condition;
  then: { decision: RuleDecision; reason: FraudReason; freeze: boolean };
  stop: boolean;
}

export interface SentenceCase {
  group: CaseGroup;
  name: string;
  text: string;
  expected: ExpectedRule;
}

/** One-rule ruleset around a text, for compileRuleset. */
export function caseRuleset(text: string): RawRuleset {
  return {
    version: 'T',
    default: { decision: 'APPROVE', reason: 'NONE' },
    rules: [{ id: 'R-T', priority: 1, enabled: true, text }],
  };
}

const L = (fact: string, op: Op, value: unknown): Condition => ({ fact, op, value });
const T = (decision: RuleDecision, reason: FraudReason, freeze = false): ExpectedRule['then'] => ({
  decision,
  reason,
  freeze,
});

// ---------- Night 0 (RL 1.7, test/fixtures/night0.json), texts verbatim ----------

export const NIGHT0_R1_ATO02 =
  `If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules.`;
export const NIGHT0_R2_ATO02 =
  `Decline it as an account takeover and freeze the account when three things come together: the customer's latest SIM swap was 60 minutes ago or less, it's a transfer to a payee this customer has never paid before, and either the amount is at least 50000 Taka or this account already made at least 1 outgoing payment (a transfer, MFS cash-out, card payment or bill payment) in the 10 minutes before this one. Once that matches, don't check any further rules.`;
export const NIGHT0_R2_ATO03 =
  `If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest.`;

/** The SESSION_START ruleset of Night 0 (seq 1). */
export const NIGHT0_R1: RawRuleset = {
  version: 'R-1',
  default: { decision: 'APPROVE', reason: 'NONE' },
  rules: [{ id: 'R-ATO-02', priority: 10, enabled: true, text: NIGHT0_R1_ATO02 }],
};

const ATO02: ExpectedRule = {
  when: {
    all: [
      L('f.mins_since_sim_swap', 'lte', 60),
      L('counterparty.is_new', 'eq', true),
      { any: [L('event.amount', 'gte', 50000), L('f.out_count_10m', 'gte', 1)] },
    ],
  },
  then: T('DECLINE', 'ACCOUNT_TAKEOVER', true),
  stop: true,
};

const NIGHT0: SentenceCase[] = [
  { group: 'night0', name: 'Night 0 R-1 R-ATO-02 (seq 1)', text: NIGHT0_R1_ATO02, expected: ATO02 },
  { group: 'night0', name: 'Night 0 R-2 R-ATO-02 reworded (seq 5)', text: NIGHT0_R2_ATO02, expected: ATO02 },
  {
    group: 'night0',
    name: 'Night 0 R-2 R-ATO-03 (seq 5)',
    text: NIGHT0_R2_ATO03,
    expected: {
      when: { all: [L('f.failed_logins_45m', 'gte', 2), L('f.mins_since_sim_swap', 'lte', 60)] },
      then: T('HOLD', 'ACCOUNT_TAKEOVER'),
      stop: false,
    },
  },
];

// ---------- 1a. Built-in facts (8) ----------

const BUILTINS: SentenceCase[] = [
  {
    group: 'builtin',
    name: 'account.balance: spendable just before this event, lt',
    text: `If what the customer could still spend from their account just before this event is less than 1000 Taka, hold it for the analysts with no fraud reason and keep checking the rest.`,
    expected: { when: L('account.balance', 'lt', 1000), then: T('HOLD', 'NONE'), stop: false },
  },
  {
    group: 'builtin',
    name: 'txn.hour: hour on a Dhaka clock, lt',
    text: `Hold it for the analysts as a social engineering scam when the hour on a clock in Dhaka at the time of this event is less than 5, and keep checking the rest.`,
    expected: { when: L('txn.hour', 'lt', 5), then: T('HOLD', 'SOCIAL_ENGINEERING_SCAM'), stop: false },
  },
  {
    group: 'builtin',
    name: 'txn.geo_is_home: explicit false',
    text: `If whether this event was made exactly in the customer's usual city or district is false, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('txn.geo_is_home', 'eq', false), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'builtin',
    name: 'txn.amount_pct_of_monthly_avg: gte, outcome first',
    text: `Decline it as a social engineering scam and keep checking the rest when the amount, as a percentage of the customer's average monthly outgoing amount and rounded down, is 500 or more.`,
    expected: {
      when: L('txn.amount_pct_of_monthly_avg', 'gte', 500),
      then: T('DECLINE', 'SOCIAL_ENGINEERING_SCAM'),
      stop: false,
    },
  },
  {
    group: 'builtin',
    name: 'counterparty.is_new: explicit false',
    text: `If whether this is a transfer to a payee the customer has never paid before is false, approve it with no fraud reason and keep checking the rest.`,
    expected: { when: L('counterparty.is_new', 'eq', false), then: T('APPROVE', 'NONE'), stop: false },
  },
  {
    group: 'builtin',
    name: 'counterparty.first_seen_days: days since first paid, lt',
    text: `If the number of days ago, counted on a calendar in Dhaka, that the customer first paid this payee is less than 2, hold it for the analysts as a social engineering scam and keep checking the rest.`,
    expected: {
      when: L('counterparty.first_seen_days', 'lt', 2),
      then: T('HOLD', 'SOCIAL_ENGINEERING_SCAM'),
      stop: false,
    },
  },
  {
    group: 'builtin',
    name: 'counterparty.confirmed_fraud: plain true, outcome first',
    text: `Decline it as mule activity, freeze the account, and don't check any further rules if the bank's analysts have confirmed this payee as a fraudster.`,
    expected: {
      when: L('counterparty.confirmed_fraud', 'eq', true),
      then: T('DECLINE', 'MULE_ACTIVITY', true),
      stop: true,
    },
  },
  {
    group: 'builtin',
    name: 'counterparty.mins_since_beneficiary_add: lte',
    text: `If the customer last added this payee as a beneficiary 30 minutes ago or less, hold it for the analysts as a social engineering scam and don't check any further rules.`,
    expected: {
      when: L('counterparty.mins_since_beneficiary_add', 'lte', 30),
      then: T('HOLD', 'SOCIAL_ENGINEERING_SCAM'),
      stop: true,
    },
  },
];

// ---------- 1b. Features (all 49 in FEATURES) ----------

const OUT4 = '(transfers, MFS cash-outs, card payments or bill payments)';

const FEATURE_CASES: SentenceCase[] = [
  {
    group: 'feature',
    name: 'f.agents_90m: different MFS agents, same account, 90m, current counts',
    text: `If the number of different MFS agents among the earlier MFS cash-outs of the same account in the 90 minutes before this event, counting this event too, is 3 or more, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('f.agents_90m', 'gte', 3), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.bills_20m: bill payments, same account, 20m',
    text: `Hold it for the analysts as an account takeover when the number of earlier bill payments from the same account in the 20 minutes before this one is 3 or more, and keep checking the rest.`,
    expected: { when: L('f.bills_20m', 'gte', 3), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.card_30m: card payments, same card, 30m, gt',
    text: `If the number of earlier card payments with the same card in the 30 minutes before this one is more than 8, decline it as card testing and keep checking the rest.`,
    expected: { when: L('f.card_30m', 'gt', 8), then: T('DECLINE', 'CARD_TESTING'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.card_cnt_5m: card payments, same card, 5m',
    text: `Decline it as card testing, freeze the account, and don't check any further rules when the number of earlier card payments with the same card in the 5 minutes before this one is 4 or more.`,
    expected: { when: L('f.card_cnt_5m', 'gte', 4), then: T('DECLINE', 'CARD_TESTING', true), stop: true },
  },
  {
    group: 'feature',
    name: 'f.card_count_10m: card payments, same card, 10m, no amount filter',
    text: `If the number of earlier card payments with the same card in the 10 minutes before this one is at least 6, hold it for the analysts as card testing and keep checking the rest.`,
    expected: { when: L('f.card_count_10m', 'gte', 6), then: T('HOLD', 'CARD_TESTING'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.card_max_120m: largest card amount, same card, 120m, current counts',
    text: `If the largest amount among the earlier card payments with the same card in the 120 minutes before this event, counting this event too, is 50000 Taka or more, hold it for the analysts as card testing and keep checking the rest.`,
    expected: { when: L('f.card_max_120m', 'gte', 50000), then: T('HOLD', 'CARD_TESTING'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.card_max_30m: largest card amount, same card, 30m, current does not count',
    text: `If the largest amount among the earlier card payments with the same card in the 30 minutes before this event, not counting this event, is 100 Taka or less, decline it as card testing and keep checking the rest.`,
    expected: { when: L('f.card_max_30m', 'lte', 100), then: T('DECLINE', 'CARD_TESTING'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.card_txn_15m: card payments, same card, 15m ("hold it" without "for the analysts")',
    text: `Hold it as card testing when the number of earlier card payments with the same card in the 15 minutes before this one is 10 or more, and don't check any further rules.`,
    expected: { when: L('f.card_txn_15m', 'gte', 10), then: T('HOLD', 'CARD_TESTING'), stop: true },
  },
  {
    group: 'feature',
    name: 'f.cash_count_60m: MFS cash-outs, same customer, 60m',
    text: `If the number of earlier MFS cash-outs by the same customer in the 60 minutes before this event is 4 or more, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('f.cash_count_60m', 'gte', 4), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.cash_max_45m: largest MFS cash-out, same account, 45m, gt',
    text: `If the largest amount among the earlier MFS cash-outs from the same account in the 45 minutes before this event is more than 20000 Taka, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('f.cash_max_45m', 'gt', 20000), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.cashouts_10m: MFS cash-outs, same account, 10m (decline without freeze)',
    text: `Decline it as mule activity and keep checking the rest when the number of earlier MFS cash-outs from the same account in the 10 minutes before this event is 2 or more.`,
    expected: { when: L('f.cashouts_10m', 'gte', 2), then: T('DECLINE', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.cp_senders_30m: different senders to same payee account, 30m, current counts',
    text: `If the number of different sending accounts among the earlier transfers to the same payee account in the 30 minutes before this event, counting this event too, is 5 or more, decline it as mule activity, freeze the account, and don't check any further rules.`,
    expected: { when: L('f.cp_senders_30m', 'gte', 5), then: T('DECLINE', 'MULE_ACTIVITY', true), stop: true },
  },
  {
    group: 'feature',
    name: 'f.cust_amt_60m: sum over transfers or logins, same customer, 60m',
    text: `If the total amount of the earlier transfers or logins of the same customer in the 60 minutes before this event is more than 200000 Taka, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('f.cust_amt_60m', 'gt', 200000), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.dev_big_60m: transfers or MFS cash-outs of at least 10000, same device, 60m',
    text: `If the number of earlier transfers or MFS cash-outs of at least 10000 Taka each from the same device in the 60 minutes before this event is 3 or more, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('f.dev_big_60m', 'gte', 3), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.dev_fail_30m: failed logins on the same DEVICE, 30m',
    text: `If the number of earlier failed logins on the same device in the 30 minutes before this event is 5 or more, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('f.dev_fail_30m', 'gte', 5), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.dev_people_60m: different customers on the same device, 60m, gt',
    text: `If the number of different customers among the earlier logins or transfers on the same device in the 60 minutes before this event is more than 2, decline it as an account takeover and keep checking the rest.`,
    expected: { when: L('f.dev_people_60m', 'gt', 2), then: T('DECLINE', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.devices_60m: different devices in logins of the same customer, 60m',
    text: `Hold it for the analysts as an account takeover and keep checking the rest when the number of different devices among the earlier logins of the same customer in the 60 minutes before this event is 3 or more.`,
    expected: { when: L('f.devices_60m', 'gte', 3), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.failed_25m: failed logins, same customer, 25m',
    text: `If the number of earlier failed logins by the same customer in the 25 minutes before this event is 3 or more, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('f.failed_25m', 'gte', 3), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.failed_logins_20m: failed to log in, 20m',
    text: `If the customer has failed to log in 4 or more times in the 20 minutes before this event, decline it as an account takeover and keep checking the rest.`,
    expected: { when: L('f.failed_logins_20m', 'gte', 4), then: T('DECLINE', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.failed_logins_30m: failed to log in, 30m, gt (same CUSTOMER, not device)',
    text: `Hold it for the analysts as an account takeover when the customer has failed to log in more than 2 times in the 30 minutes before this event, and keep checking the rest.`,
    expected: { when: L('f.failed_logins_30m', 'gt', 2), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.failed_logins_45m: failed to log in, 45m, at least',
    text: `If the customer has failed to log in at least 5 times in the 45 minutes before this event, decline it as an account takeover, freeze the account, and don't check any further rules.`,
    expected: {
      when: L('f.failed_logins_45m', 'gte', 5),
      then: T('DECLINE', 'ACCOUNT_TAKEOVER', true),
      stop: true,
    },
  },
  {
    group: 'feature',
    name: 'f.failed_logins_60m: failed to log in, 60m',
    text: `If the customer has failed to log in 10 or more times in the 60 minutes before this event, hold it for the analysts as an account takeover and don't check any further rules.`,
    expected: { when: L('f.failed_logins_60m', 'gte', 10), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: true },
  },
  {
    group: 'feature',
    name: 'f.last_memo: memo of latest earlier TRANSFER, same account',
    text: `If the memo on the latest earlier transfer from the same account is "Cash", hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('f.last_memo', 'eq', 'Cash'), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.last_out_memo: memo of latest earlier transfer OR MFS cash-out, in (case kept)',
    text: `If the memo on the latest earlier transfer or MFS cash-out from the same account is one of these: "loan", "Loan", "LOAN", hold it for the analysts as a social engineering scam and keep checking the rest.`,
    expected: {
      when: L('f.last_out_memo', 'in', ['loan', 'Loan', 'LOAN']),
      then: T('HOLD', 'SOCIAL_ENGINEERING_SCAM'),
      stop: false,
    },
  },
  {
    group: 'feature',
    name: 'f.last_reset_method: method of latest earlier password reset',
    text: `If the method of the customer's latest earlier password reset is "CALL_CENTER", hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: {
      when: L('f.last_reset_method', 'eq', 'CALL_CENTER'),
      then: T('HOLD', 'ACCOUNT_TAKEOVER'),
      stop: false,
    },
  },
  {
    group: 'feature',
    name: 'f.mins_since_device_change: lt',
    text: `If the customer's latest device change was less than 15 minutes ago, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: {
      when: L('f.mins_since_device_change', 'lt', 15),
      then: T('HOLD', 'ACCOUNT_TAKEOVER'),
      stop: false,
    },
  },
  {
    group: 'feature',
    name: 'f.mins_since_fail: latest FAILED login',
    text: `If the customer's latest failed login was 10 minutes ago or less, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('f.mins_since_fail', 'lte', 10), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.mins_since_login: latest SUCCESSFUL login, gt',
    text: `Hold it for the analysts as an account takeover when the customer's latest successful login was more than 600 minutes ago, and keep checking the rest.`,
    expected: { when: L('f.mins_since_login', 'gt', 600), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.mins_since_out: latest outgoing payment, same account',
    text: `If this account's latest outgoing payment (a transfer, MFS cash-out, card payment or bill payment) was at least 43200 minutes ago, hold it for the analysts as a dormant reactivation and keep checking the rest.`,
    expected: {
      when: L('f.mins_since_out', 'gte', 43200),
      then: T('HOLD', 'DORMANT_REACTIVATION'),
      stop: false,
    },
  },
  {
    group: 'feature',
    name: 'f.mins_since_reset: latest password reset',
    text: `If the customer's latest password reset was 30 minutes ago or less, decline it as an account takeover and keep checking the rest.`,
    expected: { when: L('f.mins_since_reset', 'lte', 30), then: T('DECLINE', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.mins_since_sim_swap: lt',
    text: `If the customer's SIM was swapped less than 20 minutes ago, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('f.mins_since_sim_swap', 'lt', 20), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.new_device: new device of latest EARLIER device change (not event.new_device_id)',
    text: `If the new device of the customer's latest earlier device change is "D-7c21", hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('f.new_device', 'eq', 'D-7c21'), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.out_cnt_60m: outgoing payments, same account, 60m',
    text: `If the number of outgoing payments ${OUT4} from the same account in the 60 minutes before this one is 6 or more, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('f.out_cnt_60m', 'gte', 6), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.out_count_10m: outgoing payments, 10m (RL 1.7 example phrase)',
    text: `Hold it for the analysts as an account takeover and keep checking the rest when the number of outgoing payments ${OUT4} from the same account in the 10 minutes before this one is 2 or more.`,
    expected: { when: L('f.out_count_10m', 'gte', 2), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.out_count_15m: "this account already made at least N" (Night 0 style)',
    text: `If this account already made at least 3 outgoing payments (a transfer, MFS cash-out, card payment or bill payment) in the 15 minutes before this one, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('f.out_count_15m', 'gte', 3), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.out_count_20m: outgoing payments, 20m, gt',
    text: `If the number of outgoing payments ${OUT4} from the same account in the 20 minutes before this one is more than 4, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('f.out_count_20m', 'gt', 4), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.out_count_25m: outgoing payments, 25m, lt',
    text: `If the number of outgoing payments ${OUT4} from the same account in the 25 minutes before this one is less than 1, approve it with no fraud reason and keep checking the rest.`,
    expected: { when: L('f.out_count_25m', 'lt', 1), then: T('APPROVE', 'NONE'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.out_count_30m: outgoing payments, 30m',
    text: `Decline it as mule activity and don't check any further rules when the number of outgoing payments ${OUT4} from the same account in the 30 minutes before this one is 10 or more.`,
    expected: { when: L('f.out_count_30m', 'gte', 10), then: T('DECLINE', 'MULE_ACTIVITY'), stop: true },
  },
  {
    group: 'feature',
    name: 'f.out_new_sum_90m: sum of transfers to never-paid payees, 90m',
    text: `If the total amount of the earlier transfers from the same account to payees the customer had never paid before, in the 90 minutes before this event, is 100000 Taka or more, decline it as a social engineering scam and keep checking the rest.`,
    expected: {
      when: L('f.out_new_sum_90m', 'gte', 100000),
      then: T('DECLINE', 'SOCIAL_ENGINEERING_SCAM'),
      stop: false,
    },
  },
  {
    group: 'feature',
    name: 'f.out_sum_30m_inc: outgoing sum, 30m, current COUNTS',
    text: `If the total amount of the outgoing payments ${OUT4} from the same account in the 30 minutes before this event, counting this event too, is 80000 Taka or more, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('f.out_sum_30m_inc', 'gte', 80000), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.out_sum_15m: outgoing sum, 15m, gt',
    text: `If the total amount of the outgoing payments ${OUT4} from the same account in the 15 minutes before this event is more than 30000 Taka, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('f.out_sum_15m', 'gt', 30000), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.out_sum_30m: outgoing sum, 30m, current does NOT count',
    text: `If the total amount of the outgoing payments ${OUT4} from the same account in the 30 minutes before this event, not counting this event, is 80000 Taka or more, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('f.out_sum_30m', 'gte', 80000), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.out_sum_60m: outgoing sum, 60m, at least',
    text: `Hold it for the analysts as mule activity when the total amount of the outgoing payments ${OUT4} from the same account in the 60 minutes before this event is at least 150000 Taka, and keep checking the rest.`,
    expected: { when: L('f.out_sum_60m', 'gte', 150000), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.out_sum_90m: outgoing sum, 90m',
    text: `If the total amount of the outgoing payments ${OUT4} from the same account in the 90 minutes before this event is 250000 Taka or more, decline it as mule activity, freeze the account, and don't check any further rules.`,
    expected: { when: L('f.out_sum_90m', 'gte', 250000), then: T('DECLINE', 'MULE_ACTIVITY', true), stop: true },
  },
  {
    group: 'feature',
    name: 'f.payers_60m: different senders to same payee account, 60m, current does NOT count',
    text: `If the number of different sending accounts among the earlier transfers to the same payee account in the 60 minutes before this event, not counting this event, is 3 or more, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('f.payers_60m', 'gte', 3), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.senders_15m: different senders to same payee account, 15m, current counts',
    text: `If the number of different sending accounts among the earlier transfers to the same payee account in the 15 minutes before this event, counting this event too, is 3 or more, decline it as mule activity and keep checking the rest.`,
    expected: { when: L('f.senders_15m', 'gte', 3), then: T('DECLINE', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.senders_to_cp_60m: different senders to same payee account, 60m, current COUNTS',
    text: `If the number of different sending accounts among the earlier transfers to the same payee account in the 60 minutes before this event, counting this event too, is 3 or more, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('f.senders_to_cp_60m', 'gte', 3), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'feature',
    name: 'f.small_card_10m: card payments of 100 or less, same card, 10m',
    text: `If the number of earlier card payments of 100 Taka or less each with the same card in the 10 minutes before this event is 3 or more, decline it as card testing, freeze the account, and don't check any further rules.`,
    expected: { when: L('f.small_card_10m', 'gte', 3), then: T('DECLINE', 'CARD_TESTING', true), stop: true },
  },
  {
    group: 'feature',
    name: 'f.tr_max_60m: largest transfer, same account, 60m',
    text: `If the largest amount among the earlier transfers from the same account in the 60 minutes before this event is 40000 Taka or more, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('f.tr_max_60m', 'gte', 40000), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
];

// ---------- 2. Operators and conventions ----------

const OPERATORS: SentenceCase[] = [
  {
    group: 'operator',
    name: 'gte: "at least X"',
    text: `If the amount is at least 25000 Taka, hold it for the analysts with no fraud reason and keep checking the rest.`,
    expected: { when: L('event.amount', 'gte', 25000), then: T('HOLD', 'NONE'), stop: false },
  },
  {
    group: 'operator',
    name: 'gte: "X or more", outcome first (same rule as "at least")',
    text: `Hold it for the analysts with no fraud reason when the amount is 25000 Taka or more, and keep checking the rest.`,
    expected: { when: L('event.amount', 'gte', 25000), then: T('HOLD', 'NONE'), stop: false },
  },
  {
    group: 'operator',
    name: 'lte: "X or less"',
    text: `If the amount is 100 Taka or less, approve it with no fraud reason and keep checking the rest.`,
    expected: { when: L('event.amount', 'lte', 100), then: T('APPROVE', 'NONE'), stop: false },
  },
  {
    group: 'operator',
    name: 'lte: "no more than X"',
    text: `If the number of days since the customer's account was opened is no more than 30, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('event.customer.account_age_days', 'lte', 30), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'operator',
    name: 'gt: "more than X"',
    text: `If the number of days since the customer was last active before tonight is more than 180, hold it for the analysts as a dormant reactivation and keep checking the rest.`,
    expected: {
      when: L('event.customer.last_active_days', 'gt', 180),
      then: T('HOLD', 'DORMANT_REACTIVATION'),
      stop: false,
    },
  },
  {
    group: 'operator',
    name: 'lt: "less than X"',
    text: `If the customer's average monthly outgoing amount is less than 5000 Taka, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('event.customer.avg_monthly_out', 'lt', 5000), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'operator',
    name: 'eq: number',
    text: `If the hour on a clock in Dhaka at the time of this event is 3, hold it for the analysts with no fraud reason and keep checking the rest.`,
    expected: { when: L('txn.hour', 'eq', 3), then: T('HOLD', 'NONE'), stop: false },
  },
  {
    group: 'operator',
    name: 'eq: "is equal to" a quoted string (payee of this transfer, not the saved beneficiary)',
    text: `If the payee's name is equal to "Karim Traders", hold it for the analysts as a social engineering scam and keep checking the rest.`,
    expected: {
      when: L('event.counterparty.name', 'eq', 'Karim Traders'),
      then: T('HOLD', 'SOCIAL_ENGINEERING_SCAM'),
      stop: false,
    },
  },
  {
    group: 'operator',
    name: 'neq: "is not equal to"',
    text: `If the place where this event was made is not equal to "Dhaka", hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('event.geo', 'neq', 'Dhaka'), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'operator',
    name: 'neq: "is something other than"',
    text: `If the merchant's country is something other than "BD", decline it as card testing and keep checking the rest.`,
    expected: { when: L('event.merchant.country', 'neq', 'BD'), then: T('DECLINE', 'CARD_TESTING'), stop: false },
  },
  {
    group: 'operator',
    name: 'is_missing: event field (value null)',
    text: `If the memo the customer wrote on this event is missing or null, approve it with no fraud reason and keep checking the rest.`,
    expected: { when: L('event.memo', 'is_missing', null), then: T('APPROVE', 'NONE'), stop: false },
  },
  {
    group: 'operator',
    name: 'is_missing: feature (value null)',
    text: `If the method of the customer's latest earlier password reset is missing or null, approve it with no fraud reason and keep checking the rest.`,
    expected: { when: L('f.last_reset_method', 'is_missing', null), then: T('APPROVE', 'NONE'), stop: false },
  },
  {
    group: 'operator',
    name: 'in: list of strings, order kept',
    text: `If the merchant's category is one of these: "JEWELRY", "ELECTRONICS", "GIFT_CARDS", hold it for the analysts as card testing and keep checking the rest.`,
    expected: {
      when: L('event.merchant.category', 'in', ['JEWELRY', 'ELECTRONICS', 'GIFT_CARDS']),
      then: T('HOLD', 'CARD_TESTING'),
      stop: false,
    },
  },
  {
    group: 'operator',
    name: 'in: one-element list stays a list',
    text: `If the customer's usual city or district is one of these: "Rajshahi", hold it for the analysts with no fraud reason and keep checking the rest.`,
    expected: { when: L('event.customer.home_geo', 'in', ['Rajshahi']), then: T('HOLD', 'NONE'), stop: false },
  },
  {
    group: 'operator',
    name: 'not_in: one-element list (RL 1.7 example), not neq',
    text: `If the merchant's country is none of these: "BD", decline it as card testing and keep checking the rest.`,
    expected: { when: L('event.merchant.country', 'not_in', ['BD']), then: T('DECLINE', 'CARD_TESTING'), stop: false },
  },
  {
    group: 'operator',
    name: 'not_in: list of strings',
    text: `If the country the incoming remittance came from is none of these: "AE", "SA", "MY", hold it for the analysts as mule activity and keep checking the rest.`,
    expected: {
      when: L('event.source_country', 'not_in', ['AE', 'SA', 'MY']),
      then: T('HOLD', 'MULE_ACTIVITY'),
      stop: false,
    },
  },
  {
    group: 'operator',
    name: 'contains_any: case, spacing and Bangla kept exactly',
    text: `If the memo the customer wrote on this event contains any of these, ignoring case: "Police", "customs fee", "OTP", "জরুরি", hold it for the analysts as a social engineering scam and keep checking the rest.`,
    expected: {
      when: L('event.memo', 'contains_any', ['Police', 'customs fee', 'OTP', 'জরুরি']),
      then: T('HOLD', 'SOCIAL_ENGINEERING_SCAM'),
      stop: false,
    },
  },
  {
    group: 'operator',
    name: 'typed value: "the number 1" on a boolean fact stays the number 1 (RL 1.4)',
    text: `If whether this is a transfer to a payee the customer has never paid before equals the number 1, decline it as a social engineering scam and keep checking the rest.`,
    expected: {
      when: L('counterparty.is_new', 'eq', 1),
      then: T('DECLINE', 'SOCIAL_ENGINEERING_SCAM'),
      stop: false,
    },
  },
  {
    group: 'operator',
    name: 'typed value: "the string \\"7000\\"" stays a string',
    text: `If the amount equals the string "7000", hold it for the analysts with no fraud reason and keep checking the rest.`,
    expected: { when: L('event.amount', 'eq', '7000'), then: T('HOLD', 'NONE'), stop: false },
  },
  {
    group: 'operator',
    name: 'negative number -5',
    text: `If what the customer could still spend from their account just before this event is less than -5 Taka, hold it for the analysts with no fraud reason and keep checking the rest.`,
    expected: { when: L('account.balance', 'lt', -5), then: T('HOLD', 'NONE'), stop: false },
  },
  {
    group: 'operator',
    name: 'boolean event field: explicit false',
    text: `If whether the login worked is false, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L('event.success', 'eq', false), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'operator',
    name: 'empty list: in []',
    text: `If the merchant's category is one of an empty list of values, which is never true, decline it as card testing and keep checking the rest.`,
    expected: { when: L('event.merchant.category', 'in', []), then: T('DECLINE', 'CARD_TESTING'), stop: false },
  },
  {
    group: 'operator',
    name: 'empty group: {all: []}',
    text: `If all of an empty list of conditions are met, which is always true, approve it with no fraud reason and keep checking the rest.`,
    expected: { when: { all: [] }, then: T('APPROVE', 'NONE'), stop: false },
  },
  {
    group: 'operator',
    name: 'not over a both/and group',
    text: `If it is not the case that both the customer's segment is "STUDENT" and the amount is 20000 Taka or more, approve it with no fraud reason and keep checking the rest.`,
    expected: {
      when: { not: { all: [L('event.customer.segment', 'eq', 'STUDENT'), L('event.amount', 'gte', 20000)] } },
      then: T('APPROVE', 'NONE'),
      stop: false,
    },
  },
  {
    group: 'operator',
    name: 'not over an either/or group, outcome first',
    text: `Hold it for the analysts as mule activity and keep checking the rest when it is not the case that either the transfer rail is "INTERNAL" or the amount is less than 1000 Taka.`,
    expected: {
      when: { not: { any: [L('event.rail', 'eq', 'INTERNAL'), L('event.amount', 'lt', 1000)] } },
      then: T('HOLD', 'MULE_ACTIVITY'),
      stop: false,
    },
  },
  {
    group: 'operator',
    name: 'both/and at top level',
    text: `If both the amount is 30000 Taka or more and the customer's latest device change was 60 minutes ago or less, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: {
      when: { all: [L('event.amount', 'gte', 30000), L('f.mins_since_device_change', 'lte', 60)] },
      then: T('HOLD', 'ACCOUNT_TAKEOVER'),
      stop: false,
    },
  },
  {
    group: 'operator',
    name: '"any one of these:" spoken list of three',
    text: `If any one of these is true: the transfer rail is "NPSB", the customer's segment is "BUSINESS", or the amount is more than 100000 Taka, hold it for the analysts with no fraud reason and keep checking the rest.`,
    expected: {
      when: {
        any: [
          L('event.rail', 'eq', 'NPSB'),
          L('event.customer.segment', 'eq', 'BUSINESS'),
          L('event.amount', 'gt', 100000),
        ],
      },
      then: T('HOLD', 'NONE'),
      stop: false,
    },
  },
  {
    group: 'operator',
    name: 'nested: all of these > either/or > both/and (4 levels)',
    text: `Decline it as card testing and don't check any further rules when all of these are true: the amount is 5000 Taka or more, and either the merchant's category is "GAMING" or both the card was used online and the hour on a clock in Dhaka at the time of this event is less than 6.`,
    expected: {
      when: {
        all: [
          L('event.amount', 'gte', 5000),
          {
            any: [
              L('event.merchant.category', 'eq', 'GAMING'),
              { all: [L('event.entry_mode', 'eq', 'ONLINE'), L('txn.hour', 'lt', 6)] },
            ],
          },
        ],
      },
      then: T('DECLINE', 'CARD_TESTING'),
      stop: true,
    },
  },
];

// ---------- 3. Published enum values in plain words ----------

const ENUMS: SentenceCase[] = [
  {
    group: 'enum',
    name: '"sent by RTGS" -> event.rail eq "RTGS"',
    text: `If it is sent by RTGS, hold it for the analysts with no fraud reason and keep checking the rest.`,
    expected: { when: L('event.rail', 'eq', 'RTGS'), then: T('HOLD', 'NONE'), stop: false },
  },
  {
    group: 'enum',
    name: '"elderly customers" -> event.customer.segment eq "ELDERLY"',
    text: `Hold it for the analysts as a social engineering scam when the customer is in the elderly customers segment, and keep checking the rest.`,
    expected: {
      when: L('event.customer.segment', 'eq', 'ELDERLY'),
      then: T('HOLD', 'SOCIAL_ENGINEERING_SCAM'),
      stop: false,
    },
  },
  {
    group: 'enum',
    name: '"aged 60 or more" -> age_band eq "60+" (an enum value, NOT gte)',
    text: `If the customer is aged 60 or more, hold it for the analysts as a social engineering scam and keep checking the rest.`,
    expected: {
      when: L('event.customer.age_band', 'eq', '60+'),
      then: T('HOLD', 'SOCIAL_ENGINEERING_SCAM'),
      stop: false,
    },
  },
  {
    group: 'enum',
    name: '"the card was used online" -> event.entry_mode eq "ONLINE"',
    text: `If the card was used online, hold it for the analysts as card testing and keep checking the rest.`,
    expected: { when: L('event.entry_mode', 'eq', 'ONLINE'), then: T('HOLD', 'CARD_TESTING'), stop: false },
  },
  {
    group: 'enum',
    name: '"it\'s an MFS cash-out" -> event.type eq "MFS_CASHOUT"',
    text: `If it's an MFS cash-out, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L('event.type', 'eq', 'MFS_CASHOUT'), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'enum',
    name: '"it\'s a bill payment" -> event.type eq "BILL_PAY", approve + stop',
    text: `Approve it with no fraud reason and don't check any further rules when it's a bill payment.`,
    expected: { when: L('event.type', 'eq', 'BILL_PAY'), then: T('APPROVE', 'NONE'), stop: true },
  },
  {
    group: 'enum',
    name: 'event type list in plain names -> in ["TRANSFER", "MFS_CASHOUT"]',
    text: `Hold it for the analysts with no fraud reason and keep checking the rest when the type of this event is one of these: transfer, MFS cash-out.`,
    expected: { when: L('event.type', 'in', ['TRANSFER', 'MFS_CASHOUT']), then: T('HOLD', 'NONE'), stop: false },
  },
  {
    group: 'enum',
    name: '"the analysts\' verdict is legit" -> event.verdict eq "LEGIT"',
    text: `If the analysts' verdict is legit, approve it with no fraud reason and keep checking the rest.`,
    expected: { when: L('event.verdict', 'eq', 'LEGIT'), then: T('APPROVE', 'NONE'), stop: false },
  },
  {
    group: 'enum',
    name: 'two plain enums under both/and',
    text: `If both the customer is aged 60 or more and it is sent by RTGS, hold it for the analysts as a social engineering scam and don't check any further rules.`,
    expected: {
      when: { all: [L('event.customer.age_band', 'eq', '60+'), L('event.rail', 'eq', 'RTGS')] },
      then: T('HOLD', 'SOCIAL_ENGINEERING_SCAM'),
      stop: true,
    },
  },
];

// ---------- 4. Something the table does not define: compiles to a placeholder (never 422) ----------

const UNKNOWNS: SentenceCase[] = [
  {
    group: 'unknown',
    name: 'risk score (not in the table)',
    text: `If the customer's risk score is 80 or more, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L(UNKNOWN_FACT, 'gte', 80), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'unknown',
    name: 'failed logins over 40 minutes (only 20/25/30/45/60 exist)',
    text: `If the customer has failed to log in 3 or more times in the 40 minutes before this event, hold it for the analysts as an account takeover and keep checking the rest.`,
    expected: { when: L(UNKNOWN_FACT, 'gte', 3), then: T('HOLD', 'ACCOUNT_TAKEOVER'), stop: false },
  },
  {
    group: 'unknown',
    name: 'outgoing payment count over 45 minutes (only 10..30 and 60 exist)',
    text: `If the number of outgoing payments ${OUT4} from the same account in the 45 minutes before this one is 2 or more, hold it for the analysts as mule activity and keep checking the rest.`,
    expected: { when: L(UNKNOWN_FACT, 'gte', 2), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
  {
    group: 'unknown',
    name: 'risk score inside a both/and group',
    text: `If both the customer's risk score is 80 or more and the amount is 10000 Taka or more, decline it as an account takeover and keep checking the rest.`,
    expected: {
      when: { all: [L(UNKNOWN_FACT, 'gte', 80), L('event.amount', 'gte', 10000)] },
      then: T('DECLINE', 'ACCOUNT_TAKEOVER'),
      stop: false,
    },
  },
];

// ---------- 5. Outcome forms ----------

const OUTCOMES: SentenceCase[] = [
  {
    group: 'outcome',
    name: 'approve + no fraud reason + stop, outcome last',
    text: `If the amount is 500 Taka or less, approve it with no fraud reason and don't check any further rules.`,
    expected: { when: L('event.amount', 'lte', 500), then: T('APPROVE', 'NONE'), stop: true },
  },
  {
    group: 'outcome',
    name: 'decline + dormant reactivation + freeze, two sentences, stop in the second',
    text: `Decline it as a dormant reactivation and freeze the account when the number of days since the customer was last active before tonight is 365 or more. Once that matches, don't check any further rules.`,
    expected: {
      when: L('event.customer.last_active_days', 'gte', 365),
      then: T('DECLINE', 'DORMANT_REACTIVATION', true),
      stop: true,
    },
  },
  {
    group: 'outcome',
    name: 'hold + no fraud reason, two sentences, continue in the second',
    text: `If the amount is 200000 Taka or more, hold it for the analysts with no fraud reason. Then keep checking the rest.`,
    expected: { when: L('event.amount', 'gte', 200000), then: T('HOLD', 'NONE'), stop: false },
  },
  {
    group: 'outcome',
    name: 'decline + freeze but keep checking (freeze and stop are independent)',
    text: `If the amount is 75000 Taka or more, decline it as an account takeover and freeze the account, and keep checking the rest.`,
    expected: { when: L('event.amount', 'gte', 75000), then: T('DECLINE', 'ACCOUNT_TAKEOVER', true), stop: false },
  },
  {
    group: 'outcome',
    name: 'decline without freeze + stop, outcome first',
    text: `Decline it as a social engineering scam and don't check any further rules when the amount is 150000 Taka or more.`,
    expected: {
      when: L('event.amount', 'gte', 150000),
      then: T('DECLINE', 'SOCIAL_ENGINEERING_SCAM'),
      stop: true,
    },
  },
  {
    group: 'outcome',
    name: '"hold it" without "for the analysts" + continue',
    text: `If the amount is 60000 Taka or more, hold it as mule activity and keep checking the rest.`,
    expected: { when: L('event.amount', 'gte', 60000), then: T('HOLD', 'MULE_ACTIVITY'), stop: false },
  },
];

export const CASES: readonly SentenceCase[] = [
  ...NIGHT0,
  ...BUILTINS,
  ...FEATURE_CASES,
  ...OPERATORS,
  ...ENUMS,
  ...UNKNOWNS,
  ...OUTCOMES,
];
