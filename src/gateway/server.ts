/**
 * Owner: Member 1 (Gateway).
 * HTTP layer: GET /health, POST /decide. Spec: PS 5, PS 8.4.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import type { HandlerResult } from '../contract/types.js';
import { validateEvent } from './validate.js';
import { getSession, createSession } from './sessionStore.js';
import { submit } from './sequencer.js';
import { handleEvent } from '../engine/pipeline.js';

/** Marker returned by the body parser when the body is not valid JSON. */
const MALFORMED = Symbol('MALFORMED_JSON');

export function buildServer(): FastifyInstance {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'warn' } });

  // Parse every body ourselves so bad JSON becomes 400 MALFORMED_JSON, not a Fastify error.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'string' }, (_req, body, done) => {
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(null, MALFORMED);
    }
  });

  app.get('/health', async () => ({ status: 'ok' }));

  app.post('/decide', async (request, reply) => {
    const result = await decide(request.body);
    return reply.code(result.status).send(result.body);
  });

  return app;
}

/** Validate -> find/create session -> sequence -> pipeline. */
async function decide(raw: unknown): Promise<HandlerResult> {
  if (raw === MALFORMED || raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { status: 400, body: { error: 'MALFORMED_JSON' } };
  }

  const validation = validateEvent(raw as Record<string, unknown>, getSession);
  if (!validation.ok) {
    return { status: validation.status, body: { error: validation.error } };
  }

  const event = validation.event;
  const session =
    event.type === 'SESSION_START' ? createSession(event) : getSession(event.session_id);
  if (!session) {
    return { status: 400, body: { error: 'UNKNOWN_SESSION' } };
  }

  return submit(session, event, () => handleEvent(session.bank, event));
}
