/**
 * Owner: Member 2 (Rules).
 * Stage 5 data: every feature described by its properties (RL 2 "Features").
 * The parser extracts the same properties from a fact phrase and needs EXACTLY ONE match.
 */

export type Measure = 'count' | 'sum' | 'max' | 'distinct' | 'minsSince' | 'last';
export type Kinds =
  | 'OUT' | 'TRANSFER' | 'CASHOUT' | 'CARD' | 'BILL' | 'LOGIN' | 'LOGIN_FAIL' | 'LOGIN_OK'
  | 'TRANSFER|LOGIN' | 'TRANSFER|CASHOUT' | 'SIMSWAP' | 'RESET' | 'DEVCHANGE';
export type Key = 'account' | 'customer' | 'card' | 'device' | 'payee';
export type Filter = 'none' | 'small' | 'big' | 'newPayee';
/** For distinct counts: what is counted. For `last`: which field is read. */
export type Target = 'agent' | 'account' | 'customer' | 'device' | 'memo' | 'method' | 'newDevice' | 'none';

export interface FeatureSpec {
  keyword: string;
  measure: Measure;
  kinds: Kinds;
  key: Key;
  window: number | null;
  current: boolean;
  filter: Filter;
  target: Target;
}

function f(keyword: string, measure: Measure, kinds: Kinds, key: Key, window: number | null,
  current = false, filter: Filter = 'none', target: Target = 'none'): FeatureSpec {
  return { keyword, measure, kinds, key, window, current, filter, target };
}

export const FEATURE_SPECS: readonly FeatureSpec[] = [
  f('f.agents_90m', 'distinct', 'CASHOUT', 'account', 90, true, 'none', 'agent'),
  f('f.bills_20m', 'count', 'BILL', 'account', 20),
  f('f.card_30m', 'count', 'CARD', 'card', 30),
  f('f.card_cnt_5m', 'count', 'CARD', 'card', 5),
  f('f.card_count_10m', 'count', 'CARD', 'card', 10),
  f('f.card_max_120m', 'max', 'CARD', 'card', 120, true),
  f('f.card_max_30m', 'max', 'CARD', 'card', 30),
  f('f.card_txn_15m', 'count', 'CARD', 'card', 15),
  f('f.cash_count_60m', 'count', 'CASHOUT', 'customer', 60),
  f('f.cash_max_45m', 'max', 'CASHOUT', 'account', 45),
  f('f.cashouts_10m', 'count', 'CASHOUT', 'account', 10),
  f('f.cp_senders_30m', 'distinct', 'TRANSFER', 'payee', 30, true, 'none', 'account'),
  f('f.cust_amt_60m', 'sum', 'TRANSFER|LOGIN', 'customer', 60),
  f('f.dev_big_60m', 'count', 'TRANSFER|CASHOUT', 'device', 60, false, 'big'),
  f('f.dev_fail_30m', 'count', 'LOGIN_FAIL', 'device', 30),
  f('f.dev_people_60m', 'distinct', 'TRANSFER|LOGIN', 'device', 60, false, 'none', 'customer'),
  f('f.devices_60m', 'distinct', 'LOGIN', 'customer', 60, false, 'none', 'device'),
  f('f.failed_25m', 'count', 'LOGIN_FAIL', 'customer', 25),
  f('f.failed_logins_20m', 'count', 'LOGIN_FAIL', 'customer', 20),
  f('f.failed_logins_30m', 'count', 'LOGIN_FAIL', 'customer', 30),
  f('f.failed_logins_45m', 'count', 'LOGIN_FAIL', 'customer', 45),
  f('f.failed_logins_60m', 'count', 'LOGIN_FAIL', 'customer', 60),
  f('f.last_memo', 'last', 'TRANSFER', 'account', null, false, 'none', 'memo'),
  f('f.last_out_memo', 'last', 'TRANSFER|CASHOUT', 'account', null, false, 'none', 'memo'),
  f('f.last_reset_method', 'last', 'RESET', 'customer', null, false, 'none', 'method'),
  f('f.mins_since_device_change', 'minsSince', 'DEVCHANGE', 'customer', null),
  f('f.mins_since_fail', 'minsSince', 'LOGIN_FAIL', 'customer', null),
  f('f.mins_since_login', 'minsSince', 'LOGIN_OK', 'customer', null),
  f('f.mins_since_out', 'minsSince', 'OUT', 'account', null),
  f('f.mins_since_reset', 'minsSince', 'RESET', 'customer', null),
  f('f.mins_since_sim_swap', 'minsSince', 'SIMSWAP', 'customer', null),
  f('f.new_device', 'last', 'DEVCHANGE', 'customer', null, false, 'none', 'newDevice'),
  f('f.out_cnt_60m', 'count', 'OUT', 'account', 60),
  f('f.out_count_10m', 'count', 'OUT', 'account', 10),
  f('f.out_count_15m', 'count', 'OUT', 'account', 15),
  f('f.out_count_20m', 'count', 'OUT', 'account', 20),
  f('f.out_count_25m', 'count', 'OUT', 'account', 25),
  f('f.out_count_30m', 'count', 'OUT', 'account', 30),
  f('f.out_new_sum_90m', 'sum', 'TRANSFER', 'account', 90, false, 'newPayee'),
  f('f.out_sum_30m_inc', 'sum', 'OUT', 'account', 30, true),
  f('f.out_sum_15m', 'sum', 'OUT', 'account', 15),
  f('f.out_sum_30m', 'sum', 'OUT', 'account', 30),
  f('f.out_sum_60m', 'sum', 'OUT', 'account', 60),
  f('f.out_sum_90m', 'sum', 'OUT', 'account', 90),
  f('f.payers_60m', 'distinct', 'TRANSFER', 'payee', 60, false, 'none', 'account'),
  f('f.senders_15m', 'distinct', 'TRANSFER', 'payee', 15, true, 'none', 'account'),
  f('f.senders_to_cp_60m', 'distinct', 'TRANSFER', 'payee', 60, true, 'none', 'account'),
  f('f.small_card_10m', 'count', 'CARD', 'card', 10, false, 'small'),
  f('f.tr_max_60m', 'max', 'TRANSFER', 'account', 60),
];

