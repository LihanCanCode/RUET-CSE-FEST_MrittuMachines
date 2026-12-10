/** Owner: Member 1 (Gateway). Tested with a fake run(), no engine needed (TEAM_PLAN §4.1). */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BankEvent, HandlerResult } from '../src/contract/types.js';
import { ACK_BODY } from '../src/contract/types.js';
import { buildServer } from '../src/gateway/server.js';
import { HANDLER_ABANDON_MS, RESPONSE_DEADLINE_MS, submit } from '../src/gateway/sequencer.js';
import { createSession, getSession, type Session } from '../src/gateway/sessionStore.js';
import { validateEvent } from '../src/gateway/validate.js';

// ---------- fixtures ----------

const night0 = JSON.parse(readFileSync(new URL('./fixtures/night0.json', import.meta.url), 'utf8')) as {
  deliveries: { event: Record<string, unknown> }[];
};
const deliveries = night0.deliveries.map((d) => d.event);
const START = deliveries.find((e) => e.type === 'SESSION_START')!;
const TRANSFER = deliveries.find((e) => e.type === 'TRANSFER')!;
const LOGIN = deliveries.find((e) => e.type === 'LOGIN')!;

let counter = 0;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** A fresh night with Night 0's config (accounts A-113, gap_timeout_ms 1500). */
function newSession(): Session {
  const start = clone(START);
  start.session_id = `T-${++counter}-${Math.random().toString(36).slice(2)}`;
  return createSession(start as unknown as BankEvent);
}

function ev(session: Session, seq: number, extra: Record<string, unknown> = {}): BankEvent {
  return {
    session_id: session.id,
    seq,
    type: 'SIM_SWAP',
    ts: '2026-12-10T23:05:00+06:00',
    received_at: '2026-12-10T23:05:00+06:00',
    ...extra,
  } as BankEvent;
}

/** A fake handler that records the order and overlap of calls. */
function recorder(delayMs = 0) {
  const calls: number[] = [];
  let active = 0;
  let maxActive = 0;
  const run = (seq: number) => async (): Promise<HandlerResult> => {
    active++;
    maxActive = Math.max(maxActive, active);
    calls.push(seq);
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    active--;
    return { status: 200, body: { ...ACK_BODY, matched_rules: [`seq-${seq}`] } };
  };
  return { calls, run, maxActive: () => maxActive };
}

// ---------- HTTP ----------

