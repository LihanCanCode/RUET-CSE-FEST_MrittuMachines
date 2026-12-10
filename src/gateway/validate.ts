/**
 * Owner: Member 1 (Gateway).
 * Request validation -> 400 errors. Spec: PS 7, PS 8.4.
 *
 * Every invalid test event has exactly one problem. Checks run in this fixed order (TEAM_PLAN §5),
 * because each one needs the ones before it:
 *   1. type absent / null                                   -> MISSING_FIELD
 *   2. type not a string (wrong JSON type)                   -> INVALID_FIELD
 *      type a string but not one of the event types          -> UNKNOWN_TYPE
 *   3. envelope absent / null (session_id, seq, ts, received_at) -> MISSING_FIELD
 *   4. envelope malformed (seq integer >= 1, timestamps,    -> INVALID_FIELD
 *      received_at earlier than ts: impossible, PS 7.2;
 *      SESSION_START with seq other than 1: impossible, PS 6)
 *   5. session never started (any type but SESSION_START)   -> UNKNOWN_SESSION
 *   6. a field of the type absent / null, at any depth      -> MISSING_FIELD
 *   7. a field of the type malformed, at any depth          -> INVALID_FIELD
 *   8. money account_id / INTERNAL counterparty unknown     -> UNKNOWN_ACCOUNT
 * Fields not listed in the spec are ignored (PS 7.2). memo may be absent or null; first_seen's key is
 * required but its value may be null (PS 7.6).
 */
import type { BankEvent, ErrorCode, EventType } from '../contract/types.js';
import {
  AGE_BANDS,
  ENTRY_MODES,
  EVENT_TYPES,
  MONEY_IN_TYPES,
  MONEY_OUT_TYPES,
  RAILS,
  REQUIRED_FIELDS,
  SEGMENTS,
  VERDICTS,
} from '../contract/constants.js';
import { parseDate, parseTs } from '../contract/time.js';
import type { Session } from './sessionStore.js';

export type ValidationResult =
  | { ok: true; event: BankEvent }
  | { ok: false; status: 400; error: ErrorCode };

// ---------- Field schema ----------

type Kind =
  | { k: 'string' }
  | { k: 'bool' }
  | { k: 'posInt' }
  | { k: 'nonNegInt' }
  | { k: 'ts' }
  | { k: 'date' }
  | { k: 'enum'; values: readonly string[] }
  | { k: 'anyObject' }
  | { k: 'object'; fields: Spec }
  | { k: 'array'; of: Kind };

interface Field {
  kind: Kind;
  /** May be absent or null (memo). */
  optional?: boolean;
  /** Key must be present, value may be null (counterparty.first_seen). */
  nullable?: boolean;
}

type Spec = Record<string, Field>;

const STRING: Field = { kind: { k: 'string' } };
const NON_NEG_INT: Field = { kind: { k: 'nonNegInt' } };

const CUSTOMER: Spec = {
  id: STRING,
  segment: { kind: { k: 'enum', values: SEGMENTS } },
  age_band: { kind: { k: 'enum', values: AGE_BANDS } },
  account_age_days: NON_NEG_INT,
  last_active_days: NON_NEG_INT,
  avg_monthly_out: NON_NEG_INT,
  home_geo: STRING,
};

const COUNTERPARTY: Spec = {
  account_id: STRING,
  bank: STRING,
  name: STRING,
  first_seen: { kind: { k: 'date' }, nullable: true },
};

const BENEFICIARY: Spec = { account_id: STRING, bank: STRING, name: STRING };
const MERCHANT: Spec = { id: STRING, category: STRING, country: STRING };

const ACCOUNT: Spec = { account_id: STRING, customer_id: STRING, balance: NON_NEG_INT };

const CONFIG: Spec = {
  night_start: { kind: { k: 'ts' } },
  night_end: { kind: { k: 'ts' } },
  hold_capacity_per_hour: NON_NEG_INT,
  gap_timeout_ms: NON_NEG_INT,
  accounts: { kind: { k: 'array', of: { k: 'object', fields: ACCOUNT } } },
  // Rulesets from the grader are always well-formed (RL 1.1); rule text is Member 2's job.
  rules: { kind: { k: 'anyObject' } },
};

/** Kind of every type-specific field, by name (a name means the same thing in every type). */
const FIELD_KINDS: Spec = {
  customer: { kind: { k: 'object', fields: CUSTOMER } },
  account_id: STRING,
  amount: { kind: { k: 'posInt' } },
  rail: { kind: { k: 'enum', values: RAILS } },
  device_id: STRING,
  geo: STRING,
  counterparty: { kind: { k: 'object', fields: COUNTERPARTY } },
  merchant: { kind: { k: 'object', fields: MERCHANT } },
  beneficiary: { kind: { k: 'object', fields: BENEFICIARY } },
  card_id: STRING,
  entry_mode: { kind: { k: 'enum', values: ENTRY_MODES } },
  biller_category: STRING,
  source: STRING,
  source_country: STRING,
  agent_id: STRING,
  old_device_id: STRING,
  new_device_id: STRING,
  method: STRING,
  success: { kind: { k: 'bool' } },
  ref_seq: { kind: { k: 'posInt' } },
  verdict: { kind: { k: 'enum', values: VERDICTS } },
  config: { kind: { k: 'object', fields: CONFIG } },
  rules: { kind: { k: 'anyObject' } },
};

