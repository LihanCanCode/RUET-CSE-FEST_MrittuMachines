/**
 * Owner: Member 1 (Gateway).
 * Request validation -> 400 errors. Spec: PS 7, PS 8.4.
 *
 * TODO (Member 1):
 *  - MISSING_FIELD: envelope + REQUIRED_FIELDS[type] absent or null (memo is optional)
 *  - INVALID_FIELD: wrong types, non-integer / non-positive amount, unknown rail / entry_mode /
 *    verdict, malformed ts / received_at (use parseTs), bad nested blocks (customer, counterparty, config...)
 *  - UNKNOWN_TYPE, UNKNOWN_SESSION
 *  - UNKNOWN_ACCOUNT: money event account_id not in config.accounts, or INTERNAL counterparty not in it
 *  - Decide the check ORDER (each invalid test event has exactly one problem, but be consistent).
 */
import type { BankEvent, ErrorCode, EventType } from '../contract/types.js';
import { EVENT_TYPES } from '../contract/constants.js';
import type { Session } from './sessionStore.js';

export type ValidationResult =
  | { ok: true; event: BankEvent }
  | { ok: false; status: 400; error: ErrorCode };

export function validateEvent(
  raw: Record<string, unknown>,
  findSession: (id: string) => Session | undefined,
): ValidationResult {
  const type = raw.type;
  if (typeof type !== 'string' || !EVENT_TYPES.includes(type as EventType)) {
    return { ok: false, status: 400, error: 'UNKNOWN_TYPE' };
  }
  if (typeof raw.session_id !== 'string' || typeof raw.seq !== 'number') {
    return { ok: false, status: 400, error: 'MISSING_FIELD' };
  }
  if (type !== 'SESSION_START' && !findSession(raw.session_id)) {
    return { ok: false, status: 400, error: 'UNKNOWN_SESSION' };
  }
  // TODO (Member 1): full field validation per the list above.
  return { ok: true, event: raw as unknown as BankEvent };
}