describe('gateway HTTP', () => {
  it('GET /health returns 200 {"status":"ok"}', async () => {
    const app = buildServer();
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('invalid JSON body returns 400 MALFORMED_JSON', async () => {
    const app = buildServer();
    const res = await app.inject({
      method: 'POST',
      url: '/decide',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'MALFORMED_JSON' });
  });

  it.each([
    ['a JSON array', '[1,2]'],
    ['a JSON string', '"hello"'],
    ['JSON null', 'null'],
    ['a JSON number', '5'],
    ['a JSON boolean', 'true'],
    ['an empty body', ''],
  ])('%s returns 400 MALFORMED_JSON', async (_name, payload) => {
    const app = buildServer();
    const res = await app.inject({
      method: 'POST',
      url: '/decide',
      headers: { 'content-type': 'application/json' },
      payload,
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'MALFORMED_JSON' });
  });

  it('event for a night that never started returns 400 UNKNOWN_SESSION', async () => {
    const app = buildServer();
    const res = await app.inject({
      method: 'POST',
      url: '/decide',
      payload: { ...clone(LOGIN), session_id: 'NEVER-STARTED' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'UNKNOWN_SESSION' });
  });

  it.each([
    ['GET', '/health'],
    ['GET', '/health/'],
    ['GET', '//health'],
    ['HEAD', '/health'],
  ] as const)('%s %s reaches the health route', async (method, url) => {
    const res = await buildServer().inject({ method, url });
    expect(res.statusCode).toBe(200);
  });

  it.each(['/decide', '/decide/', '//decide'])('POST %s reaches the decide route', async (url) => {
    const res = await buildServer().inject({ method: 'POST', url, payload: { type: 'NOPE' } });
    expect(res.json()).toEqual({ error: 'UNKNOWN_TYPE' });
  });

  it('a body with a non-JSON content type is still parsed', async () => {
    const res = await buildServer().inject({
      method: 'POST',
      url: '/decide',
      headers: { 'content-type': 'text/plain' },
      payload: '{"type":"NOPE"}',
    });
    expect(res.json()).toEqual({ error: 'UNKNOWN_TYPE' });
  });

  it('a "__proto__" key never reaches Object.prototype', async () => {
    const res = await buildServer().inject({
      method: 'POST',
      url: '/decide',
      headers: { 'content-type': 'application/json' },
      payload: '{"type":"NOPE","__proto__":{"polluted":true}}',
    });
    expect(res.json()).toEqual({ error: 'UNKNOWN_TYPE' });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('a "__proto__" key is dropped as if never sent: the same event without it is a plain duplicate', async () => {
    const app = buildServer();
    await app.inject({ method: 'POST', url: '/decide', payload: { ...clone(START), session_id: 'HTTP-PROTO' } });
    const login = { ...clone(LOGIN), session_id: 'HTTP-PROTO', seq: 2 };
    const json = JSON.stringify(login);
    const withProto = `${json.slice(0, -1)},"__proto__":{"geo":"XX"}}`;
    const first = await app.inject({
      method: 'POST',
      url: '/decide',
      headers: { 'content-type': 'application/json' },
      payload: withProto,
    });
    expect(first.statusCode).toBe(200);
    // If the key had been kept, the payloads would differ and this would be 409 PAYLOAD_MISMATCH.
    const again = await app.inject({ method: 'POST', url: '/decide', payload: login });
    expect(again.statusCode).toBe(200);
    expect(again.body).toBe(first.body);
  });

  it('a 400 does not take its seq turn: the valid copy is processed afterwards', async () => {
    const app = buildServer();
    const start = { ...clone(START), session_id: 'HTTP-400-TURN' };
    await app.inject({ method: 'POST', url: '/decide', payload: start });
    const login = { ...clone(LOGIN), session_id: 'HTTP-400-TURN', seq: 2 };
    const bad = await app.inject({ method: 'POST', url: '/decide', payload: { ...login, geo: null } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toEqual({ error: 'MISSING_FIELD' });
    const good = await app.inject({ method: 'POST', url: '/decide', payload: login });
    expect(good.statusCode).toBe(200);
  });

  it('SESSION_START: duplicate repeats the first answer; a different config is 409 PAYLOAD_MISMATCH', async () => {
    const app = buildServer();
    const start = { ...clone(START), session_id: 'HTTP-DUP-START' };
    const first = await app.inject({ method: 'POST', url: '/decide', payload: start });
    const again = await app.inject({ method: 'POST', url: '/decide', payload: start });
    expect(again.statusCode).toBe(first.statusCode);
    expect(again.body).toBe(first.body);
    const changed = clone(start) as Record<string, unknown>;
    (changed.config as Record<string, unknown>).hold_capacity_per_hour = 99;
    const res = await app.inject({ method: 'POST', url: '/decide', payload: changed });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'PAYLOAD_MISMATCH' });
  });

  it('an invalid SESSION_START does not create the night', async () => {
    const app = buildServer();
    const start = clone(START);
    start.session_id = 'BAD-START';
    delete (start.config as Record<string, unknown>).accounts;
    const res = await app.inject({ method: 'POST', url: '/decide', payload: start });
    expect(res.json()).toEqual({ error: 'MISSING_FIELD' });
    expect(getSession('BAD-START')).toBeUndefined();
  });
});

// ---------- validation ----------

describe('validateEvent', () => {
  const session = newSession();
  const find = (id: string) => (id === session.id ? session : undefined);
  const check = (mutate: (e: Record<string, unknown>) => void, base = TRANSFER) => {
    const e = clone(base);
    e.session_id = session.id;
    mutate(e);
    const r = validateEvent(e, find);
    return r.ok ? 'OK' : r.error;
  };
  const cp = (e: Record<string, unknown>) => e.counterparty as Record<string, unknown>;
  const cust = (e: Record<string, unknown>) => e.customer as Record<string, unknown>;

  it.each<[string, (e: Record<string, unknown>) => void, string]>([
    ['valid Night 0 transfer', () => {}, 'OK'],
    ['memo null', (e) => (e.memo = null), 'OK'],
    ['memo absent', (e) => delete e.memo, 'OK'],
    ['unknown extra field', (e) => (e.whatever = { x: 1 }), 'OK'],
    ['first_seen null', (e) => (cp(e).first_seen = null), 'OK'],
    ['first_seen a date', (e) => (cp(e).first_seen = '2025-01-31'), 'OK'],
    ['type absent', (e) => delete e.type, 'MISSING_FIELD'],
    ['type unknown', (e) => (e.type = 'WIRE'), 'UNKNOWN_TYPE'],
    ['type lower case', (e) => (e.type = 'transfer'), 'UNKNOWN_TYPE'],
    ['seq absent', (e) => delete e.seq, 'MISSING_FIELD'],
    ['seq 0', (e) => (e.seq = 0), 'INVALID_FIELD'],
    ['seq "6"', (e) => (e.seq = '6'), 'INVALID_FIELD'],
    ['ts null', (e) => (e.ts = null), 'MISSING_FIELD'],
    ['ts without offset', (e) => (e.ts = '2026-12-10T23:20:00'), 'INVALID_FIELD'],
    ['ts impossible date', (e) => (e.ts = '2026-02-30T23:20:00+06:00'), 'INVALID_FIELD'],
    ['received_at malformed', (e) => (e.received_at = 'yesterday'), 'INVALID_FIELD'],
    ['received_at 1 s earlier than ts', (e) => (e.received_at = '2026-12-10T23:19:59+06:00'), 'INVALID_FIELD'],
    ['received_at a day earlier than ts', (e) => (e.received_at = '2026-12-09T23:20:00+06:00'), 'INVALID_FIELD'],
    ['received_at equal to ts', (e) => (e.received_at = e.ts), 'OK'],
    ['received_at hours after ts', (e) => (e.received_at = '2026-12-11T02:00:00+06:00'), 'OK'],
    ['session never started', (e) => (e.session_id = 'NOPE'), 'UNKNOWN_SESSION'],
    ['amount absent', (e) => delete e.amount, 'MISSING_FIELD'],
    ['amount null', (e) => (e.amount = null), 'MISSING_FIELD'],
    ['amount 0', (e) => (e.amount = 0), 'INVALID_FIELD'],
    ['amount negative', (e) => (e.amount = -5), 'INVALID_FIELD'],
    ['amount fractional', (e) => (e.amount = 1.5), 'INVALID_FIELD'],
    ['amount as string', (e) => (e.amount = '15000'), 'INVALID_FIELD'],
    ['amount boolean', (e) => (e.amount = true), 'INVALID_FIELD'],
    ['rail unknown', (e) => (e.rail = 'SWIFT'), 'INVALID_FIELD'],
    ['counterparty absent', (e) => delete e.counterparty, 'MISSING_FIELD'],
    ['counterparty a string', (e) => (e.counterparty = 'X-771'), 'INVALID_FIELD'],
    ['first_seen key absent', (e) => delete cp(e).first_seen, 'MISSING_FIELD'],
    ['first_seen malformed', (e) => (cp(e).first_seen = '2026-13-01'), 'INVALID_FIELD'],
    ['customer.home_geo absent', (e) => delete cust(e).home_geo, 'MISSING_FIELD'],
    ['customer.segment unknown', (e) => (cust(e).segment = 'VIP'), 'INVALID_FIELD'],
    ['customer.avg_monthly_out 0', (e) => (cust(e).avg_monthly_out = 0), 'OK'],
    ['memo a number', (e) => (e.memo = 5), 'INVALID_FIELD'],
    ['account unknown', (e) => (e.account_id = 'A-999'), 'UNKNOWN_ACCOUNT'],
    ['INTERNAL to unknown account', (e) => ((e.rail = 'INTERNAL'), (cp(e).account_id = 'A-999')), 'UNKNOWN_ACCOUNT'],
    ['INTERNAL to a known account', (e) => ((e.rail = 'INTERNAL'), (cp(e).account_id = 'A-113')), 'OK'],
    ['external payee not in the night', (e) => (cp(e).account_id = 'X-12345'), 'OK'],
  ])('TRANSFER: %s -> %s', (_name, mutate, expected) => {
    expect(check(mutate)).toBe(expected);
  });

  it.each<[string, (e: Record<string, unknown>) => void, string]>([
    ['valid login', () => {}, 'OK'],
    ['success as string', (e) => (e.success = 'false'), 'INVALID_FIELD'],
    ['geo absent', (e) => delete e.geo, 'MISSING_FIELD'],
  ])('LOGIN: %s -> %s', (_name, mutate, expected) => {
    expect(check(mutate, LOGIN)).toBe(expected);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['SESSION_END', { type: 'SESSION_END' }, 'OK'],
    ['verdict', { type: 'ANALYST_VERDICT', ref_seq: 6, verdict: 'FRAUD' }, 'OK'],
    ['verdict on a future seq', { type: 'ANALYST_VERDICT', ref_seq: 99, verdict: 'LEGIT' }, 'OK'],
    ['verdict unknown', { type: 'ANALYST_VERDICT', ref_seq: 6, verdict: 'MAYBE' }, 'INVALID_FIELD'],
    ['verdict ref_seq absent', { type: 'ANALYST_VERDICT', verdict: 'FRAUD' }, 'MISSING_FIELD'],
    ['card txn bad entry mode', {
      type: 'CARD_TXN', customer: clone(TRANSFER.customer), account_id: 'A-113', amount: 50,
      card_id: 'K-1', merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' }, entry_mode: 'TAP',
    }, 'INVALID_FIELD'],
    ['salary into unknown account', {
      type: 'SALARY_CREDIT', customer: clone(TRANSFER.customer), account_id: 'A-1', amount: 5, source: 'ACME',
    }, 'UNKNOWN_ACCOUNT'],
  ])('%s -> %s', (_name, fields, expected) => {
    const e = { session_id: session.id, seq: 9, ts: TRANSFER.ts, received_at: TRANSFER.received_at, ...fields };
    const r = validateEvent(e, find);
    expect(r.ok ? 'OK' : r.error).toBe(expected);
  });

  it.each<[string, (c: Record<string, unknown>) => void, string]>([
    ['valid Night 0 config', () => {}, 'OK'],
    ['accounts absent', (c) => delete c.accounts, 'MISSING_FIELD'],
    ['account balance absent', (c) => delete (c.accounts as Record<string, unknown>[])[0]!.balance, 'MISSING_FIELD'],
    ['account balance negative', (c) => ((c.accounts as Record<string, unknown>[])[0]!.balance = -1), 'INVALID_FIELD'],
    ['gap_timeout_ms a string', (c) => (c.gap_timeout_ms = '1500'), 'INVALID_FIELD'],
    ['rules absent', (c) => delete c.rules, 'MISSING_FIELD'],
    ['rules an array', (c) => (c.rules = []), 'INVALID_FIELD'],
    ['hold capacity 0', (c) => (c.hold_capacity_per_hour = 0), 'OK'],
    ['empty account list', (c) => (c.accounts = []), 'OK'],
  ])('SESSION_START: %s -> %s', (_name, mutate, expected) => {
    const start = clone(START);
    mutate(start.config as Record<string, unknown>);
    const r = validateEvent(start, () => undefined);
    expect(r.ok ? 'OK' : r.error).toBe(expected);
  });

  it('SESSION_START with a seq other than 1 is INVALID_FIELD (PS 6: seq 1 is always SESSION_START)', () => {
    const r = validateEvent({ ...clone(START), seq: 2 }, () => undefined);
    expect(r.ok ? 'OK' : r.error).toBe('INVALID_FIELD');
  });
});

// ---------- sequencer ----------

const FAKE_CLOCK = {
  toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
} as const;

describe('sequencer', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: [...FAKE_CLOCK.toFake] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('processes in-order events one by one', async () => {
    const s = newSession();
    const r = recorder();
    for (const seq of [1, 2, 3]) {
      const res = await submit(s, ev(s, seq), r.run(seq));
      expect(res.status).toBe(200);
    }
    expect(r.calls).toEqual([1, 2, 3]);
  });

  it('out-of-order wave [4, 3] waits for 3, then answers both in order', async () => {
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    await submit(s, ev(s, 2), r.run(2));
    const p4 = submit(s, ev(s, 4), r.run(4));
    await vi.advanceTimersByTimeAsync(50);
    expect(r.calls).toEqual([1, 2]); // 4 is held back
    const p3 = submit(s, ev(s, 3), r.run(3));
    const [a3, a4] = await Promise.all([p3, p4]);
    expect(r.calls).toEqual([1, 2, 3, 4]);
    expect(a3.body).toMatchObject({ matched_rules: ['seq-3'] });
    expect(a4.body).toMatchObject({ matched_rules: ['seq-4'] });
  });

  it('gives up a missing seq exactly at gap_timeout_ms, and a late copy gets 409 STALE_SEQ', async () => {
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    let done = false;
    const p3 = submit(s, ev(s, 3), r.run(3)).then((x) => ((done = true), x));
    await vi.advanceTimersByTimeAsync(1499);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    expect((await p3).status).toBe(200);
    expect(r.calls).toEqual([1, 3]);
    expect(s.seq.givenUp).toEqual([[2, 2]]);

    await vi.advanceTimersByTimeAsync(4000);
    const late = await submit(s, ev(s, 2), r.run(2));
    expect(late).toEqual({ status: 409, body: { error: 'STALE_SEQ' } });
    expect(r.calls).toEqual([1, 3]);
  });

  it('a late copy that arrives while the next seq is still running gets 409 STALE_SEQ at once', async () => {
    // Reachable in the evaluation: a late copy comes >= 4 s after its slot was given up (PS 6), and the
    // next seq may be a RULES_UPDATE whose compile takes up to ~5 s.
    const s = newSession();
    const r = recorder(3000); // every handler takes 3 s
    const p1 = submit(s, ev(s, 1), r.run(1));
    await vi.advanceTimersByTimeAsync(3000);
    expect((await p1).status).toBe(200);
    const p3 = submit(s, ev(s, 3), r.run(3));
    await vi.advanceTimersByTimeAsync(1500 + 100); // 2 given up at 1500 ms, 3 started then
    expect(s.seq.givenUp).toEqual([[2, 2]]);
    expect(r.calls).toEqual([1, 3]);

    let late: HandlerResult | undefined;
    void submit(s, ev(s, 2), r.run(2)).then((x) => (late = x));
    await vi.advanceTimersByTimeAsync(0); // no waiting: the answer is immediate
    expect(late).toEqual({ status: 409, body: { error: 'STALE_SEQ' } });

    await vi.advanceTimersByTimeAsync(3000);
    expect((await p3).status).toBe(200);
    expect(r.calls).toEqual([1, 3]);
    expect(s.seq.waiting.size).toBe(0);
  });

  it('several gaps never make an event wait more than one gap timeout', async () => {
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    const p4 = submit(s, ev(s, 4), r.run(4));
    const p6 = submit(s, ev(s, 6), r.run(6));
    await vi.advanceTimersByTimeAsync(1499);
    expect(r.calls).toEqual([1]);
    // At 1500 ms both gaps (2-3 and 5) are given up: 6 also arrived at t=0, so 5 gets no second wait.
    await vi.advanceTimersByTimeAsync(2);
    await Promise.all([p4, p6]);
    expect(r.calls).toEqual([1, 4, 6]);
    expect(s.seq.givenUp).toEqual([[2, 3], [5, 5]]);
  });

  it('a later early arrival never pushes back the give-up time of a gap noticed earlier', async () => {
    // In a rush with one lost seq, every new arrival re-arms the gap timer. The give-up must stay
    // gap_timeout_ms after the gap was first noticed, or the night could stall until the 7 s deadline.
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    const p3 = submit(s, ev(s, 3), r.run(3)); // t=0: 2 is missing
    await vi.advanceTimersByTimeAsync(1000);
    const p5 = submit(s, ev(s, 5), r.run(5)); // t=1000: re-arms the timer; 4 is now known missing too
    await vi.advanceTimersByTimeAsync(499); // t=1499
    expect(r.calls).toEqual([1]);
    await vi.advanceTimersByTimeAsync(1); // t=1500: 1500 ms after 2 was noticed, not after 5 arrived
    expect(r.calls).toEqual([1, 3]);
    expect(s.seq.givenUp).toEqual([[2, 2]]);
    await vi.advanceTimersByTimeAsync(999); // t=2499
    expect(r.calls).toEqual([1, 3]);
    await vi.advanceTimersByTimeAsync(1); // t=2500: 1500 ms after 5's arrival showed 4 missing
    expect(r.calls).toEqual([1, 3, 5]);
    expect(s.seq.givenUp).toEqual([[2, 2], [4, 4]]);
    await Promise.all([p3, p5]);
  });

  it("uses the night's own gap_timeout_ms from its SESSION_START config", async () => {
    const start = clone(START);
    start.session_id = `T-GAP-${++counter}`;
    (start.config as Record<string, unknown>).gap_timeout_ms = 300;
    const s = createSession(start as unknown as BankEvent);
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    const p3 = submit(s, ev(s, 3), r.run(3));
    await vi.advanceTimersByTimeAsync(299);
    expect(r.calls).toEqual([1]);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.calls).toEqual([1, 3]);
    expect((await p3).status).toBe(200);
    expect(s.seq.givenUp).toEqual([[2, 2]]);
  });

  it('a duplicate after answering gets the identical stored answer without re-running', async () => {
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    const first = await submit(s, ev(s, 2), r.run(2));
    const again = await submit(s, ev(s, 2), r.run(2));
    expect(again).toEqual(first);
    expect(r.calls).toEqual([1, 2]);
  });

  it('a duplicate while the seq is still waiting shares the same answer', async () => {
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    const a = submit(s, ev(s, 3), r.run(3));
    const b = submit(s, ev(s, 3), r.run(3));
    await submit(s, ev(s, 2), r.run(2));
    expect(await a).toEqual(await b);
    expect(r.calls).toEqual([1, 2, 3]);
  });

  it('a duplicate that differs only in received_at or key order is the same payload', async () => {
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    const first = await submit(s, ev(s, 2, { customer: { id: 'C-1', segment: 'GENERAL' } }), r.run(2));
    const reordered = {
      customer: { segment: 'GENERAL', id: 'C-1' },
      ...ev(s, 2),
      received_at: '2026-12-10T23:09:59+06:00',
    } as BankEvent;
    expect(await submit(s, reordered, r.run(2))).toEqual(first);
  });

  it('same seq with a different payload is 409 PAYLOAD_MISMATCH (answered or waiting)', async () => {
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    await submit(s, ev(s, 2, { amount: 100 }), r.run(2));
    expect(await submit(s, ev(s, 2, { amount: 999 }), r.run(2))).toEqual({
      status: 409,
      body: { error: 'PAYLOAD_MISMATCH' },
    });
    void submit(s, ev(s, 4, { amount: 1 }), r.run(4));
    expect(await submit(s, ev(s, 4, { amount: 2 }), r.run(4))).toEqual({
      status: 409,
      body: { error: 'PAYLOAD_MISMATCH' },
    });
    await vi.advanceTimersByTimeAsync(1500);
  });

  it('a 422 takes its turn and its duplicate gets the same 422', async () => {
    const s = newSession();
    const fail = async (): Promise<HandlerResult> => ({ status: 422, body: { error: 'COMPILATION_FAILED' } });
    const first = await submit(s, ev(s, 1), fail);
    expect(first.status).toBe(422);
    expect(s.seq.nextSeq).toBe(2);
    expect(await submit(s, ev(s, 1), fail)).toEqual(first);
  });

  it('a stored answer cannot be changed by later mutation', async () => {
    const s = newSession();
    const body = { ...ACK_BODY, actions: [] as { type: 'FREEZE'; account_id: string }[] };
    const first = await submit(s, ev(s, 1), async () => ({ status: 200, body }));
    body.actions.push({ type: 'FREEZE', account_id: 'A-113' });
    expect((await submit(s, ev(s, 1), async () => ({ status: 200, body }))).body).toEqual(first.body);
    expect((first.body as typeof body).actions).toEqual([]);
  });

  it('a handler that throws does not wedge the night', async () => {
    const s = newSession();
    const r = recorder();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await submit(s, ev(s, 1), r.run(1));
    const boom = await submit(s, ev(s, 2), async () => {
      throw new Error('boom');
    });
    expect(boom.status).toBe(500);
    expect((await submit(s, ev(s, 3), r.run(3))).status).toBe(200);
    expect(r.calls).toEqual([1, 3]);
  });

  it('gap timeout uses the monotonic clock: a wall-clock jump does not fire it early', async () => {
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    let done = false;
    void submit(s, ev(s, 3), r.run(3)).then(() => (done = true));
    vi.setSystemTime(Date.now() + 3_600_000); // wall clock jumps 1 hour forward
    void submit(s, ev(s, 4), r.run(4)); // another early arrival re-arms the gap timer
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(done).toBe(true);
  });

  it('a slow handler: the request is answered 503 TIMEOUT by the deadline, the event still applies in turn', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    let finished = false;
    const slow = async (): Promise<HandlerResult> => {
      await new Promise((res) => setTimeout(res, 9000));
      finished = true;
      return { status: 200, body: ACK_BODY };
    };
    let answeredAt = -1;
    const p2 = submit(s, ev(s, 2), slow).then((x) => ((answeredAt = performance.now()), x));
    const start = performance.now();
    const p3 = submit(s, ev(s, 3), r.run(3)); // queued behind the slow one

    await vi.advanceTimersByTimeAsync(RESPONSE_DEADLINE_MS);
    expect(await p2).toEqual({ status: 503, body: { error: 'TIMEOUT' } });
    expect(answeredAt - start).toBeLessThanOrEqual(RESPONSE_DEADLINE_MS);
    expect(await p3).toEqual({ status: 503, body: { error: 'TIMEOUT' } }); // its own deadline too
    expect(finished).toBe(false);
    expect(r.calls).toEqual([1]); // 3 has not run: strictly one at a time

    await vi.advanceTimersByTimeAsync(2000);
    expect(finished).toBe(true);
    expect(r.calls).toEqual([1, 3]); // 3 still processed, in order
    expect(s.seq.nextSeq).toBe(4);
    // A duplicate repeats the answer the client actually got.
    expect(await submit(s, ev(s, 2), slow)).toEqual({ status: 503, body: { error: 'TIMEOUT' } });
  });

  it('a handler that never returns is abandoned after HANDLER_ABANDON_MS and the night goes on', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    const stuck = () => new Promise<HandlerResult>(() => {});
    void submit(s, ev(s, 2), stuck);
    const p3 = submit(s, ev(s, 3), r.run(3));
    await vi.advanceTimersByTimeAsync(HANDLER_ABANDON_MS - 1);
    expect(r.calls).toEqual([1]);
    await vi.advanceTimersByTimeAsync(1);
    expect(r.calls).toEqual([1, 3]);
    expect((await p3).status).toBe(503); // its own deadline passed while the night was stuck
    expect((await submit(s, ev(s, 4), r.run(4))).status).toBe(200); // back to normal
  });

  it('every request is answered within the deadline even when stuck behind a gap and a slow handler', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = newSession();
    await submit(s, ev(s, 1), async () => ({ status: 200, body: ACK_BODY }));
    const slow = () => new Promise<HandlerResult>((res) => setTimeout(() => res({ status: 200, body: ACK_BODY }), 7000));
    let answered = false;
    void submit(s, ev(s, 3), slow).then(() => (answered = true)); // waits 1.5 s gap, then runs 7 s
    await vi.advanceTimersByTimeAsync(RESPONSE_DEADLINE_MS);
    expect(answered).toBe(true);
  });

  it('a body that cannot be serialised is a 500 for that seq only: no crash, no second run', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    let runs = 0;
    const bad = async (): Promise<HandlerResult> => {
      runs++;
      return { status: 200, body: { ...ACK_BODY, facts: { big: 1n as unknown as number } } };
    };
    expect((await submit(s, ev(s, 2), bad)).status).toBe(500);
    expect((await submit(s, ev(s, 3), r.run(3))).status).toBe(200);
    expect(runs).toBe(1);
    expect(r.calls).toEqual([1, 3]);
  });

  it('a huge seq jump gives up the gap in O(1), without blocking the process', async () => {
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    const p = submit(s, ev(s, 1_000_000_000_000), r.run(1_000_000_000_000));
    const cpu = process.hrtime.bigint(); // real clock: the fake timers do not touch hrtime
    await vi.advanceTimersByTimeAsync(1500);
    expect((await p).status).toBe(200);
    expect(Number(process.hrtime.bigint() - cpu) / 1e6).toBeLessThan(200); // real ms, not frozen
    expect(s.seq.givenUp).toEqual([[2, 999_999_999_999]]);
    expect((await submit(s, ev(s, 5), r.run(5)))).toEqual({ status: 409, body: { error: 'STALE_SEQ' } });
  });

  it('a money event that already got 503 TIMEOUT is skipped in its turn; a non-money one still applies', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = newSession();
    const r = recorder();
    await submit(s, ev(s, 1), r.run(1));
    const slow = () => new Promise<HandlerResult>((res) => setTimeout(() => res({ status: 200, body: ACK_BODY }), 9000));
    void submit(s, ev(s, 2, { type: 'RULES_UPDATE' }), slow);
    const money = submit(s, ev(s, 3, { type: 'TRANSFER' }), r.run(3)); // queued behind the slow one
    const login = submit(s, ev(s, 4, { type: 'LOGIN' }), r.run(4));
    await vi.advanceTimersByTimeAsync(RESPONSE_DEADLINE_MS);
    expect(await money).toEqual({ status: 503, body: { error: 'TIMEOUT' } }); // at 7 s
    await vi.advanceTimersByTimeAsync(2000); // slow handler finishes at 9 s
    expect(await login).toEqual({ status: 503, body: { error: 'TIMEOUT' } });
    expect(r.calls).toEqual([1, 4]); // the TRANSFER never reached the engine; the LOGIN did
    expect(s.seq.nextSeq).toBe(5);
    expect(await submit(s, ev(s, 3, { type: 'TRANSFER' }), r.run(3))).toEqual({ status: 503, body: { error: 'TIMEOUT' } });
  });

  describe('transactions: a handler changes the night only if it succeeds', () => {
    const balance = (s: Session) => s.bank.balances.get('A-113');
    const ok = { status: 200 as const, body: ACK_BODY };

    it('successful changes are committed and seen by the next handler', async () => {
      const s = newSession();
      await submit(s, ev(s, 1), async (bank) => (bank.balances.set('A-113', 70000), ok));
      expect(balance(s)).toBe(70000);
      let seen: number | undefined;
      await submit(s, ev(s, 2), async (bank) => ((seen = bank.balances.get('A-113')), ok));
      expect(seen).toBe(70000);
    });

    it('an abandoned handler that finishes later cannot change anything', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const s = newSession();
      await submit(s, ev(s, 1), async () => ok);
      const historyBefore = s.bank.history.length;
      const late = async (bank: Session['bank']): Promise<HandlerResult> => {
        bank.balances.set('A-113', 1); // before the abandon
        await new Promise((r) => setTimeout(r, HANDLER_ABANDON_MS + 5000));
        bank.balances.set('A-113', 2); // long after it was abandoned
        bank.frozen.add('A-113');
        bank.history.push({ seq: 2, tsMs: 0, event: ev(s, 2) });
        return ok;
      };
      void submit(s, ev(s, 2), late);
      await vi.advanceTimersByTimeAsync(HANDLER_ABANDON_MS);
      expect(s.seq.nextSeq).toBe(3); // abandoned, night moved on
      let seen: number | undefined;
      await submit(s, ev(s, 3), async (bank) => ((seen = bank.balances.get('A-113')), ok));
      expect(seen).toBe(80000); // the next handler never saw the abandoned write

      await vi.advanceTimersByTimeAsync(10_000); // the abandoned handler now finishes
      expect(balance(s)).toBe(80000);
      expect(s.bank.frozen.has('A-113')).toBe(false);
      expect(s.bank.history.length).toBe(historyBefore);
    });

    it('a handler that throws part-way leaves no half-applied change', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const s = newSession();
      await submit(s, ev(s, 1), async () => ok);
      const res = await submit(s, ev(s, 2), async (bank) => {
        bank.balances.set('A-113', 5);
        throw new Error('half-way');
      });
      expect(res.status).toBe(500);
      expect(balance(s)).toBe(80000);
    });

    it('an answer that cannot be sent rolls its changes back', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const s = newSession();
      await submit(s, ev(s, 1), async () => ok);
      await submit(s, ev(s, 2), async (bank) => {
        bank.balances.set('A-113', 5);
        return { status: 200, body: { ...ACK_BODY, facts: { x: 1n as unknown as number } } };
      });
      expect(balance(s)).toBe(80000);
    });

    it('a slow handler that does finish (after its 503 deadline answer) is committed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const s = newSession();
      await submit(s, ev(s, 1), async () => ok);
      const p = submit(s, ev(s, 2, { type: 'RULES_UPDATE' }), async (bank) => {
        await new Promise((r) => setTimeout(r, 9000));
        bank.balances.set('A-113', 123);
        return ok;
      });
      await vi.advanceTimersByTimeAsync(9000);
      expect((await p).status).toBe(503);
      expect(balance(s)).toBe(123);
    });

    it('a money handler still running when the 503 deadline fires changes nothing', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const s = newSession();
      await submit(s, ev(s, 1), async () => ok);
      const p = submit(s, ev(s, 2, { type: 'TRANSFER' }), async (bank) => {
        await new Promise((r) => setTimeout(r, RESPONSE_DEADLINE_MS + 500));
        bank.balances.set('A-113', 1);
        return ok;
      });
      await vi.advanceTimersByTimeAsync(RESPONSE_DEADLINE_MS + 500);
      expect(await p).toEqual({ status: 503, body: { error: 'TIMEOUT' } });
      expect(balance(s)).toBe(80000);
      expect(s.seq.nextSeq).toBe(3);
      expect(await submit(s, ev(s, 2, { type: 'TRANSFER' }), async () => ok)).toEqual({
        status: 503,
        body: { error: 'TIMEOUT' },
      });
    });

    it('nights are isolated: the same account id in two nights never shares state', async () => {
      const a = newSession();
      const b = newSession();
      await submit(a, ev(a, 1), async (bank) => (bank.balances.set('A-113', 5), ok));
      await submit(b, ev(b, 1), async () => ok);
      expect(balance(a)).toBe(5);
      expect(balance(b)).toBe(80000);
    });

    it('state that cannot be cloned still works, without rollback', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const s = newSession();
      (s.bank as unknown as Record<string, unknown>).hook = () => {}; // functions are not cloneable
      await submit(s, ev(s, 1), async (bank) => (bank.balances.set('A-113', 7), ok));
      expect(balance(s)).toBe(7);
    });
  });

  it('one handler at a time per night, strictly increasing, many nights interleaved', async () => {
    const nights = Array.from({ length: 10 }, () => ({ s: newSession(), r: recorder(5) }));
    const all: Promise<HandlerResult>[] = [];
    for (const { s, r } of nights) {
      // A rush: all 30 events of every night arrive at once, shuffled.
      const seqs = Array.from({ length: 30 }, (_, i) => i + 1).sort(() => Math.random() - 0.5);
      for (const seq of seqs) all.push(submit(s, ev(s, seq), r.run(seq)));
    }
    await vi.advanceTimersByTimeAsync(10_000);
    const results = await Promise.all(all);
    expect(results.every((x) => x.status === 200)).toBe(true);
    for (const { r } of nights) {
      expect(r.calls).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
      expect(r.maxActive()).toBe(1);
    }
  });
});

