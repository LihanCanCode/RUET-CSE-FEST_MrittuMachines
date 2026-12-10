/**
 * Owner: Member 3 (Facts).
 * The keyword catalog: every keyword a compiled rule may read, with its type and the spec's own meaning.
 * Spec: RL 2 "Event fields", "Built-in facts", "Features" (meaning text verbatim, line breaks and
 * hyphenation removed). For Member 2: the parser's phrase list and the LLM prompt (TEAM_PLAN §5.1).
 *
 * Data only. The rows written with {N} in RL 2 are expanded into one entry per listed window, with N
 * filled in and the sentence "N is ...; no other window is defined." dropped.
 * test/facts-catalog.test.ts checks this file against BUILTIN_FACTS, FEATURES and FEATURE_SPECS.
 */

/** The JSON type a keyword's value has when it is present. */
export type FactType = 'integer' | 'boolean' | 'string';

export interface KeywordInfo {
  /** e.g. 'f.failed_logins_45m', 'counterparty.is_new', 'event.amount'. */
  keyword: string;
  kind: 'builtin' | 'feature' | 'event';
  type: FactType;
  /** RL 2 meaning text, verbatim. */
  meaning: string;
  /** Short note on which events carry a value; on all others the keyword is missing. */
  appliesTo: string;
}

// ---------- Event fields (RL 2 "Event fields": read from the current event; absent -> missing) ----------

const MONEY_EVENTS = 'money events (TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY, SALARY_CREDIT, REMITTANCE_IN)';
const CUSTOMER_EVENTS = 'every event except ANALYST_VERDICT';

const event = (keyword: string, type: FactType, meaning: string, appliesTo: string): KeywordInfo => ({
  keyword, kind: 'event', type, meaning, appliesTo,
});

