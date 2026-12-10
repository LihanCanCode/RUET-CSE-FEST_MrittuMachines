/**
 * Owner: Member 1 (Gateway).
 * In-memory store: one Session per session_id. Nights are fully isolated (PS 6):
 * every piece of mutable state of a night hangs off its own Session object.
 */
import type { BankEvent, EventType, HandlerResult, SessionConfig } from '../contract/types.js';
import type { BankState } from '../contract/types.js';
import { createBankState } from '../engine/bankState.js';

/** An event that has arrived but whose turn has not finished yet (early arrival or in flight). */
export interface PendingSlot {
  seq: number;
  type: EventType;
  payloadKey: string;
  /** Monotonic time (performance.now()) when it arrived. Gap timeout and deadline count from here. */
  arrivedAt: number;
  /** The handler, given the night state it may change (a private draft, committed only on success). */
  run: (bank: BankState) => Promise<HandlerResult>;
  /** Every copy of this seq awaits the same promise, so duplicates get the same answer. */
  promise: Promise<HandlerResult>;
  resolve: (result: HandlerResult) => void;
  /** The answer actually sent to the client, once sent. A duplicate must repeat exactly this. */
  sent: HandlerResult | null;
  /** Answers the request with a timeout if it is still unanswered near the 8 s limit. */
  deadlineTimer: ReturnType<typeof setTimeout> | null;
}

export interface SequencerState {
  /** The seq whose turn it is. Starts at 1. Every seq below it was answered or given up. */
  nextSeq: number;
  /** Answers of every seq that took its turn (200, 422), for duplicates (PS 6). */
  responses: Map<number, { payloadKey: string; result: HandlerResult }>;
  /** Arrived but not yet answered, by seq. */
  waiting: Map<number, PendingSlot>;
  /**
   * Seq ranges [from, to] (inclusive) given up after the gap timeout, for logs and tests.
   * Ranges, not single seqs, so a huge seq jump costs O(1). STALE_SEQ is decided by seq < nextSeq.
   */
  givenUp: Array<[from: number, to: number]>;
  /** True while this night's handler is running. One event at a time per night. */
  busy: boolean;
  /** Armed while the head of the queue is missing. */
  gapTimer: ReturnType<typeof setTimeout> | null;
}

export interface Session {
  id: string;
  /** The committed night state. Replaced (never mutated) by the sequencer when a handler commits. */
  bank: BankState;
  seq: SequencerState;
}

const sessions = new Map<string, Session>();

export function getSession(sessionId: string): Session | undefined {
  return sessions.get(sessionId);
}

/**
 * Create the session on a VALID SESSION_START. If it already exists (duplicate SESSION_START),
 * return the existing one so the sequencer answers it as a duplicate (or PAYLOAD_MISMATCH).
 */
export function createSession(event: BankEvent): Session {
  const existing = sessions.get(event.session_id);
  if (existing) return existing;

  const session: Session = {
    id: event.session_id,
    bank: createBankState(event.config as SessionConfig),
    seq: {
      nextSeq: 1,
      responses: new Map(),
      waiting: new Map(),
      givenUp: [],
      busy: false,
      gapTimer: null,
    },
  };
  sessions.set(session.id, session);
  return session;
}