// ---------- exhaustive validation: every type, every field ----------

describe('validation, exhaustive over all 15 event types', () => {
  const session = newSession(); // Night 0 config: account A-113
  const find = (id: string) => (id === session.id ? session : undefined);
  const customer = clone(TRANSFER.customer) as Record<string, unknown>;
  const base = { session_id: session.id, seq: 9, ts: '2026-12-10T23:40:00+06:00', received_at: '2026-12-10T23:40:02+06:00' };

  /** A correct example of every event type (fields from PS 7.3 - 7.7). */
  const samples: Record<string, Record<string, unknown>> = {
    ANALYST_VERDICT: { type: 'ANALYST_VERDICT', ref_seq: 6, verdict: 'FRAUD' },
    BENEFICIARY_ADD: { type: 'BENEFICIARY_ADD', customer, beneficiary: { account_id: 'X-771', bank: 'Eastern Bank', name: 'Rakib Traders' } },
    BILL_PAY: { type: 'BILL_PAY', customer, account_id: 'A-113', amount: 1200, biller_category: 'ELECTRICITY' },
    CARD_TXN: {
      type: 'CARD_TXN', customer, account_id: 'A-113', amount: 50, card_id: 'K-1',
      merchant: { id: 'M-1', category: 'GROCERY', country: 'BD' }, entry_mode: 'POS',
    },
    DEVICE_CHANGE: { type: 'DEVICE_CHANGE', customer, old_device_id: 'D-1', new_device_id: 'D-2' },
    LOGIN: { type: 'LOGIN', customer, device_id: 'D-1', geo: 'Dhaka', success: false },
    MFS_CASHOUT: { type: 'MFS_CASHOUT', customer, account_id: 'A-113', amount: 5000, agent_id: 'AG-1', geo: 'Dhaka', memo: 'ভাই cash' },
    PASSWORD_RESET: { type: 'PASSWORD_RESET', customer, device_id: 'D-1', method: 'SMS_OTP' },
    REMITTANCE_IN: { type: 'REMITTANCE_IN', customer, account_id: 'A-113', amount: 30000, source_country: 'AE' },
    RULES_UPDATE: { type: 'RULES_UPDATE', rules: clone((START.config as Record<string, unknown>).rules) },
    SALARY_CREDIT: { type: 'SALARY_CREDIT', customer, account_id: 'A-113', amount: 50000, source: 'ACME Ltd' },
    SESSION_END: { type: 'SESSION_END' },
    SIM_SWAP: { type: 'SIM_SWAP', customer },
    TRANSFER: { ...clone(TRANSFER), seq: 9 },
  };
  // The sample's own fields first, then this night's envelope on top (the TRANSFER sample is Night 0's).
  const event = (type: string): Record<string, unknown> => ({ ...clone(samples[type]!), ...clone(base) });
  const startEvent = (): Record<string, unknown> => clone(START);
  const run = (e: Record<string, unknown>) => {
    const r = validateEvent(e, e.type === 'SESSION_START' ? () => undefined : find);
    return r.ok ? 'OK' : r.error;
  };

  /** Every type-specific path of an event: objects, their fields, and the first element of arrays. */
  function paths(obj: unknown, prefix: string[] = []): string[][] {
    if (obj === null || typeof obj !== 'object') return [];
    const out: string[][] = [];
    for (const [k, v] of Object.entries(obj)) {
      const path = [...prefix, k];
      if (prefix.length === 0 && ['session_id', 'seq', 'type', 'ts', 'received_at'].includes(k)) continue;
      out.push(path);
      const opaque = k === 'rules'; // a ruleset is only checked for being an object (RL 1.1)
      if (opaque) continue;
      if (Array.isArray(v)) out.push(...paths({ 0: v[0] }, path));
      else out.push(...paths(v, path));
    }
    return out;
  }
  const get = (o: any, p: string[]) => p.reduce((n, k) => n[k], o);
  const set = (o: any, p: string[], v: unknown) => {
    const parent = get(o, p.slice(0, -1));
    if (v === DELETE && Array.isArray(parent)) parent.splice(Number(p.at(-1)), 1); // JSON arrays have no holes
    else if (v === DELETE) delete parent[p.at(-1)!];
    else parent[p.at(-1)!] = v;
  };
  const DELETE = Symbol('delete');
  const wrongType = (v: unknown) =>
    typeof v === 'string' ? 12345 : typeof v === 'number' ? '12345' : typeof v === 'boolean' ? 'true' : 'x';

  const ENUM_FIELDS = new Set(['segment', 'age_band', 'rail', 'entry_mode', 'verdict']);
  const TS_FIELDS = new Set(['night_start', 'night_end']);

  const cases: [string, string, () => Record<string, unknown>][] = [];
  const add = (name: string, make: () => Record<string, unknown>, expected: string) => cases.push([name, expected, make]);
  for (const type of [...Object.keys(samples), 'SESSION_START']) {
    const make = (): Record<string, unknown> => (type === 'SESSION_START' ? startEvent() : event(type));
    add(`${type}: the correct example`, make, 'OK');
    for (const p of paths(make())) {
      const name = `${type}: ${p.join('.')}`;
      const leaf = p.at(-1)!;
      const arrayElement = /^\d+$/.test(leaf); // removing the only account leaves [], which is valid
      const optional = p.join('.') === 'memo' || arrayElement;
      const nullable = p.join('.') === 'memo' || p.join('.') === 'counterparty.first_seen';
      add(`${name} removed`, () => { const e = make(); set(e, p, DELETE); return e; }, optional ? 'OK' : 'MISSING_FIELD');
      add(`${name} null`, () => { const e = make(); set(e, p, null); return e; }, nullable ? 'OK' : 'MISSING_FIELD');
      add(`${name} wrong type`, () => { const e = make(); set(e, p, wrongType(get(e, p))); return e; }, 'INVALID_FIELD');
      const v = get(make(), p);
      if (typeof v === 'number') {
        add(`${name} = -1`, () => { const e = make(); set(e, p, -1); return e; }, 'INVALID_FIELD');
        add(`${name} = 1.5`, () => { const e = make(); set(e, p, 1.5); return e; }, 'INVALID_FIELD');
      }
      if (ENUM_FIELDS.has(leaf)) add(`${name} = "NOPE"`, () => { const e = make(); set(e, p, 'NOPE'); return e; }, 'INVALID_FIELD');
      // PS 8.4: an unknown value ("unknown rail") is INVALID_FIELD. Values match exactly as listed (7.4 - 7.6).
      if (ENUM_FIELDS.has(leaf) && typeof v === 'string' && v.toLowerCase() !== v) {
        add(`${name} lower case`, () => { const e = make(); set(e, p, v.toLowerCase()); return e; }, 'INVALID_FIELD');
      }
      if (TS_FIELDS.has(leaf)) add(`${name} malformed`, () => { const e = make(); set(e, p, '2026-12-10 22:30:00'); return e; }, 'INVALID_FIELD');
      if (leaf === 'first_seen') add(`${name} malformed`, () => { const e = make(); set(e, p, '10/12/2026'); return e; }, 'INVALID_FIELD');
    }
    // Envelope, for every type.
    for (const f of ['session_id', 'seq', 'ts', 'received_at']) {
      add(`${type}: envelope ${f} removed`, () => { const e = make(); delete e[f]; return e; }, 'MISSING_FIELD');
      add(`${type}: envelope ${f} null`, () => { const e = make(); e[f] = null; return e; }, 'MISSING_FIELD');
      add(`${type}: envelope ${f} wrong type`, () => { const e = make(); e[f] = wrongType(e[f]); return e; }, 'INVALID_FIELD');
    }
    add(`${type}: type removed`, () => { const e = make(); delete e.type; return e; }, 'MISSING_FIELD');
    add(`${type}: type null`, () => { const e = make(); e.type = null; return e; }, 'MISSING_FIELD');
    // PS 7 "type": string + PS 8.4 INVALID_FIELD "wrong type" (agrees with test night T35).
    add(`${type}: type a number`, () => { const e = make(); e.type = 7; return e; }, 'INVALID_FIELD');
    add(`${type}: type in lower case`, () => { const e = make(); e.type = type.toLowerCase(); return e; }, 'UNKNOWN_TYPE');
    // A field the spec does not list for this type is ignored, whatever its value (PS 7.2).
    add(`${type}: unlisted fields ignored`, () => ({ ...make(), whatever: [null], ...(type === 'TRANSFER' || type === 'MFS_CASHOUT' ? {} : { memo: 5 }) }), 'OK');
    if (type !== 'SESSION_START') {
      add(`${type}: unknown night`, () => ({ ...make(), session_id: 'NO-SUCH-NIGHT' }), 'UNKNOWN_SESSION');
    }
    if (['BILL_PAY', 'CARD_TXN', 'MFS_CASHOUT', 'REMITTANCE_IN', 'SALARY_CREDIT', 'TRANSFER'].includes(type)) {
      add(`${type}: account not in the night`, () => ({ ...make(), account_id: 'A-999' }), 'UNKNOWN_ACCOUNT');
    }
  }

  it('covers every type with hundreds of cases', () => {
    expect(cases.length).toBeGreaterThan(400);
  });

  it.each(cases)('%s -> %s', (_name, expected, make) => {
    expect(run(make())).toBe(expected);
  });
});

