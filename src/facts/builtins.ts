/**
 * Owner: Member 3 (Facts).
 * Built-in facts. Spec: RL 1.5 item 2, RL 2 "Built-in facts".
 *
 * TODO (Member 3): implement each, returning undefined (missing) when it does not apply:
 *  - account.balance                       available balance of account_id just BEFORE this event (money-out only)
 *  - txn.hour                              dhakaHour(ts) (money-out only)
 *  - txn.geo_is_home                       geo === customer.home_geo (money-out events that carry geo)
 *  - txn.amount_pct_of_monthly_avg         floor(amount * 100 / max(1, avg_monthly_out)) (money-out only)
 *  - counterparty.is_new                   first_seen === null (TRANSFER only)
 *  - counterparty.first_seen_days          Dhaka calendar days from first_seen to ts; missing if null (TRANSFER only)
 *  - counterparty.confirmed_fraud          bank.fraudPayees has counterparty.account_id (TRANSFER only)
 *  - counterparty.mins_since_beneficiary_add  whole minutes since this customer's latest BENEFICIARY_ADD
 *                                          of this payee; missing if never (TRANSFER only)
 */
import type { BankEvent, BankState, FactValue } from '../contract/types.js';

export function computeBuiltin(keyword: string, event: BankEvent, bank: BankState): FactValue {
  switch (keyword) {
    // TODO (Member 3): one case per built-in fact.
    default:
      void event;
      void bank;
      return undefined; // Not in the keyword table -> missing.
  }
}
