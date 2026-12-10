/**
 * Owner: Member 1 (Gateway).
 * Ordering, duplicates and per-night serialisation. Spec: PS 6, 6.2, 8.4, 12.
 *
 * TODO (Member 1):
 *  - Duplicate seq, same payload  -> return the stored response unchanged (even if rules changed since).
 *  - Duplicate seq, other payload -> 409 PAYLOAD_MISMATCH. (Decide what "same payload" means: compare
 *    canonical JSON; check whether received_at should be ignored.)
 *  - seq > lastSeq + 1 -> wait (hold the HTTP request) until the missing seqs are processed,
 *    or until config.gap_timeout_ms passes; then give up the missing slots and continue.
 *  - seq <= lastSeq and never processed (given up)  -> 409 STALE_SEQ.
 *  - Only 200 and 422 results take the seq's turn and are stored. 400s change nothing.
 *  - Whole request must finish < 8 s (REQUEST_TIMEOUT_MS).
 */
import type { BankEvent, HandlerResult } from '../contract/types.js';
import type { Session } from './sessionStore.js';

export async function submit(
  session: Session,
  event: BankEvent,
  run: () => Promise<HandlerResult>,
): Promise<HandlerResult> {
  // Skeleton: serialise per session in arrival order. Replace with real ordering logic.
  const next = session.seq.tail.then(async () => {
    const result = await run();
    session.seq.lastSeq = Math.max(session.seq.lastSeq, event.seq);
    return result;
  });
  session.seq.tail = next.catch(() => undefined);
  return next;
}
