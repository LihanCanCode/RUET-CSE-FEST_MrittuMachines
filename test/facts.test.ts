/** Owner: Member 3 (Facts). */
import { describe, it } from 'vitest';

describe('features', () => {
  it.todo('f.failed_logins_45m counts failed logins in [t-45m, t], not the current event');
  it.todo('f.mins_since_sim_swap is whole minutes rounded down; missing if none');
  it.todo('f.out_count_10m counts the four outgoing types of the same account');
  it.todo('feature is missing when the current event has no value at the key');
});

describe('built-in facts', () => {
  it.todo('counterparty.is_new is true when first_seen is null (TRANSFER only)');
  it.todo('txn.amount_pct_of_monthly_avg uses max(1, avg_monthly_out) and floors');
  it.todo('counterparty.first_seen_days counts Dhaka calendar days');
});
