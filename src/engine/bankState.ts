/**
 * Owner: Member 4 (Engine & Ledger).
 * Fresh bank state for a night, from SESSION_START config. Spec: PS 7.7, 10.1.
 */
import type { BankState, SessionConfig } from '../contract/types.js';

export function createBankState(config: SessionConfig): BankState {
  const accounts = Array.isArray(config?.accounts) ? config.accounts : [];
  return {
    config,
    balances: new Map(accounts.map((a) => [a.account_id, a.balance])),
    accountOwner: new Map(accounts.map((a) => [a.account_id, a.customer_id])),
    frozen: new Set(),
    holds: new Map(),
    holdsUsedPerHour: new Map(),
    fraudPayees: new Set(),
    history: [],
    processed: new Map(),
    ruleset: null,
  };
}
