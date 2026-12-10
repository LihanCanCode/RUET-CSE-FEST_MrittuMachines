/**
 * Owner: Member 1 (Gateway).
 * Ordering, duplicates and per-night serialisation. Spec: PS 6, 6.2, 8.4, 12.
 *
 * - Duplicate seq, same payload  -> the answer we sent the first time (even if rules changed since).
 * - Duplicate seq, other payload -> 409 PAYLOAD_MISMATCH.
 *   "Same payload" = canonical JSON of the event WITHOUT received_at (TEAM_PLAN §5): no rule or
 *   pipeline step reads it, and a re-delivery may carry a different receive time.
 * - seq ahead of its turn -> the HTTP request waits until every earlier seq is answered, or until
 *   gap_timeout_ms has passed since we first knew the earlier seq was missing; then that slot is
 *   given up and the night moves on.
 * - seq behind its turn and never answered (given up) -> 409 STALE_SEQ.
 * - One handler at a time per night, in strictly increasing seq order. Nights run interleaved.
 * - Only 200 / 422 reach here (400s are answered before), and every result here takes its turn.
 *
 * Deadlines (PS 5.1, 12: every /decide answered within REQUEST_TIMEOUT_MS = 8 s):
 * - Every request is answered by RESPONSE_DEADLINE_MS after it arrived, whatever happens. If its
 *   answer is not ready, it gets 503 TIMEOUT, and a duplicate repeats the 503. Order and the single
 *   writer per night are kept: the event still takes its turn in seq order. When that turn comes:
 *     - a money event is SKIPPED: the client got no decision, and PS 5.1 says an event that was not
 *       answered in time "has no effect on your money". Applying it would make every later
 *       balance_after of the night disagree with the grader's model. The same holds if the deadline
 *       fires while a money handler is running: its changes are discarded, not committed.
 *     - any other event (RULES_UPDATE, logins, verdicts...) is still applied: later answers are
 *       graded against the correct rules and history (RL 1.8), so applying it late is closer.
 * - A handler still running after HANDLER_ABANDON_MS is treated as stuck: its seq takes its turn
 *   with 503 TIMEOUT and the night moves on. This is far beyond the 4-5 s compile budget
 *   (TEAM_PLAN §5.2), so it only fires for a handler that never returns.
 *
 * Transactions (all-or-nothing state changes):
 * - Every handler runs on a private deep copy (draft) of the night state. The draft replaces the
 *   committed state only if the handler returned normally. If it threw, was abandoned, or returned
 *   an answer that cannot be sent, the draft is discarded: nothing it changed is kept.
 * - JS cannot cancel a running promise, so an abandoned handler may still finish later. It can then
 *   only write to its discarded draft, never to the night. (Module-level caches of other members,
 *   such as the compiled-rule cache keyed by text, are outside the night and unaffected.)
 * - Cost: one structuredClone per event, about 0.3 ms for a 100-event night.
 * - If the state ever holds something that cannot be cloned (a function), the handler runs on the
 *   committed state directly and this is logged: still correct, but without rollback.
 *
 * All timing uses the monotonic clock (performance.now()), never the wall clock, so a system clock
 * adjustment cannot shorten or stretch a gap timeout or a deadline.
 */
import type { BankEvent, BankState, HandlerResult } from '../contract/types.js';
import { MONEY_IN_TYPES, MONEY_OUT_TYPES, REQUEST_TIMEOUT_MS } from '../contract/constants.js';
import type { PendingSlot, SequencerState, Session } from './sessionStore.js';

/** Margin left for network time both ways inside the grader's 8 s. */
const NETWORK_MARGIN_MS = 1000;
export const RESPONSE_DEADLINE_MS = REQUEST_TIMEOUT_MS - NETWORK_MARGIN_MS;
export const HANDLER_ABANDON_MS = 20_000;
const DEFAULT_GAP_TIMEOUT_MS = 1500;

export async function submit(
  session: Session,
  event: BankEvent,
  run: (bank: BankState) => Promise<HandlerResult>,
): Promise<HandlerResult> {
  const s = session.seq;
  const key = payloadKey(event);

  const answered = s.responses.get(event.seq);
  if (answered) return answered.payloadKey === key ? answered.result : conflict('PAYLOAD_MISMATCH');

  const pending = s.waiting.get(event.seq);
  if (pending) return pending.payloadKey === key ? pending.promise : conflict('PAYLOAD_MISMATCH');

  if (event.seq < s.nextSeq) return conflict('STALE_SEQ');

  const slot = createSlot(event, key, run, session.id);
  s.waiting.set(event.seq, slot);
  kick(session);
  return slot.promise;
}

