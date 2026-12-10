/**
 * SHARED CONTRACT - FROZEN.
 * Owner: Team Leader. Do NOT edit without telling the whole team first.
 * Every module codes against these types. Spec references: PS = Problem Statement, RL = Rule Language.
 */

// ---------- Enums (PS 7.3, 8.2, 8.3, 8.4; RL 1.4) ----------

export type EventType =
  | 'ANALYST_VERDICT' | 'BENEFICIARY_ADD' | 'BILL_PAY' | 'CARD_TXN' | 'DEVICE_CHANGE'
  | 'LOGIN' | 'MFS_CASHOUT' | 'PASSWORD_RESET' | 'REMITTANCE_IN' | 'RULES_UPDATE'
  | 'SALARY_CREDIT' | 'SESSION_END' | 'SESSION_START' | 'SIM_SWAP' | 'TRANSFER';

export type Decision = 'APPROVE' | 'HOLD' | 'DECLINE' | 'ACK';
export type RuleDecision = 'APPROVE' | 'HOLD' | 'DECLINE';

export type FraudReason =
  | 'ACCOUNT_TAKEOVER' | 'MULE_ACTIVITY' | 'SOCIAL_ENGINEERING_SCAM'
  | 'CARD_TESTING' | 'DORMANT_REACTIVATION' | 'NONE';
export type SystemCode = 'ACCOUNT_FROZEN' | 'INSUFFICIENT_FUNDS' | 'HOLD_CAPACITY_EXCEEDED';
export type ReasonCode = FraudReason | SystemCode;

export type ErrorCode =
  | 'MALFORMED_JSON' | 'MISSING_FIELD' | 'INVALID_FIELD' | 'UNKNOWN_TYPE'
  | 'UNKNOWN_SESSION' | 'UNKNOWN_ACCOUNT' | 'PAYLOAD_MISMATCH' | 'STALE_SEQ'
  | 'COMPILATION_FAILED';

export type Op =
  | 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte'
  | 'in' | 'not_in' | 'contains_any' | 'is_missing';

// ---------- Request (PS 7) ----------

/** Raw rule as it arrives (RL 1.1). Only `text` is English. */
export interface RawRule {
  id: string;
  priority: number;
  enabled: boolean;
  text: string;
}

export interface RawRuleset {
  version: string;
  default: { decision: RuleDecision; reason: FraudReason };
  rules: RawRule[];
}

export interface AccountConfig {
  account_id: string;
  customer_id: string;
  balance: number;
}

export interface SessionConfig {
  night_start: string;
  night_end: string;
  hold_capacity_per_hour: number;
  gap_timeout_ms: number;
  accounts: AccountConfig[];
  rules: RawRuleset;
}

/**
 * One validated event. Envelope fields are typed; the type-specific fields
 * (customer, amount, counterparty, ...) are read by dotted path.
 * Unknown extra fields may be present and must be ignored.
 */
export interface BankEvent {
  session_id: string;
  seq: number;
  type: EventType;
  ts: string;
  received_at: string;
  [field: string]: unknown;
}

// ---------- Compiled rules (RL 1.1 - 1.3) ----------

export type Condition =
  | { fact: string; op: Op; value: unknown }
  | { all: Condition[] }
  | { any: Condition[] }
  | { not: Condition };

export interface CompiledRule {
  id: string;
  priority: number;
  enabled: boolean;
  when: Condition;
  then: { decision: RuleDecision; reason: FraudReason; freeze: boolean };
  stop: boolean;
}

export interface CompiledRuleset {
  version: string;
  default: { decision: RuleDecision; reason: FraudReason };
  /** Sorted by priority asc, then id by code point. Disabled rules may be kept but are skipped. */
  rules: CompiledRule[];
}

export type CompileResult =
  | { ok: true; ruleset: CompiledRuleset }
  | { ok: false };

/** Result of running the rule engine on one event (PS 10.2 step 4). */
export interface RuleRunResult {
  decision: RuleDecision;
  /** Reasons of matched rules in evaluation order, or [default.reason] if none matched. */
  reasonCodes: FraudReason[];
  matchedRuleIds: string[];
  /** True if any matched DECLINE rule has freeze: true. */
  freeze: boolean;
}

// ---------- Facts (RL 1.5) ----------

/** A fact value. `undefined` means MISSING. `null` is also treated as missing by operators. */
export type FactValue = string | number | boolean | null | undefined;

/** Looks up any keyword: event.<path>, built-in fact, or f.<feature>. Unknown keyword -> undefined. */
export type FactLookup = (keyword: string) => FactValue;

// ---------- Bank state (PS 10) ----------

export interface HistoryEntry {
  seq: number;
  /** Epoch milliseconds of event.ts */
  tsMs: number;
  event: BankEvent;
}

export interface Hold {
  seq: number;
  accountId: string;
  amount: number;
  /** Receiving A- account for INTERNAL transfers, credited only on LEGIT. */
  internalCreditAccountId: string | null;
  open: boolean;
}

export interface BankState {
  config: SessionConfig;
  /** Available balance per account_id (after debits, reserved holds and credits). */
  balances: Map<string, number>;
  /** account_id -> customer_id */
  accountOwner: Map<string, string>;
  frozen: Set<string>;
  /** Holds by the seq of the held event. */
  holds: Map<number, Hold>;
  /** Dhaka hour key ("YYYY-MM-DDTHH") -> number of final HOLDs in that hour. */
  holdsUsedPerHour: Map<string, number>;
  /** Payee account ids confirmed as fraudsters by a FRAUD verdict on a TRANSFER. */
  fraudPayees: Set<string>;
  /** Every valid, non-duplicate processed event, in seq order (RL 1.6). */
  history: HistoryEntry[];
  /** Processed events by seq, with the decision they got (for ANALYST_VERDICT). */
  processed: Map<number, { event: BankEvent; decision: Decision }>;
  /** Live ruleset. null = no rules (failed SESSION_START compile): use raw default. */
  ruleset: CompiledRuleset | null;
}

// ---------- Response (PS 8) ----------

export interface FreezeAction {
  type: 'FREEZE';
  account_id: string;
}

export interface DecideBody {
  decision: Decision;
  reason_codes: ReasonCode[];
  matched_rules: string[];
  actions: FreezeAction[];
  balance_after?: number | null;
  facts?: Record<string, FactValue>;
  explanation?: string;
}

export interface ErrorBody {
  error: ErrorCode;
}

export interface HandlerResult {
  status: 200 | 400 | 409 | 422;
  body: DecideBody | ErrorBody;
}

export const ACK_BODY: DecideBody = Object.freeze({
  decision: 'ACK',
  reason_codes: ['NONE'],
  matched_rules: [],
  actions: [],
}) as DecideBody;