/**
 * Name for a known family with a window the table does not define (reads as missing, RL 1.6 item 5).
 * The family is taken from a same-property spec whose name has a window number.
 */
export function familyName(spec: FeatureSpec, window: number): string {
  const generic = FEATURE_SPECS.find(
    (s) => s.measure === spec.measure && s.kinds === spec.kinds && s.key === spec.key &&
      s.filter === spec.filter && s.target === spec.target && /_\d+m$/.test(s.keyword) &&
      s.keyword.replace(/\d+/, '') === spec.keyword.replace(/\d+/, ''),
  ) ?? spec;
  return generic.keyword.replace(/\d+/, String(window));
}

// ---------- Event fields and built-in facts: exact phrases after filler removal ----------

/** Phrase (filler words removed, spaces normalised) -> keyword. */
export const DIRECT_FACTS: Readonly<Record<string, string>> = {
  'amount': 'event.amount',
  'transfer amount': 'event.amount',
  'payment amount': 'event.amount',
  'amount of transfer': 'event.amount',
  'amount of payment': 'event.amount',
  'memo': 'event.memo',
  'transfer memo': 'event.memo',
  'rail': 'event.rail',
  'transfer rail': 'event.rail',
  'geo': 'event.geo',
  'location': 'event.geo',
  'place where event was made': 'event.geo',
  'where event was made': 'event.geo',
  'home geo': 'event.customer.home_geo',
  'usual city or district': 'event.customer.home_geo',
  'home city or district': 'event.customer.home_geo',
  'segment': 'event.customer.segment',
  'age band': 'event.customer.age_band',
  'average monthly outgoing amount': 'event.customer.avg_monthly_out',
  'days since account was opened': 'event.customer.account_age_days',
  'number of days since account was opened': 'event.customer.account_age_days',
  'account age in days': 'event.customer.account_age_days',
  'days since last active': 'event.customer.last_active_days',
  'number of days since last active': 'event.customer.last_active_days',
  'days since was last active': 'event.customer.last_active_days',
  'number of days since was last active': 'event.customer.last_active_days',
  "payee name": 'event.counterparty.name',
  "payee's name": 'event.counterparty.name',
  "payee bank": 'event.counterparty.bank',
  "payee's bank": 'event.counterparty.bank',
  "payee account": 'event.counterparty.account_id',
  "payee's account": 'event.counterparty.account_id',
  'merchant category': 'event.merchant.category',
  "merchant's category": 'event.merchant.category',
  'what merchant sells': 'event.merchant.category',
  'merchant country': 'event.merchant.country',
  "merchant's country": 'event.merchant.country',
  'merchant': 'event.merchant.id',
  'entry mode': 'event.entry_mode',
  'biller category': 'event.biller_category',
  'kind of bill': 'event.biller_category',
  'bill category': 'event.biller_category',
  'salary source': 'event.source',
  'source of salary': 'event.source',
  'who paid salary': 'event.source',
  'source country': 'event.source_country',
  'country remittance came from': 'event.source_country',
  'remittance source country': 'event.source_country',
  'agent': 'event.agent_id',
  'mfs agent': 'event.agent_id',
  'device used': 'event.device_id',
  'device': 'event.device_id',
  'card used': 'event.card_id',
  'card': 'event.card_id',
  'reset method': 'event.method',
  'password reset method': 'event.method',
  'how password was reset': 'event.method',
  'verdict': 'event.verdict',
  'event type': 'event.type',
  'type of event': 'event.type',
  'payee is new': 'counterparty.is_new',
  'whether payee is new': 'counterparty.is_new',
  'whether this is transfer to payee never paid before': 'counterparty.is_new',
  'payee is confirmed fraudster': 'counterparty.confirmed_fraud',
  'whether payee is confirmed fraudster': 'counterparty.confirmed_fraud',
  'whether geo is home': 'txn.geo_is_home',
  'whether event was made at home': 'txn.geo_is_home',
  "whether it is made in customer's home city or district": 'txn.geo_is_home',
  "whether event is in customer's home geo": 'txn.geo_is_home',
  'event geo is home geo': 'txn.geo_is_home',
  'whether login worked': 'event.success',
  'whether login succeeded': 'event.success',
  'balance': 'account.balance',
  'available balance': 'account.balance',
  'what could still spend': 'account.balance',
  'what could still spend from': 'account.balance',
  'hour': 'txn.hour',
  'hour of day': 'txn.hour',
  'hour on dhaka clock': 'txn.hour',
  'hour clock in dhaka showed': 'txn.hour',
  'amount as percent of average monthly outgoing amount': 'txn.amount_pct_of_monthly_avg',
  'amount as percentage of average monthly outgoing amount': 'txn.amount_pct_of_monthly_avg',
  'days since first paid payee': 'counterparty.first_seen_days',
  'number of days since first paid payee': 'counterparty.first_seen_days',
  'days ago first paid payee': 'counterparty.first_seen_days',
  'first paid payee days ago': 'counterparty.first_seen_days',
  'added payee as beneficiary minutes ago': 'counterparty.mins_since_beneficiary_add',
  'last added payee as beneficiary minutes ago': 'counterparty.mins_since_beneficiary_add',
  'minutes since added payee as beneficiary': 'counterparty.mins_since_beneficiary_add',
  'minutes since last added payee as beneficiary': 'counterparty.mins_since_beneficiary_add',
  'minutes since saved payee as beneficiary': 'counterparty.mins_since_beneficiary_add',
};

