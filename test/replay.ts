/**
 * Owner: Member 4 (Testing).
 * Replays a night file (e.g. test/fixtures/night0.json) against a running service and
 * compares status + every graded field (decision, reason_codes, matched_rules, actions,
 * balance_after, each value inside facts). `explanation` is not compared.
 *
 * Usage:  npm run replay -- test/fixtures/night0.json [baseUrl]
 *         baseUrl defaults to http://localhost:3000
 *
 * TODO (Member 4):
 *  - Send "seq" deliveries one at a time, waiting for each answer.
 *  - Send each "ooo" block concurrently in the listed order (<= 100 ms stagger), like the grader.
 *  - Print a diff for every mismatch and a pass / fail summary.
 *  - Give each run a fresh session_id suffix so replays do not collide with old in-memory state.
 */
import { readFile } from 'node:fs/promises';

async function main(): Promise<void> {
  const [file, baseUrl = 'http://localhost:3000'] = process.argv.slice(2);
  if (!file) {
    process.stderr.write('Usage: npm run replay -- <night.json> [baseUrl]\n');
    process.exit(1);
  }
  const night = JSON.parse(await readFile(file, 'utf8')) as { night: string; deliveries: unknown[] };
  process.stdout.write(`Night ${night.night}: ${night.deliveries.length} deliveries -> ${baseUrl}\n`);
  // TODO (Member 4): implement replay + comparison.
}

void main();