/** Start draining. drain() never rejects; the catch is a last line of defence against a crash. */
function kick(session: Session): void {
  drain(session).catch((error: unknown) => {
    console.error(`sequencer failure: session=${session.id}`, error);
  });
}

/** Run every slot whose turn has come, one at a time. Re-entrant calls while busy are no-ops. */
async function drain(session: Session): Promise<void> {
  const s = session.seq;
  if (s.busy) return;
  s.busy = true;
  clearGapTimer(s);
  try {
    let slot = s.waiting.get(s.nextSeq);
    while (slot) {
      const result = skipsTimedOutMoney(slot, session.id) ?? (await runTransaction(session, slot));
      respond(slot, result); // no-op if the deadline already answered it
      s.responses.set(slot.seq, { payloadKey: slot.payloadKey, result: slot.sent ?? result });
      s.waiting.delete(slot.seq);
      s.nextSeq = slot.seq + 1;
      slot = s.waiting.get(s.nextSeq);
    }
  } finally {
    s.busy = false;
  }
  if (s.waiting.size > 0) armGapTimer(session);
}

/**
 * The head seq is missing. Give it up gap_timeout_ms after the earliest waiting event arrived
 * (that is when we first knew it was missing). Re-arming never pushes the deadline back.
 */
function armGapTimer(session: Session): void {
  const s = session.seq;
  if (s.gapTimer !== null || s.waiting.size === 0) return;

  let oldest = Infinity;
  for (const slot of s.waiting.values()) oldest = Math.min(oldest, slot.arrivedAt);
  const delay = Math.max(0, oldest + gapTimeoutMs(session) - performance.now());

  s.gapTimer = setTimeout(() => {
    s.gapTimer = null;
    if (s.busy || s.waiting.size === 0) return; // drain re-arms when it finishes
    const lowest = Math.min(...s.waiting.keys());
    if (lowest > s.nextSeq) {
      s.givenUp.push([s.nextSeq, lowest - 1]);
      s.nextSeq = lowest;
    }
    kick(session);
  }, delay);
}

function clearGapTimer(s: SequencerState): void {
  if (s.gapTimer !== null) {
    clearTimeout(s.gapTimer);
    s.gapTimer = null;
  }
}

function gapTimeoutMs(session: Session): number {
  const ms = session.bank.config?.gap_timeout_ms;
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 ? ms : DEFAULT_GAP_TIMEOUT_MS;
}

function createSlot(
  event: BankEvent,
  payloadKey: string,
  run: (bank: BankState) => Promise<HandlerResult>,
  sessionId: string,
): PendingSlot {
  const seq = event.seq;
  let resolve!: (result: HandlerResult) => void;
  const promise = new Promise<HandlerResult>((r) => {
    resolve = r;
  });
  const slot: PendingSlot = {
    seq,
    type: event.type,
    payloadKey,
    arrivedAt: performance.now(),
    run,
    promise,
    resolve,
    sent: null,
    deadlineTimer: null,
  };
  slot.deadlineTimer = setTimeout(() => {
    slot.deadlineTimer = null;
    if (slot.sent) return;
    console.error(`deadline: answering 503 TIMEOUT, still processing in turn: session=${sessionId} seq=${seq}`);
    respond(slot, gatewayError(503, 'TIMEOUT'));
  }, RESPONSE_DEADLINE_MS);
  return slot;
}

/** Answer the client once. Later calls are ignored, so the first answer is the stored one. */
function respond(slot: PendingSlot, result: HandlerResult): void {
  if (slot.deadlineTimer !== null) {
    clearTimeout(slot.deadlineTimer);
    slot.deadlineTimer = null;
  }
  if (slot.sent) return;
  slot.sent = result;
  slot.resolve(result);
}

function isMoney(type: PendingSlot['type']): boolean {
  return MONEY_IN_TYPES.has(type) || MONEY_OUT_TYPES.has(type);
}

