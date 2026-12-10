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
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'warn' },
    // "https://host/" + "/decide" gives "//decide"; "/decide/" is also common. Both must still reach
    // the routes, or every request of the evaluation would be a 404.
    routerOptions: { ignoreTrailingSlash: true, ignoreDuplicateSlashes: true },
  });

  // Parse every body ourselves (any content type) so bad JSON becomes 400 MALFORMED_JSON, not a
  // Fastify error.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'string' }, (_req, body, done) => {
    try {
      done(null, JSON.parse(body as string, dropProtoKeys));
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

/**
 * Fastify's own JSON parser guards against prototype poisoning; ours must too. A "__proto__" key is
 * dropped: it is a field the spec does not list, which must be ignored anyway (PS 7.2), and it can
 * never reach code that might copy it onto a prototype.
 */
function dropProtoKeys(key: string, value: unknown): unknown {
  return key === '__proto__' ? undefined : value;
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

  // The sequencer passes the handler its own draft of the night state (commit on success only).
  return submit(session, event, (bank) => handleEvent(bank, event));
}
