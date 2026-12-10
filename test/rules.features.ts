/**
 * Owner: Member 2 (Rules).
 * Coverage set: at least one (mostly two) team-written sentences for every feature and built-in fact
 * that rules.paraphrase.ts does not already use. Written from the keyword table, NOT official answers.
 * Contract: the parser may be unsure (-> LLM) on any of these, but must never accept a wrong rule.
 */
import type { Condition, FraudReason, RuleDecision } from '../src/contract/types.js';
import type { CoreRule } from '../src/rules/types.js';

const leaf = (fact: string, op: string, value: unknown): Condition => ({ fact, op, value } as Condition);
const out = (decision: RuleDecision, reason: FraudReason, freeze: boolean, stop: boolean, when: Condition): CoreRule =>
  ({ when, then: { decision, reason, freeze }, stop });

const HOLD_ATO = ', hold it for the analysts as an account takeover and keep checking the rest.';
const HOLD_MULE = ', hold it for the analysts as mule activity and keep checking the rest.';
const DECLINE_CT = ', decline it as card testing and don\'t check any further rules.';
const HOLD_SCAM = ', hold it for the analysts as a social engineering scam and keep checking the rest.';

const ato = (fact: string, op: string, value: unknown) => out('HOLD', 'ACCOUNT_TAKEOVER', false, false, leaf(fact, op, value));
const mule = (fact: string, op: string, value: unknown) => out('HOLD', 'MULE_ACTIVITY', false, false, leaf(fact, op, value));
const ct = (fact: string, op: string, value: unknown) => out('DECLINE', 'CARD_TESTING', false, true, leaf(fact, op, value));
const scam = (fact: string, op: string, value: unknown) => out('HOLD', 'SOCIAL_ENGINEERING_SCAM', false, false, leaf(fact, op, value));