/** A money event the client already got 503 TIMEOUT for is not applied (see header). */
function skipsTimedOutMoney(slot: PendingSlot, sessionId: string): HandlerResult | null {
  if (!slot.sent || !isMoney(slot.type)) return null;
  console.error(`timed-out money event not applied: session=${sessionId} seq=${slot.seq}`);
  return slot.sent;
}

/** Run the handler on a draft of the night state; commit the draft only if it succeeded. */
async function runTransaction(session: Session, slot: PendingSlot): Promise<HandlerResult> {
  const draft = cloneState(session);
  const outcome = await runGuarded(slot, draft ?? session.bank, session.id);
  // The deadline may have answered 503 while the handler was still running. For a money event that
  // means "no effect on your money" (PS 5.1), exactly as if it had timed out in the queue.
  const timedOutMoney = slot.sent !== null && isMoney(slot.type);
  if (draft && outcome.ok && !timedOutMoney) session.bank = draft; // commit
  if (draft && outcome.ok && timedOutMoney) {
    console.error(`money event answered 503 TIMEOUT mid-run, not applied: session=${session.id} seq=${slot.seq}`);
  }
  if (!draft && (!outcome.ok || timedOutMoney)) {
    console.error(`no rollback possible (state not cloneable): session=${session.id} seq=${slot.seq}`);
  }
  return outcome.result;
}

function cloneState(session: Session): BankState | null {
  try {
    return structuredClone(session.bank);
  } catch (error: unknown) {
    console.error(`night state cannot be cloned, running without rollback: session=${session.id}`, error);
    return null;
  }
}

interface Outcome {
  result: HandlerResult;
  /** True if the handler returned normally and its answer can be sent: its draft may be committed. */
  ok: boolean;
}

/**
 * Run the handler so it can never wedge the night or crash the process:
 *  - it returns         -> its answer, ok (commit);
 *  - it throws          -> 500 INTERNAL_ERROR, not ok (rollback), the seq takes its turn;
 *  - it never returns   -> after HANDLER_ABANDON_MS, 503 TIMEOUT, not ok (rollback), the seq takes its turn.
 */
async function runGuarded(slot: PendingSlot, bank: BankState, sessionId: string): Promise<Outcome> {
  let abandonTimer: ReturnType<typeof setTimeout> | undefined;
  const ABANDONED = Symbol('abandoned');
  const abandoned = new Promise<typeof ABANDONED>((resolve) => {
    abandonTimer = setTimeout(() => resolve(ABANDONED), HANDLER_ABANDON_MS);
  });
  try {
    const raced = await Promise.race([slot.run(bank), abandoned]);
    if (raced === ABANDONED) {
      console.error(
        `handler stuck for ${HANDLER_ABANDON_MS} ms, abandoned and rolled back: session=${sessionId} seq=${slot.seq}`,
      );
      return { result: gatewayError(503, 'TIMEOUT'), ok: false };
    }
    // snapshot inside the try: a body that cannot be serialised is a handler failure, not a crash.
    return { result: snapshot(raced), ok: true };
  } catch (error: unknown) {
    console.error(`handler failed, rolled back: session=${sessionId} seq=${slot.seq}`, error);
    return { result: gatewayError(500, 'INTERNAL_ERROR'), ok: false };
  } finally {
    clearTimeout(abandonTimer);
  }
}

/**
 * Gateway-level failures. The contract's HandlerResult has no 5xx (the engine never answers one),
 * so these are cast; the grader counts any such status as wrong for that one event (PS 5.1).
 */
function gatewayError(status: 500 | 503, error: 'INTERNAL_ERROR' | 'TIMEOUT'): HandlerResult {
  return { status, body: { error } } as unknown as HandlerResult;
}

/** Deep copy, so later state changes can never alter a stored answer. */
function snapshot(result: HandlerResult): HandlerResult {
  return { status: result.status, body: JSON.parse(JSON.stringify(result.body)) as HandlerResult['body'] };
}

function conflict(error: 'PAYLOAD_MISMATCH' | 'STALE_SEQ'): HandlerResult {
  return { status: 409, body: { error } };
}

/** Canonical JSON of the event (keys sorted at every level), ignoring received_at. */
export function payloadKey(event: BankEvent): string {
  const { received_at: _ignored, ...rest } = event;
  void _ignored;
  return canonical(rest);
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
