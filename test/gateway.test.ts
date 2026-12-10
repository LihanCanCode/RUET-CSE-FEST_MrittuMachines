/** Owner: Member 1 (Gateway). */
import { describe, it, expect } from 'vitest';
import { buildServer } from '../src/gateway/server.js';

describe('gateway', () => {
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

  it.todo('duplicate seq with same payload returns the first response');
  it.todo('duplicate seq with different payload returns 409 PAYLOAD_MISMATCH');
  it.todo('out-of-order seq waits for the missing seq');
  it.todo('missing seq is given up after gap_timeout_ms');
  it.todo('late copy of a given-up seq returns 409 STALE_SEQ');
});