export const FEATURE_PARAPHRASES: { text: string; expected: CoreRule }[] = [
  // ---------- counts ----------
  { text: 'If the number of bill payments of this account in the 20 minutes before this one is 4 or more' + HOLD_ATO,
    expected: ato('f.bills_20m', 'gte', 4) },
  { text: 'If the account has paid bills more than 5 times in the 20 minutes before this one' + HOLD_ATO,
    expected: ato('f.bills_20m', 'gt', 5) },
  { text: 'If the number of card payments of the same card in the 30 minutes before this one is more than 6' + DECLINE_CT,
    expected: ct('f.card_30m', 'gt', 6) },
  { text: 'If the card has made 8 or more card payments in the 30 minutes before this one' + DECLINE_CT,
    expected: ct('f.card_30m', 'gte', 8) },
  { text: 'If there were 5 or more card payments on this card in the 10 minutes before this one' + DECLINE_CT,
    expected: ct('f.card_count_10m', 'gte', 5) },
  { text: 'If the count of earlier card transactions of the same card in the last 10 minutes is at least 5' + DECLINE_CT,
    expected: ct('f.card_count_10m', 'gte', 5) },
  { text: 'If the number of card purchases with this card in the 15 minutes before this one is 4 or more' + DECLINE_CT,
    expected: ct('f.card_txn_15m', 'gte', 4) },
  { text: 'If more than 3 card payments were made with this card during the 15 minutes before this one' + DECLINE_CT,
    expected: ct('f.card_txn_15m', 'gt', 3) },
  { text: 'If the number of MFS cash-outs by the same customer in the 60 minutes before this one is 3 or more' + HOLD_MULE,
    expected: mule('f.cash_count_60m', 'gte', 3) },
  { text: 'If the customer cashed out at least 4 times in the 60 minutes before this one' + HOLD_MULE,
    expected: mule('f.cash_count_60m', 'gte', 4) },
  { text: 'If the number of MFS cash-outs of this account in the 10 minutes before this one is more than 2' + HOLD_MULE,
    expected: mule('f.cashouts_10m', 'gt', 2) },
  { text: 'If the account has cashed out 3 or more times in the past 10 minutes' + HOLD_MULE,
    expected: mule('f.cashouts_10m', 'gte', 3) },
  { text: 'If the number of outgoing payments (transfers, MFS cash-outs, card payments or bill payments) of this account in the 60 minutes before this one is 10 or more' + HOLD_ATO,
    expected: ato('f.out_cnt_60m', 'gte', 10) },
  { text: 'If the account made more than 8 outgoing payments in the past 60 minutes' + HOLD_ATO,
    expected: ato('f.out_cnt_60m', 'gt', 8) },
  { text: 'If the number of outgoing payments from this account in the 10 minutes before this one is at least 4' + HOLD_ATO,
    expected: ato('f.out_count_10m', 'gte', 4) },
  { text: 'If the number of outgoing payments from this account in the 15 minutes before this one is at least 5' + HOLD_ATO,
    expected: ato('f.out_count_15m', 'gte', 5) },
  { text: 'If the account has made 6 or more outgoing transactions in the last 20 minutes' + HOLD_ATO,
    expected: ato('f.out_count_20m', 'gte', 6) },
  { text: 'If the number of earlier outgoing payments of the same account in the 25 minutes before this one is more than 7' + HOLD_ATO,
    expected: ato('f.out_count_25m', 'gt', 7) },
  { text: 'If there have been at least 8 outgoing payments from this account in the 30 minutes before this one' + HOLD_ATO,
    expected: ato('f.out_count_30m', 'gte', 8) },
  { text: 'If the number of failed logins from the same device in the 30 minutes before this one is 5 or more' + HOLD_ATO,
    expected: ato('f.dev_fail_30m', 'gte', 5) },
  { text: 'If this device has failed to log in more than 4 times in the past 30 minutes' + HOLD_ATO,
    expected: ato('f.dev_fail_30m', 'gt', 4) },
  { text: 'If the number of transfers or MFS cash-outs of 10000 Taka or more from the same device in the 60 minutes before this one is 3 or more' + HOLD_MULE,
    expected: mule('f.dev_big_60m', 'gte', 3) },
  { text: 'If at least 2 transfers or cash-outs of 10000 Taka or more were made from this device in the 60 minutes before this one' + HOLD_MULE,
    expected: mule('f.dev_big_60m', 'gte', 2) },

  // ---------- sums, largest, distinct ----------
  { text: 'If the total amount of outgoing payments from this account in the 15 minutes before this one is more than 50000 Taka' + HOLD_ATO,
    expected: ato('f.out_sum_15m', 'gt', 50000) },
  { text: 'If the account sent more than 50000 Taka altogether in outgoing payments in the last 15 minutes' + HOLD_ATO,
    expected: ato('f.out_sum_15m', 'gt', 50000) },
  { text: 'If the sum of outgoing payments of this account in the 30 minutes before this one, not counting this one, is 80000 Taka or more' + HOLD_ATO,
    expected: ato('f.out_sum_30m', 'gte', 80000) },
  { text: 'If the combined amount of the account\'s outgoing payments in the 30 minutes before this one is at least 80000 Taka' + HOLD_ATO,
    expected: ato('f.out_sum_30m', 'gte', 80000) },
  { text: 'If the total amount of outgoing payments of the same account in the 60 minutes before this one is more than 150000 Taka' + HOLD_ATO,
    expected: ato('f.out_sum_60m', 'gt', 150000) },
  { text: 'If the sum of amounts over outgoing payments of the same account in the 90 minutes before this one is 200000 Taka or more' + HOLD_ATO,
    expected: ato('f.out_sum_90m', 'gte', 200000) },
  { text: 'If the total amount of transfers from this account to payees they have never paid before in the 90 minutes before this one is more than 40000 Taka' + HOLD_SCAM,
    expected: scam('f.out_new_sum_90m', 'gt', 40000) },
  { text: 'If the account\'s transfers to new payees in the 90 minutes before this one add up to more than 40000 Taka' + HOLD_SCAM,
    expected: scam('f.out_new_sum_90m', 'gt', 40000) },
  { text: 'If the total amount over transfers or logins of the same customer in the 60 minutes before this one is more than 100000 Taka' + HOLD_ATO,
    expected: ato('f.cust_amt_60m', 'gt', 100000) },
  { text: 'If the sum of amounts over the customer\'s transfers or logins in the 60 minutes before this one is at least 100000 Taka' + HOLD_ATO,
    expected: ato('f.cust_amt_60m', 'gte', 100000) },
  { text: 'If the largest MFS cash-out of this account in the 45 minutes before this one is 20000 Taka or more' + HOLD_MULE,
    expected: mule('f.cash_max_45m', 'gte', 20000) },
  { text: 'If the biggest amount among the account\'s cash-outs in the last 45 minutes is more than 20000 Taka' + HOLD_MULE,
    expected: mule('f.cash_max_45m', 'gt', 20000) },
  { text: 'If the largest card payment of this card in the 30 minutes before this one is more than 3000 Taka' + DECLINE_CT,
    expected: ct('f.card_max_30m', 'gt', 3000) },
  { text: 'If the highest amount among card payments of the same card in the 30 minutes before this one, not counting this one, is 3000 or more' + DECLINE_CT,
    expected: ct('f.card_max_30m', 'gte', 3000) },
  { text: 'If the number of different sending accounts among transfers to this payee in the 30 minutes before this one, including this one, is 4 or more' + HOLD_MULE,
    expected: mule('f.cp_senders_30m', 'gte', 4) },
  { text: 'If at least 4 distinct accounts sent transfers to the same payee in the last 30 minutes, counting this one' + HOLD_MULE,
    expected: mule('f.cp_senders_30m', 'gte', 4) },
  { text: 'If the number of different sending accounts among transfers to this payee in the 15 minutes before this one, including this one, is more than 2' + HOLD_MULE,
    expected: mule('f.senders_15m', 'gt', 2) },
  { text: 'If 3 or more different senders made transfers to this payee in the last 15 minutes, this one included' + HOLD_MULE,
    expected: mule('f.senders_15m', 'gte', 3) },
  { text: 'If the number of different devices among the logins of the same customer in the 60 minutes before this one is 3 or more' + HOLD_ATO,
    expected: ato('f.devices_60m', 'gte', 3) },
  { text: 'If the customer logged in from more than 2 different devices in the past 60 minutes' + HOLD_ATO,
    expected: ato('f.devices_60m', 'gt', 2) },

  // ---------- minutes since / last value ----------
  { text: 'If the customer changed their device 15 minutes ago or less' + HOLD_ATO,
    expected: ato('f.mins_since_device_change', 'lte', 15) },
  { text: 'If the number of minutes since the customer\'s latest device change is less than 30' + HOLD_ATO,
    expected: ato('f.mins_since_device_change', 'lt', 30) },
  { text: 'If the minutes since the customer\'s latest failed login is less than 10' + HOLD_ATO,
    expected: ato('f.mins_since_fail', 'lt', 10) },
  { text: 'If the customer last failed to log in 5 minutes ago or less' + HOLD_ATO,
    expected: ato('f.mins_since_fail', 'lte', 5) },
  { text: 'If the minutes since the customer\'s last successful login is less than 2' + HOLD_ATO,
    expected: ato('f.mins_since_login', 'lt', 2) },
  { text: 'If the customer logged in successfully 3 minutes ago or less' + HOLD_ATO,
    expected: ato('f.mins_since_login', 'lte', 3) },
  { text: 'If the minutes since the account\'s latest outgoing payment is more than 1440' + HOLD_ATO,
    expected: ato('f.mins_since_out', 'gt', 1440) },
  { text: 'If the last outgoing payment from this account was 600 minutes ago or more' + HOLD_ATO,
    expected: ato('f.mins_since_out', 'gte', 600) },
  { text: 'If the memo of the account\'s latest earlier transfer contains any of these, ignoring case: "gift"' + HOLD_SCAM,
    expected: scam('f.last_memo', 'contains_any', ['gift']) },
  { text: 'If the memo on the previous transfer from this account is "rent"' + HOLD_SCAM,
    expected: scam('f.last_memo', 'eq', 'rent') },
  { text: 'If the memo of the latest earlier transfer or MFS cash-out of the same account is "urgent"' + HOLD_SCAM,
    expected: scam('f.last_out_memo', 'eq', 'urgent') },
  { text: 'If the memo of the account\'s previous transfer or cash-out contains any of these, ignoring case: "help", "police"' + HOLD_SCAM,
    expected: scam('f.last_out_memo', 'contains_any', ['help', 'police']) },
  { text: 'If the new device id of the customer\'s latest device change is "DEV-999"' + HOLD_ATO,
    expected: ato('f.new_device', 'eq', 'DEV-999') },
  { text: 'If the new device of the latest device change of the same customer is one of "DEV-1", "DEV-2"' + HOLD_ATO,
    expected: ato('f.new_device', 'in', ['DEV-1', 'DEV-2']) },

  // ---------- built-in facts ----------
  { text: 'If the available balance is less than 1000 Taka' + HOLD_ATO,
    expected: ato('account.balance', 'lt', 1000) },
  { text: 'If what the customer could still spend from the account just before this event is less than 500 Taka' + HOLD_ATO,
    expected: ato('account.balance', 'lt', 500) },
  { text: 'If the number of days since the customer first paid this payee is less than 3' + HOLD_SCAM,
    expected: scam('counterparty.first_seen_days', 'lt', 3) },
  { text: 'If the customer first paid this payee 2 days ago or less' + HOLD_SCAM,
    expected: scam('counterparty.first_seen_days', 'lte', 2) },
  { text: 'If the minutes since the customer last added this payee as a beneficiary is less than 30' + HOLD_SCAM,
    expected: scam('counterparty.mins_since_beneficiary_add', 'lt', 30) },
  { text: 'If the customer added this payee as a beneficiary 10 minutes ago or less' + HOLD_SCAM,
    expected: scam('counterparty.mins_since_beneficiary_add', 'lte', 10) },
  { text: 'If the amount as a percentage of the customer\'s average monthly outgoing amount is more than 300' + HOLD_SCAM,
    expected: scam('txn.amount_pct_of_monthly_avg', 'gt', 300) },
  { text: 'If the amount is more than 300 percent of the customer\'s average monthly outgoing amount' + HOLD_SCAM,
    expected: scam('txn.amount_pct_of_monthly_avg', 'gt', 300) },
  { text: 'If whether the event was made at home is false' + HOLD_ATO,
    expected: ato('txn.geo_is_home', 'eq', false) },
  { text: 'If the transaction did not happen in the customer\'s home city or district' + HOLD_ATO,
    expected: ato('txn.geo_is_home', 'eq', false) },

  // ---------- regressions found by the teammates' corpus (were WRONG, now must stay right) ----------
  // A Taka value with a window and no measure word is a sum, never a count.
  { text: 'If the account has already sent at least 20000 Taka in outgoing payments in the 15 minutes before this one' + HOLD_MULE,
    expected: mule('f.out_sum_15m', 'gte', 20000) },
  // "true"/"false" never goes on a text field such as event.customer.home_geo.
  { text: 'If whether it is made in the customer\'s home city or district is false' + HOLD_ATO,
    expected: ato('txn.geo_is_home', 'eq', false) },
  // Outcome wording: "hold" as the condition verb is not a decision; stop/continue as its own sentence.
  { text: 'Decline it as card testing when all of these hold: the amount is at least 3000 Taka; the merchant\'s country is something other than "BD". Don\'t check any further rules.',
    expected: out('DECLINE', 'CARD_TESTING', false, true, { all: [
      leaf('event.amount', 'gte', 3000), leaf('event.merchant.country', 'neq', 'BD')] }) },
  { text: 'Two things: the amount is more than 9000 Taka, and the payee is new. If both hold, hold it for the analysts as mule activity and keep checking the rest.',
    expected: out('HOLD', 'MULE_ACTIVITY', false, false, { all: [
      leaf('event.amount', 'gt', 9000), leaf('counterparty.is_new', 'eq', true)] }) },
  { text: 'When the amount is 20000 Taka or more, hold it as a dormant reactivation. After that, don\'t check any further rules.',
    expected: out('HOLD', 'DORMANT_REACTIVATION', false, true, leaf('event.amount', 'gte', 20000)) },
  { text: 'If the amount is less than 100 Taka, approve it with no fraud reason. Keep checking the rest after that.',
    expected: out('APPROVE', 'NONE', false, false, leaf('event.amount', 'lt', 100)) },
  { text: 'Two things together mean we decline it as mule activity and keep checking the rest: the amount is at least 70000 Taka, and it\'s sent by RTGS.',
    expected: out('DECLINE', 'MULE_ACTIVITY', false, false, { all: [
      leaf('event.amount', 'gte', 70000), leaf('event.rail', 'eq', 'RTGS')] }) },
  // An either/or arm never swallows a following ", and ..." list.
  { text: 'If either the amount is more than 5000 Taka or it\'s sent by NPSB, and the payee is new, and the customer is a student customer' + HOLD_SCAM,
    expected: out('HOLD', 'SOCIAL_ENGINEERING_SCAM', false, false, { all: [
      { any: [leaf('event.amount', 'gt', 5000), leaf('event.rail', 'eq', 'NPSB')] },
      leaf('counterparty.is_new', 'eq', true), leaf('event.customer.segment', 'eq', 'STUDENT')] }) },
];
