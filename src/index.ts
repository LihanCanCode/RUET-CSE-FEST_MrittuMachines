/**
 * Owner: Member 1 (Gateway). Process entry point.
 */
import { buildServer } from './gateway/server.js';

const DEFAULT_PORT = 3000;

async function main(): Promise<void> {
  const app = buildServer();
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  try {
    await app.listen({ port, host: '0.0.0.0' });
  } catch (error: unknown) {
    app.log.error(error, 'Failed to start server');
    process.exit(1);
  }
}

void main();