// ---------- model-checked fuzzing of the sequencer ----------

/** Small deterministic PRNG (mulberry32), so every fuzz trial is reproducible from its seed. */
function prng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('sequencer fuzz: random nights, every guarantee checked', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: [...FAKE_CLOCK.toFake] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each(Array.from({ length: 100 }, (_, i) => i + 1))('seed %i', async (seed) => {
    const rand = prng(seed);
    const int = (lo: number, hi: number) => lo + Math.floor(rand() * (hi - lo + 1));
    const s = newSession();
    const N = int(4, 30);
    const lost = new Set<number>();
    const failing = new Set<number>();
    for (let q = 2; q < N; q++) {
      if (rand() < 0.12) lost.add(q);
      else if (rand() < 0.05) failing.add(q);
    }

    const calls: number[] = [];
    let active = 0;
    let overlapped = false;
    const run = (seq: number) => async (): Promise<HandlerResult> => {
      if (active++ > 0) overlapped = true;
      calls.push(seq);
      await new Promise((r) => setTimeout(r, int(0, 30)));
      active--;
      if (failing.has(seq)) throw new Error(`fuzz failure ${seq}`);
      return { status: 200, body: { ...ACK_BODY, matched_rules: [`seq-${seq}`] } };
    };

    type Kind = 'first' | 'dup' | 'mismatch' | 'late';
    const sent: { kind: Kind; seq: number; at: number; res?: HandlerResult; doneAt?: number }[] = [];
    const send = (kind: Kind, seq: number, extra: Record<string, unknown> = {}) => {
      const rec: (typeof sent)[number] = { kind, seq, at: performance.now() };
      sent.push(rec);
      void submit(s, ev(s, seq, extra), run(seq)).then((r) => {
        rec.res = r;
        rec.doneAt = performance.now();
      });
    };
    const settle = async () => {
      for (let i = 0; i < 1000 && sent.some((x) => !x.res); i++) await vi.advanceTimersByTimeAsync(10);
    };

    send('first', 1);
    await settle();
    let q = 2;
    while (q <= N) {
      const wave: number[] = [];
      for (let size = rand() < 0.4 ? 1 : int(2, 10); size > 0 && q <= N; size--) wave.push(q++);
      if (rand() < 0.6) wave.sort(() => rand() - 0.5); // out of order inside the wave
      for (const seq of wave) {
        if (lost.has(seq)) continue;
        send('first', seq);
        if (rand() < 0.15) send('dup', seq);
        if (rand() < 0.06) send('mismatch', seq, { amount: 999 });
        await vi.advanceTimersByTimeAsync(int(0, 100)); // stagger <= 100 ms (PS 6.2)
      }
      await settle();
      if (rand() < 0.2) {
        const again = int(1, q - 1);
        if (!lost.has(again)) send('dup', again); // a late duplicate of something already answered
        await settle();
      }
    }
    await vi.advanceTimersByTimeAsync(6000); // late copies come >= 4 s after their slot was given up
    for (const seq of lost) send('late', seq);
    await settle();

    // 1. Every request was answered, and within the deadline.
    for (const r of sent) {
      expect(r.res, `seq ${r.seq} (${r.kind}) never answered`).toBeDefined();
      expect(r.doneAt! - r.at).toBeLessThanOrEqual(RESPONSE_DEADLINE_MS);
    }
    // 2. The engine saw exactly the delivered seqs, once each, strictly in order, one at a time.
    const expectedCalls = Array.from({ length: N }, (_, i) => i + 1).filter((x) => !lost.has(x));
    expect(calls).toEqual(expectedCalls);
    expect(overlapped).toBe(false);
    // 3. Answers.
    const firstAnswer = new Map<number, HandlerResult>();
    for (const r of sent.filter((x) => x.kind === 'first')) {
      firstAnswer.set(r.seq, r.res!);
      if (failing.has(r.seq)) expect(r.res).toEqual({ status: 500, body: { error: 'INTERNAL_ERROR' } });
      else expect(r.res).toEqual({ status: 200, body: { ...ACK_BODY, matched_rules: [`seq-${r.seq}`] } });
    }
    for (const r of sent.filter((x) => x.kind === 'dup')) expect(r.res).toEqual(firstAnswer.get(r.seq));
    for (const r of sent.filter((x) => x.kind === 'mismatch')) {
      expect(r.res).toEqual({ status: 409, body: { error: 'PAYLOAD_MISMATCH' } });
    }
    for (const r of sent.filter((x) => x.kind === 'late')) {
      expect(r.res).toEqual({ status: 409, body: { error: 'STALE_SEQ' } });
    }
    // 4. Exactly the lost seqs were given up.
    const givenUp = s.seq.givenUp.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i));
    expect(givenUp.sort((a, b) => a - b)).toEqual([...lost].sort((a, b) => a - b));
    expect(s.seq.waiting.size).toBe(0);
  });
});

