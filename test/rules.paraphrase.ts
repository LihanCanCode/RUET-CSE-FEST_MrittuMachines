/**
 * Owner: Member 2 (Rules).
 * Self-written rule texts that follow RL 1.7 conventions, with the expected compiled rule.
 * NOT official answers (only Night 0 is official): written by the team from the keyword table.
 */
import type { Condition, FraudReason, RuleDecision } from '../src/contract/types.js';
import type { CoreRule } from '../src/rules/types.js';

const leaf = (fact: string, op: string, value: unknown): Condition => ({ fact, op, value } as Condition);
const out = (decision: RuleDecision, reason: FraudReason, freeze: boolean, stop: boolean, when: Condition): CoreRule =>
  ({ when, then: { decision, reason, freeze }, stop });

export const PARAPHRASES: { text: string; expected: CoreRule }[] = [
  {
    text: 'If the number of earlier card payments of the same card in the 5 minutes before this one is 3 or more, decline it as card testing, freeze the account, and don\'t check any further rules.',
    expected: out('DECLINE', 'CARD_TESTING', true, true, leaf('f.card_cnt_5m', 'gte', 3)),
  },
  {
    text: 'Hold it for the analysts as mule activity and keep checking the rest when the number of different sending accounts among the transfers to this payee in the 60 minutes before this one, not counting this one, is more than 4.',
    expected: out('HOLD', 'MULE_ACTIVITY', false, false, leaf('f.payers_60m', 'gt', 4)),
  },
  {
    text: 'Hold it for the analysts as mule activity and keep checking the rest when the number of different sending accounts among the transfers to this payee in the 60 minutes before this one, including this one, is more than 4.',
    expected: out('HOLD', 'MULE_ACTIVITY', false, false, leaf('f.senders_to_cp_60m', 'gt', 4)),
  },
  {
    text: 'If the memo contains any of these, ignoring case: "invest", "Bonus", "লটারি", then hold it for the analysts as a social engineering scam, and keep checking the rest.',
    expected: out('HOLD', 'SOCIAL_ENGINEERING_SCAM', false, false, leaf('event.memo', 'contains_any', ['invest', 'Bonus', 'লটারি'])),
  },
  {
    text: 'If both the customer is an elderly customer and the amount is more than 20000 Taka, hold it for the analysts as a social engineering scam and keep checking the rest.',
    expected: out('HOLD', 'SOCIAL_ENGINEERING_SCAM', false, false, { all: [
      leaf('event.customer.segment', 'eq', 'ELDERLY'), leaf('event.amount', 'gt', 20000)] }),
  },
  {
    text: 'Decline it as mule activity and don\'t check any further rules if it is not the case that the payee\'s bank is one of "Eastern Bank", "City Bank".',
    expected: out('DECLINE', 'MULE_ACTIVITY', false, true, { not: leaf('event.counterparty.bank', 'in', ['Eastern Bank', 'City Bank']) }),
  },
  {
    text: 'If the merchant\'s country is one of an empty list of values, which is never true, approve it with no fraud reason and keep checking the rest.',
    expected: out('APPROVE', 'NONE', false, false, leaf('event.merchant.country', 'in', [])),
  },
  {
    text: 'If the number of days since the customer was last active is 180 or more and the amount is at least 30000 Taka, decline it as a dormant reactivation and don\'t check any further rules.',
    expected: out('DECLINE', 'DORMANT_REACTIVATION', false, true, { all: [
      leaf('event.customer.last_active_days', 'gte', 180), leaf('event.amount', 'gte', 30000)] }),
  },
  {
    text: 'If the customer failed to log in at least 3 times in the 25 minutes before this one, hold it for the analysts as an account takeover and keep checking the rest.',
    expected: out('HOLD', 'ACCOUNT_TAKEOVER', false, false, leaf('f.failed_25m', 'gte', 3)),
  },
  {
    text: 'If the customer\'s password was reset 30 minutes ago or less and the method of the customer\'s latest password reset is "CALL_CENTER", hold it for the analysts as an account takeover, and keep checking the rest.',
    expected: out('HOLD', 'ACCOUNT_TAKEOVER', false, false, { all: [
      leaf('f.mins_since_reset', 'lte', 30), leaf('f.last_reset_method', 'eq', 'CALL_CENTER')] }),
  },
  {
    text: 'Decline it as card testing and keep checking the rest if the largest card payment of this card in the 120 minutes before this one, including this one, is 5000 Taka or more.',
    expected: out('DECLINE', 'CARD_TESTING', false, false, leaf('f.card_max_120m', 'gte', 5000)),
  },
  {
    text: 'If the total amount of outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from this account in the 30 minutes before this one, including this one, is more than 100000 Taka, hold it for the analysts as an account takeover and keep checking the rest.',
    expected: out('HOLD', 'ACCOUNT_TAKEOVER', false, false, leaf('f.out_sum_30m_inc', 'gt', 100000)),
  },
  {
    text: 'If the hour of the day is less than 5 and it\'s sent by RTGS, hold it for the analysts as an account takeover and keep checking the rest.',
    expected: out('HOLD', 'ACCOUNT_TAKEOVER', false, false, { all: [
      leaf('txn.hour', 'lt', 5), leaf('event.rail', 'eq', 'RTGS')] }),
  },
  {
    text: 'If the number of earlier card payments of 100 Taka or less on the same card in the 10 minutes before this one is 3 or more, decline it as card testing, freeze the account and don\'t check any further rules.',
    expected: out('DECLINE', 'CARD_TESTING', true, true, leaf('f.small_card_10m', 'gte', 3)),
  },
  {
    text: 'If the payee has been confirmed as a fraudster, decline it as mule activity and don\'t check any further rules.',
    expected: out('DECLINE', 'MULE_ACTIVITY', false, true, leaf('counterparty.confirmed_fraud', 'eq', true)),
  },
  {
    text: 'If the number of different agents among the MFS cash-outs of this account in the 90 minutes before this one, including this one, is 3 or more, hold it for the analysts as mule activity and keep checking the rest.',
    expected: out('HOLD', 'MULE_ACTIVITY', false, false, leaf('f.agents_90m', 'gte', 3)),
  },
  {
    text: 'If the number of different customers among the logins or transfers from the same device in the 60 minutes before this one is 2 or more, hold it for the analysts as an account takeover and keep checking the rest.',
    expected: out('HOLD', 'ACCOUNT_TAKEOVER', false, false, leaf('f.dev_people_60m', 'gte', 2)),
  },
  {
    text: 'If the largest earlier transfer of this account in the 60 minutes before this one is 50000 Taka or more, hold it for the analysts as mule activity and keep checking the rest.',
    expected: out('HOLD', 'MULE_ACTIVITY', false, false, leaf('f.tr_max_60m', 'gte', 50000)),
  },
  {
    text: 'If the memo is missing or null, approve it with no fraud reason and keep checking the rest.',
    expected: out('APPROVE', 'NONE', false, false, leaf('event.memo', 'is_missing', null)),
  },
  {
    text: 'If the merchant\'s country is something other than "BD", hold it for the analysts as card testing and keep checking the rest.',
    expected: out('HOLD', 'CARD_TESTING', false, false, leaf('event.merchant.country', 'neq', 'BD')),
  },
  {
    text: 'If the merchant\'s category is none of these: "GROCERY", hold it for the analysts as card testing and keep checking the rest.',
    expected: out('HOLD', 'CARD_TESTING', false, false, leaf('event.merchant.category', 'not_in', ['GROCERY'])),
  },
  {
    text: 'If whether the payee is new equals the number 1, decline it as mule activity and don\'t check any further rules.',
    expected: out('DECLINE', 'MULE_ACTIVITY', false, true, leaf('counterparty.is_new', 'eq', 1)),
  },
  {
    text: 'If the customer has failed to log in 2 or more times in the 40 minutes before this one, hold it for the analysts as an account takeover and keep checking the rest.',
    expected: out('HOLD', 'ACCOUNT_TAKEOVER', false, false, leaf('f.failed_25m'.replace('25', '40'), 'gte', 2)),
  },
  {
    text: 'Approve it with no fraud reason and keep checking the rest when either the transfer is sent by NPSB or the amount is no more than 500 Taka.',
    expected: out('APPROVE', 'NONE', false, false, { any: [
      leaf('event.rail', 'eq', 'NPSB'), leaf('event.amount', 'lte', 500)] }),
  },
  {
    text: 'Hold it for the analysts as a social engineering scam, and keep checking the rest, when all of these are true: the customer is aged 60 or more, it\'s a transfer to a payee they have never paid before, and the amount is at least 10000 Taka.',
    expected: out('HOLD', 'SOCIAL_ENGINEERING_SCAM', false, false, { all: [
      leaf('event.customer.age_band', 'eq', '60+'), leaf('counterparty.is_new', 'eq', true), leaf('event.amount', 'gte', 10000)] }),
  },
  {
    text: 'If the customer\'s risk score is more than 80, decline it as an account takeover and don\'t check any further rules.',
    expected: out('DECLINE', 'ACCOUNT_TAKEOVER', false, true, leaf('undefined.risk_score', 'gt', 80)),
  },
];