const EVENT_FIELDS: readonly KeywordInfo[] = [
  event('event.type', 'string', 'The event type, one of the event types above.', 'every event'),
  event('event.amount', 'integer', 'The amount in whole Taka (money events).', MONEY_EVENTS),
  event('event.account_id', 'string', 'The customer’s own account at the bank (money events).', MONEY_EVENTS),
  event('event.customer.id', 'string', 'The customer.', CUSTOMER_EVENTS),
  event('event.customer.segment', 'string',
    'The customer’s segment: STUDENT, SALARIED, BUSINESS, ELDERLY, EXPAT_FAMILY or GENERAL.', CUSTOMER_EVENTS),
  event('event.customer.age_band', 'string',
    'The customer’s age band: 18-25, 26-35, 36-45, 46-59 or 60+.', CUSTOMER_EVENTS),
  event('event.customer.account_age_days', 'integer', 'Days since the customer’s account was opened.', CUSTOMER_EVENTS),
  event('event.customer.last_active_days', 'integer',
    'Days since the customer was last active before tonight.', CUSTOMER_EVENTS),
  event('event.customer.avg_monthly_out', 'integer',
    'The customer’s average monthly outgoing amount in Taka.', CUSTOMER_EVENTS),
  event('event.customer.home_geo', 'string', 'The customer’s usual city or district.', CUSTOMER_EVENTS),
  event('event.geo', 'string', 'Where this event was made (transfer, MFS cash-out, login).',
    'TRANSFER, MFS_CASHOUT, LOGIN'),
  event('event.device_id', 'string', 'The device used (transfer, login, password reset).',
    'TRANSFER, LOGIN, PASSWORD_RESET'),
  event('event.rail', 'string', 'The transfer rail: NPSB, BEFTN, RTGS or INTERNAL.', 'TRANSFER'),
  event('event.memo', 'string',
    'Free text the customer wrote on a transfer or MFS cash-out; may be absent or null.',
    'TRANSFER, MFS_CASHOUT; may be absent or null'),
  event('event.counterparty.account_id', 'string', 'The payee’s account (transfer).', 'TRANSFER'),
  event('event.counterparty.bank', 'string', 'The payee’s bank (transfer).', 'TRANSFER'),
  event('event.counterparty.name', 'string', 'The payee’s name (transfer).', 'TRANSFER'),
  event('event.counterparty.first_seen', 'string',
    'The date this customer first paid this payee, or null if never (transfer).',
    'TRANSFER; a YYYY-MM-DD date string, or null (missing) if never paid'),
  event('event.agent_id', 'string', 'The MFS agent who paid the cash out.', 'MFS_CASHOUT'),
  event('event.card_id', 'string', 'The card used (card payment).', 'CARD_TXN'),
  event('event.merchant.id', 'string', 'The merchant (card payment).', 'CARD_TXN'),
  event('event.merchant.category', 'string', 'What the merchant sells, e.g. GROCERY (card payment).', 'CARD_TXN'),
  event('event.merchant.country', 'string', 'The merchant’s country, e.g. BD (card payment).', 'CARD_TXN'),
  event('event.entry_mode', 'string', 'How the card was used: ONLINE or POS.', 'CARD_TXN'),
  event('event.biller_category', 'string', 'What kind of bill, e.g. ELECTRICITY (bill payment).', 'BILL_PAY'),
  event('event.source', 'string', 'Who paid the salary (salary credit).', 'SALARY_CREDIT'),
  event('event.source_country', 'string', 'Where the remittance came from (incoming remittance).', 'REMITTANCE_IN'),
  event('event.success', 'boolean', 'Whether the login worked (login).', 'LOGIN'),
  event('event.old_device_id', 'string', 'The device before the change (device change).', 'DEVICE_CHANGE'),
  event('event.new_device_id', 'string', 'The device after the change (device change).', 'DEVICE_CHANGE'),
  event('event.method', 'string',
    'How the password was reset, e.g. SMS_OTP or CALL_CENTER (password reset).', 'PASSWORD_RESET'),
  event('event.beneficiary.account_id', 'string', 'The account saved as a payee (beneficiary add).', 'BENEFICIARY_ADD'),
  event('event.beneficiary.bank', 'string', 'The saved payee’s bank (beneficiary add).', 'BENEFICIARY_ADD'),
  event('event.beneficiary.name', 'string', 'The saved payee’s name (beneficiary add).', 'BENEFICIARY_ADD'),
  event('event.ref_seq', 'integer',
    'The seq of the earlier event the verdict is about (analyst verdict).', 'ANALYST_VERDICT'),
  event('event.verdict', 'string', 'FRAUD or LEGIT (analyst verdict).', 'ANALYST_VERDICT'),
];

// ---------- Built-in facts (RL 2 "Built-in facts") ----------

const MONEY_OUT = 'money-out events (TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY)';
const TRANSFER_ONLY = 'TRANSFER only';

const builtin = (keyword: string, type: FactType, meaning: string, appliesTo: string): KeywordInfo => ({
  keyword, kind: 'builtin', type, meaning, appliesTo,
});

const BUILTINS: readonly KeywordInfo[] = [
  builtin('account.balance', 'integer',
    'What the customer could still spend from account_id just before this event. Money-out events only.', MONEY_OUT),
  builtin('txn.hour', 'integer',
    'The hour a clock in Dhaka showed when the event happened, 0-23. Money-out events only.', MONEY_OUT),
  builtin('txn.geo_is_home', 'boolean',
    'Whether geo is exactly customer.home_geo. Money-out events that carry a geo; missing on the others.',
    'money-out events that carry a geo (TRANSFER, MFS_CASHOUT)'),
  builtin('txn.amount_pct_of_monthly_avg', 'integer',
    'floor(amount x 100 / max(1, avg_monthly_out)). Money-out events only.', MONEY_OUT),
  builtin('counterparty.is_new', 'boolean',
    'Whether this is a transfer to a payee this customer has never paid before: first_seen is null. '
    + 'Transfers only; missing on every other event.', TRANSFER_ONLY),
  builtin('counterparty.first_seen_days', 'integer',
    'How many days ago, counted on a calendar in Dhaka, the customer first paid this payee. '
    + 'Missing if first_seen is null. Transfers only.', TRANSFER_ONLY),
  builtin('counterparty.confirmed_fraud', 'boolean',
    'Whether the bank’s analysts have confirmed this payee as a fraudster '
    + '(a FRAUD verdict on an earlier transfer to it). Transfers only.', TRANSFER_ONLY),
  builtin('counterparty.mins_since_beneficiary_add', 'integer',
    'Full minutes that had passed, when this event happened, since this customer last added this payee '
    + 'as a beneficiary (beneficiary.account_id equal to counterparty.account_id). Missing if never. Transfers only.',
    TRANSFER_ONLY),
];