// ---------- resource hygiene, with real timers ----------

describe('resource hygiene (real timers)', () => {
  it('leaves no timers running once every request is answered', async () => {
    const timers = () => process.getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    const before = timers();
    const s = newSession();
    const ok = async (): Promise<HandlerResult> => ({ status: 200, body: ACK_BODY });
    await submit(s, ev(s, 1), ok);
    const all: Promise<HandlerResult>[] = [];
    for (let seq = 40; seq >= 2; seq--) all.push(submit(s, ev(s, seq), ok)); // fully reversed: gap timers armed, then cleared
    all.push(submit(s, ev(s, 7), ok)); // duplicate
    all.push(submit(s, ev(s, 8, { amount: 1 }), ok)); // mismatch
    await Promise.all(all);
    expect(timers()).toBe(before); // deadline, abandon and gap timers all cleared
  });
});

// ---------- gateway + the real engine pipeline ----------

describe('gateway + real pipeline: Night 0 over HTTP', () => {
  it('the engine receives Night 0 in exact seq order, duplicates are byte-identical', async () => {
    const app = buildServer();
    const sid = `NIGHT0-${Math.random().toString(36).slice(2)}`;
    const bySeq = (seq: number) => ({ ...clone(deliveries.find((e) => e.seq === seq)!), session_id: sid });
    const post = (e: Record<string, unknown>) => app.inject({ method: 'POST', url: '/decide', payload: e });

    const answers = new Map<number, { statusCode: number; body: string }>();
    for (const seq of [1, 2]) answers.set(seq, await post(bySeq(seq)));
    const [a4, a3] = await Promise.all([post(bySeq(4)), post(bySeq(3))]); // the ooo wave, 4 first
    answers.set(4, a4).set(3, a3);
    for (const seq of [5, 6, 7]) answers.set(seq, await post(bySeq(seq)));

    for (const [seq, a] of answers) {
      const rulesEvent = seq === 1 || seq === 5;
      expect(rulesEvent ? [200, 422] : [200], `seq ${seq}: ${a.body}`).toContain(a.statusCode);
    }
    const history = getSession(sid)!.bank.history.map((h) => h.seq);
    expect(history).toEqual([1, 2, 3, 4, 5, 6, 7]);

    const again = await post(bySeq(6));
    expect(again.statusCode).toBe(answers.get(6)!.statusCode);
    expect(again.body).toBe(answers.get(6)!.body);
    expect(getSession(sid)!.bank.history.length).toBe(7); // the duplicate never reached the engine
  });
});