const MEMO: Field = { kind: { k: 'string' }, optional: true };

/** Spec of each event type: REQUIRED_FIELDS (contract) plus the optional memo (PS 7.3). */
const TYPE_SPECS = Object.fromEntries(
  EVENT_TYPES.map((type) => {
    const spec: Spec = {};
    for (const name of REQUIRED_FIELDS[type]) {
      const field = FIELD_KINDS[name];
      if (!field) throw new Error(`validate.ts: no kind for field "${name}"`);
      spec[name] = field;
    }
    if (type === 'TRANSFER' || type === 'MFS_CASHOUT') spec.memo = MEMO;
    return [type, spec];
  }),
) as Record<EventType, Spec>;

const ENVELOPE: Spec = {
  session_id: STRING,
  seq: { kind: { k: 'posInt' } },
  ts: { kind: { k: 'ts' } },
  received_at: { kind: { k: 'ts' } },
};

// ---------- Validation ----------

export function validateEvent(
  raw: Record<string, unknown>,
  findSession: (id: string) => Session | undefined,
): ValidationResult {
  const type = raw.type;
  if (type === undefined || type === null) return fail('MISSING_FIELD');
  // PS 7 declares "type": string, and PS 8.4 INVALID_FIELD = "a field has the wrong type": so a non-string
  // type (e.g. 7) is INVALID_FIELD, like every other field. UNKNOWN_TYPE is a string that is not an event type.
  if (typeof type !== 'string') return fail('INVALID_FIELD');
  if (!EVENT_TYPES.includes(type as EventType)) return fail('UNKNOWN_TYPE');
  const eventType = type as EventType;

  if (hasMissing(raw, ENVELOPE)) return fail('MISSING_FIELD');
  if (!allValid(raw, ENVELOPE)) return fail('INVALID_FIELD');
  // PS 7.2: received_at is "never earlier than ts", so an earlier one is an impossible value (PS 8.4).
  // Equal is valid (Night 0 seq 5).
  if ((parseTs(raw.received_at) as number) < (parseTs(raw.ts) as number)) return fail('INVALID_FIELD');
  // PS 6: "seq = 1 is always SESSION_START".
  if (eventType === 'SESSION_START' && raw.seq !== 1) return fail('INVALID_FIELD');

  const session = eventType === 'SESSION_START' ? undefined : findSession(raw.session_id as string);
  if (eventType !== 'SESSION_START' && !session) return fail('UNKNOWN_SESSION');

  const spec = TYPE_SPECS[eventType];
  if (hasMissing(raw, spec)) return fail('MISSING_FIELD');
  if (!allValid(raw, spec)) return fail('INVALID_FIELD');

  if (session && (MONEY_IN_TYPES.has(eventType) || MONEY_OUT_TYPES.has(eventType))) {
    const known = session.bank.accountOwner;
    if (!known.has(raw.account_id as string)) return fail('UNKNOWN_ACCOUNT');
    if (eventType === 'TRANSFER' && raw.rail === 'INTERNAL') {
      const payee = (raw.counterparty as Record<string, unknown>).account_id as string;
      if (!known.has(payee)) return fail('UNKNOWN_ACCOUNT');
    }
  }

  return { ok: true, event: raw as unknown as BankEvent };
}

function fail(error: ErrorCode): ValidationResult {
  return { ok: false, status: 400, error };
}

/** True if a required field is absent or null, at any depth. Malformed parents are left to allValid. */
function hasMissing(obj: Record<string, unknown>, spec: Spec): boolean {
  for (const [name, field] of Object.entries(spec)) {
    const value = obj[name];
    if (value === undefined) {
      if (field.optional) continue;
      return true;
    }
    if (value === null) {
      if (field.optional || field.nullable) continue;
      return true;
    }
    if (kindHasMissing(value, field.kind)) return true;
  }
  return false;
}

function kindHasMissing(value: unknown, kind: Kind): boolean {
  if (kind.k === 'object' && isPlainObject(value)) return hasMissing(value, kind.fields);
  if (kind.k === 'array' && Array.isArray(value)) {
    return value.some((item) => item === null || kindHasMissing(item, kind.of));
  }
  return false;
}

/** True if every present, non-null field has the right type and a possible value. */
function allValid(obj: Record<string, unknown>, spec: Spec): boolean {
  for (const [name, field] of Object.entries(spec)) {
    const value = obj[name];
    if (value === undefined || value === null) continue; // hasMissing already ran
    if (!isValid(value, field.kind)) return false;
  }
  return true;
}

function isValid(value: unknown, kind: Kind): boolean {
  switch (kind.k) {
    case 'string':
      return typeof value === 'string';
    case 'bool':
      return typeof value === 'boolean';
    case 'posInt':
      return typeof value === 'number' && Number.isInteger(value) && value > 0;
    case 'nonNegInt':
      return typeof value === 'number' && Number.isInteger(value) && value >= 0;
    case 'ts':
      return parseTs(value) !== null;
    case 'date':
      return parseDate(value) !== null;
    case 'enum':
      return typeof value === 'string' && kind.values.includes(value);
    case 'anyObject':
      return isPlainObject(value);
    case 'object':
      return isPlainObject(value) && allValid(value, kind.fields);
    case 'array':
      return Array.isArray(value) && value.every((item) => isValid(item, kind.of));
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
