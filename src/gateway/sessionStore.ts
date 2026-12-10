/**
 * Owner: Member 1 (Gateway).
 * In-memory store: one Session per session_id. Nights are fully isolated (PS 6).
 */
import type { BankEvent, HandlerResult, SessionConfig } from '../contract/types.js';
import type { BankState } from '../contract/types.js';
import { createBankState } from '../engine/bankState.js';

export interface SequencerState {
  /** Highest seq whose turn has been taken (processed, 422'd, or given up). */
  lastSeq: number;
  /** Stored responses by seq, for duplicates (PS 6). */
  responses: Map<number, { payloadKey: string; result: HandlerResult }>;
  /** Seqs whose slot was given up after gap timeout. */
  givenUp: Set<number>;
  /** Promise chain that serialises processing of this night. */
  tail: Promise<unknown>;
}

export interface Session {
  id: string;
  bank: BankState;
  seq: SequencerState;
}

const sessions = new Map<string, Session>();

export function getSession(sessionId: string): Session | undefined {
  return sessions.get(sessionId);
}

/**
 * Create the session on SESSION_START. If it already exists (duplicate SESSION_START),
 * return the existing one so the sequencer answers it as a duplicate.
 */
export function createSession(event: BankEvent): Session {
  const existing = sessions.get(event.session_id);
  if (existing) return existing;

  const session: Session = {
    id: event.session_id,
    bank: createBankState(event.config as SessionConfig),
    seq: { lastSeq: 0, responses: new Map(), givenUp: new Set(), tail: Promise.resolve() },
  };
  sessions.set(session.id, session);
  return session;
}
