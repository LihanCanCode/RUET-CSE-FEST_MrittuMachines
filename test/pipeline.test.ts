/** Owner: Member 4 (Engine & Ledger). */
import { describe, it } from 'vitest';

describe('pipeline', () => {
  it.todo('money in credits even a frozen account, APPROVE ["NONE"]');
  it.todo('frozen account money-out is DECLINE ["ACCOUNT_FROZEN"]');
  it.todo('insufficient funds is DECLINE ["INSUFFICIENT_FUNDS"]');
  it.todo('HOLD reserves the amount; FRAUD verdict releases, LEGIT captures');
  it.todo('HOLD over hourly capacity becomes APPROVE ["HOLD_CAPACITY_EXCEEDED"]');
  it.todo('DECLINE with freeze adds FREEZE action and freezes the account');
  it.todo('FRAUD verdict on a TRANSFER marks the payee as confirmed fraud');
});