/** Words with no meaning for fact matching. Never put meaning-bearing words here (not, never, new, same, numbers). */
export const FILLER = new Set([
  'the', 'a', 'an', 'this', 'that', 'these', 'those', 'of', 'in', 'on', 'at', 'by', 'to', 'for', 'from',
  'with', 'has', 'have', 'had', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'it', 'its', "it's",
  'they', 'their', 'them', 'customer', "customer's", 'customers', 'account', "account's", 'already',
  'so', 'far', 'tonight', 'there', 'event', 'one', 'did', 'does', 'do', 'ever', 'just', 'which', 'who',
  'whose', 's', "'s", 'earlier', 'previous', 'prior', 'before', 'made', 'make', 'makes', 'sent', 'send',
  'times', 'time', 'number', 'how', 'many', 'count', 'current', 'own', 'its', 'he', 'she', 'his', 'her',
  'during', 'within', 'over', 'last', 'latest', 'most', 'recent', 'taka', 'tk', 'night',
  'among', 'across', 'per', 'into', 'any', 'all', 'there', 'happened', 'when', 'value',
  // Motion verbs ("transfers from 3 accounts went to the same payee") carry no keyword property.
  'went', 'go', 'goes', 'gone', 'came', 'come', 'reached', 'arrived', 'received',
  // "N days ago, counted on a calendar in Dhaka" restates how days are counted (RL keyword table).
  'counted', 'calendar', 'dhaka',
]);