// ---------- Features (RL 2 "Features") ----------

const FROM_HISTORY = 'money-out events (computed from history)';

const feature = (keyword: string, type: FactType, meaning: string): KeywordInfo => ({
  keyword, kind: 'feature', type, meaning, appliesTo: FROM_HISTORY,
});

/** One integer feature per window for an RL 2 row written with {N}; `{N}` in both strings becomes the window. */
const perWindow = (keyword: string, meaning: string, windows: readonly number[]): KeywordInfo[] =>
  windows.map((n) => feature(keyword.replace('{N}', String(n)), 'integer', meaning.replace('{N}', String(n))));

const NOT_CURRENT = 'The current event does not count.';
const ALSO_CURRENT = 'The current event also counts if it qualifies.';
const BOTH_ENDS = '(both ends of the window included)';
const OUT_TYPES = 'transfers, MFS cash-outs, card payments or bill payments (TRANSFER, MFS_CASHOUT, CARD_TXN, BILL_PAY)';

const FEATURE_ROWS: readonly KeywordInfo[] = [
  feature('f.agents_90m', 'integer',
    'Number of different values of event.agent_id (values of different types differ) among the earlier MFS '
    + `cash-outs (MFS_CASHOUT) of the same account (account_id), whose time is in the 90 minutes before this event ${BOTH_ENDS}. `
    + `${ALSO_CURRENT} 0 if none.`),
  feature('f.bills_20m', 'integer',
    'Number of earlier bill payments (BILL_PAY) of the same account (account_id), whose time is in the '
    + `20 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.card_30m', 'integer',
    'Number of earlier card payments (CARD_TXN) of the same card (card_id), whose time is in the '
    + `30 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.card_cnt_5m', 'integer',
    'Number of earlier card payments (CARD_TXN) of the same card (card_id), whose time is in the '
    + `5 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.card_count_10m', 'integer',
    'Number of earlier card payments (CARD_TXN) of the same card (card_id), whose time is in the '
    + `10 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.card_max_120m', 'integer',
    'Largest event.amount among the earlier card payments (CARD_TXN) of the same card (card_id), whose time is '
    + `in the 120 minutes before this event ${BOTH_ENDS}. ${ALSO_CURRENT} Missing if none.`),
  feature('f.card_max_30m', 'integer',
    'Largest event.amount among the earlier card payments (CARD_TXN) of the same card (card_id), whose time is '
    + `in the 30 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} Missing if none.`),
  feature('f.card_txn_15m', 'integer',
    'Number of earlier card payments (CARD_TXN) of the same card (card_id), whose time is in the '
    + `15 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.cash_count_60m', 'integer',
    'Number of earlier MFS cash-outs (MFS_CASHOUT) of the same customer (customer.id), whose time is in the '
    + `60 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.cash_max_45m', 'integer',
    'Largest event.amount among the earlier MFS cash-outs (MFS_CASHOUT) of the same account (account_id), '
    + `whose time is in the 45 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} Missing if none.`),
  feature('f.cashouts_10m', 'integer',
    'Number of earlier MFS cash-outs (MFS_CASHOUT) of the same account (account_id), whose time is in the '
    + `10 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.cp_senders_30m', 'integer',
    'Number of different values of event.account_id (values of different types differ) among the earlier '
    + 'transfers (TRANSFER) of the same payee account (counterparty.account_id), whose time is in the '
    + `30 minutes before this event ${BOTH_ENDS}. ${ALSO_CURRENT} 0 if none.`),
  feature('f.cust_amt_60m', 'integer',
    'Sum of event.amount over the earlier transfers or logins (TRANSFER, LOGIN) of the same customer '
    + `(customer.id), whose time is in the 60 minutes before this event ${BOTH_ENDS}; events without `
    + `event.amount are skipped. ${NOT_CURRENT} 0 if none.`),
  feature('f.dev_big_60m', 'integer',
    'Number of earlier transfers or MFS cash-outs (TRANSFER, MFS_CASHOUT) of the same device (device_id) '
    + 'whose event.amount is at least 10000, whose time is in the 60 minutes before this event '
    + `${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.dev_fail_30m', 'integer',
    'Number of earlier logins (LOGIN) of the same device (device_id) whose event.success equals false, '
    + `whose time is in the 30 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.dev_people_60m', 'integer',
    'Number of different values of event.customer.id (values of different types differ) among the earlier '
    + 'logins or transfers (LOGIN, TRANSFER) of the same device (device_id), whose time is in the '
    + `60 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.devices_60m', 'integer',
    'Number of different values of event.device_id (values of different types differ) among the earlier '
    + 'logins (LOGIN) of the same customer (customer.id), whose time is in the 60 minutes before this event '
    + `${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.failed_25m', 'integer',
    'Number of earlier logins (LOGIN) of the same customer (customer.id) whose event.success equals false, '
    + `whose time is in the 25 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  ...perWindow('f.failed_logins_{N}m',
    'Number of earlier logins (LOGIN) of the same customer (customer.id) whose event.success equals false, '
    + `whose time is in the {N} minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`,
    [20, 30, 45, 60]),
  feature('f.last_memo', 'string',
    'The event.memo of the latest earlier event among the transfers (TRANSFER) of the same account '
    + '(account_id). Missing if there is none, or if that event has no event.memo.'),
  feature('f.last_out_memo', 'string',
    'The event.memo of the latest earlier event among the transfers or MFS cash-outs (TRANSFER, MFS_CASHOUT) '
    + 'of the same account (account_id). Missing if there is none, or if that event has no event.memo.'),
  feature('f.last_reset_method', 'string',
    'The event.method of the latest earlier event among the password resets (PASSWORD_RESET) of the same '
    + 'customer (customer.id). Missing if there is none, or if that event has no event.method.'),
  feature('f.mins_since_device_change', 'integer',
    'Whole minutes, rounded down, from the latest earlier event among the device changes (DEVICE_CHANGE) '
    + 'of the same customer (customer.id) to this event. Missing if there is none.'),
  feature('f.mins_since_fail', 'integer',
    'Whole minutes, rounded down, from the latest earlier event among the logins (LOGIN) of the same customer '
    + '(customer.id) whose event.success equals false to this event. Missing if there is none.'),
  feature('f.mins_since_login', 'integer',
    'Whole minutes, rounded down, from the latest earlier event among the logins (LOGIN) of the same customer '
    + '(customer.id) whose event.success equals true to this event. Missing if there is none.'),
  feature('f.mins_since_out', 'integer',
    `Whole minutes, rounded down, from the latest earlier event among the ${OUT_TYPES} of the same account `
    + '(account_id) to this event. Missing if there is none.'),
  feature('f.mins_since_reset', 'integer',
    'Whole minutes, rounded down, from the latest earlier event among the password resets (PASSWORD_RESET) '
    + 'of the same customer (customer.id) to this event. Missing if there is none.'),
  feature('f.mins_since_sim_swap', 'integer',
    'Whole minutes, rounded down, from the latest earlier event among the SIM swaps (SIM_SWAP) of the same '
    + 'customer (customer.id) to this event. Missing if there is none.'),
  feature('f.new_device', 'string',
    'The event.new_device_id of the latest earlier event among the device changes (DEVICE_CHANGE) of the same '
    + 'customer (customer.id). Missing if there is none, or if that event has no event.new_device_id.'),
  feature('f.out_cnt_60m', 'integer',
    `Number of earlier ${OUT_TYPES} of the same account (account_id), whose time is in the 60 minutes before `
    + `this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  ...perWindow('f.out_count_{N}m',
    `Number of earlier ${OUT_TYPES} of the same account (account_id), whose time is in the {N} minutes before `
    + `this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`,
    [10, 15, 20, 25, 30]),
  feature('f.out_new_sum_90m', 'integer',
    'Sum of event.amount over the earlier transfers (TRANSFER) of the same account (account_id) whose '
    + 'event.counterparty.first_seen is missing or null, whose time is in the 90 minutes before this event '
    + `${BOTH_ENDS}; events without event.amount are skipped. ${NOT_CURRENT} 0 if none.`),
  feature('f.out_sum_30m_inc', 'integer',
    `Sum of event.amount over the earlier ${OUT_TYPES} of the same account (account_id), whose time is in the `
    + `30 minutes before this event ${BOTH_ENDS}; events without event.amount are skipped. ${ALSO_CURRENT} 0 if none.`),
  ...perWindow('f.out_sum_{N}m',
    `Sum of event.amount over the earlier ${OUT_TYPES} of the same account (account_id), whose time is in the `
    + `{N} minutes before this event ${BOTH_ENDS}; events without event.amount are skipped. ${NOT_CURRENT} 0 if none.`,
    [15, 30, 60, 90]),
  feature('f.payers_60m', 'integer',
    'Number of different values of event.account_id (values of different types differ) among the earlier '
    + 'transfers (TRANSFER) of the same payee account (counterparty.account_id), whose time is in the '
    + `60 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.senders_15m', 'integer',
    'Number of different values of event.account_id (values of different types differ) among the earlier '
    + 'transfers (TRANSFER) of the same payee account (counterparty.account_id), whose time is in the '
    + `15 minutes before this event ${BOTH_ENDS}. ${ALSO_CURRENT} 0 if none.`),
  feature('f.senders_to_cp_60m', 'integer',
    'Number of different values of event.account_id (values of different types differ) among the earlier '
    + 'transfers (TRANSFER) of the same payee account (counterparty.account_id), whose time is in the '
    + `60 minutes before this event ${BOTH_ENDS}. ${ALSO_CURRENT} 0 if none.`),
  feature('f.small_card_10m', 'integer',
    'Number of earlier card payments (CARD_TXN) of the same card (card_id) whose event.amount is at most 100, '
    + `whose time is in the 10 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} 0 if none.`),
  feature('f.tr_max_60m', 'integer',
    'Largest event.amount among the earlier transfers (TRANSFER) of the same account (account_id), whose time '
    + `is in the 60 minutes before this event ${BOTH_ENDS}. ${NOT_CURRENT} Missing if none.`),
];

// ---------- Catalog ----------

/** Built-in facts, then features, then event fields. Every keyword appears once. */
export const KEYWORD_CATALOG: readonly KeywordInfo[] = [...BUILTINS, ...FEATURE_ROWS, ...EVENT_FIELDS];

const BY_KEYWORD: ReadonlyMap<string, KeywordInfo> = new Map(KEYWORD_CATALOG.map((info) => [info.keyword, info]));

/** The catalog entry of a keyword, or undefined if the keyword table does not define it. */
export function describeKeyword(keyword: string): KeywordInfo | undefined {
  return BY_KEYWORD.get(keyword);
}

/** A compact plain-text block (one line per keyword: "keyword (type): meaning") for an LLM prompt or a phrase list. */
export function catalogAsPromptText(): string {
  return KEYWORD_CATALOG.map((info) => `${info.keyword} (${info.type}): ${info.meaning}`).join('\n');
}
