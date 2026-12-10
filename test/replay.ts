/**
 * Owner: Member 4 (Testing).
 * Replays night files against a running service and compares every graded field:
 * HTTP status / error code, decision, reason_codes, matched_rules, actions, balance_after,
 * and each value inside facts. `explanation` is never compared.
 *
 * Usage:
 *   npm run replay -- <file.json> [baseUrl] [--night <substr>] [--parallel] [--verbose]
 *   baseUrl defaults to http://localhost:3000
 *
 * Accepts a single night (test/fixtures/night0.json) or a multi-night file
 * ({ nights: [...] }: test/fixtures/all_cases.json, test/fixtures/rule_corpus.json).
 *
 * Waves (see the "format" field of all_cases.json):
 *   seq    send alone, wait for the answer
 *   ooo    consecutive deliveries with the same block: sent concurrently in listed order, 50 ms stagger
 *   burst  same as ooo with 10 ms stagger
 *   dup    a second copy of an earlier seq, sent alone
 *   late   wait delay_ms, then send alone
 *   raw_body (field) send that exact string as the body
 */
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

const REQUEST_TIMEOUT_MS = 10_000;
const LIMIT_MS = 8_000;
const STAGGER_MS: Record<string, number> = { ooo: 50, burst: 10 };

interface Delivery {
  event?: Record<string, unknown>;
  raw_body?: string;
  wave?: string;
  block?: number;
  delay_ms?: number;
  status: number;
  body: Record<string, unknown>;
  note?: string;
}

interface Night {
  night: string;
  deliveries: Delivery[];
}

interface Sent {
  idx: number;
  delivery: Delivery;
  status: number | null;
  body: unknown;
  ms: number;
  error?: string;
}

interface NightResult {
  night: string;
  lines: string[];
  warnings: string[];
  checks: number;
  failedChecks: number;
  failedDeliveries: number;
  timings: { night: string; idx: number; seq: unknown; type: unknown; ms: number }[];
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function parseArgs(argv: string[]) {
  const positional: string[] = [];
  let night: string | undefined;
  let parallel = false;
  let verbose = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--night') night = argv[++i];
    else if (a === '--parallel') parallel = true;
    else if (a === '--verbose') verbose = true;
    else positional.push(a);
  }
  return { file: positional[0], baseUrl: (positional[1] ?? 'http://localhost:3000').replace(/\/+$/, ''), night, parallel, verbose };
}

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v);
}

/** Deep equality on plain JSON values. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (typeof a === 'object') {
    if (Array.isArray(b)) return false;
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const ak = Object.keys(ao);
    const bk = Object.keys(bo);
    return ak.length === bk.length && ak.every((k) => Object.prototype.hasOwnProperty.call(bo, k) && same(ao[k], bo[k]));
  }
  return false;
}

async function waitForHealth(baseUrl: string): Promise<void> {
  const deadline = Date.now() + 30_000;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(5_000) });
      if (res.status === 200) return;
      last = `status ${res.status}`;
    } catch (e) {
      last = (e as Error).message;
    }
    await sleep(1_000);
  }
  throw new Error(`GET ${baseUrl}/health not ready after 30 s (${last})`);
}

async function send(baseUrl: string, idx: number, d: Delivery, runId: string): Promise<Sent> {
  let payload: string;
  if (typeof d.raw_body === 'string') {
    payload = d.raw_body;
  } else {
    const ev = { ...(d.event ?? {}) };
    if (typeof ev.session_id === 'string') ev.session_id = `${ev.session_id}-${runId}`;
    payload = JSON.stringify(ev);
  }
  const t0 = performance.now();
  try {
    const res = await fetch(`${baseUrl}/decide`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const text = await res.text();
    const ms = performance.now() - t0;
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = { __not_json__: text.slice(0, 200) };
    }
    return { idx, delivery: d, status: res.status, body, ms };
  } catch (e) {
    return { idx, delivery: d, status: null, body: null, ms: performance.now() - t0, error: (e as Error).message };
  }
}

/** Groups deliveries into sending steps: a single delivery, or a concurrent ooo/burst block. */
function steps(deliveries: Delivery[]): { idx: number; d: Delivery }[][] {
  const out: { idx: number; d: Delivery }[][] = [];
  for (let i = 0; i < deliveries.length; i++) {
    const d = deliveries[i]!;
    const prev = out.at(-1);
    const prevD = prev?.[0]?.d;
    const concurrent = d.wave === 'ooo' || d.wave === 'burst';
    if (concurrent && prev && prevD && prevD.wave === d.wave && prevD.block === d.block) prev.push({ idx: i, d });
    else out.push([{ idx: i, d }]);
  }
  return out;
}

function compare(s: Sent, nightName: string, verbose: boolean, res: NightResult): void {
  const d = s.delivery;
  const ev = d.event ?? {};
  const head = `[${nightName}] #${s.idx} seq=${show(ev.seq)} ${String(ev.type ?? (d.raw_body !== undefined ? 'RAW' : 'no-type'))} ${d.wave ?? 'seq'}`;
  const fails: string[] = [];
  const check = (field: string, expected: unknown, got: unknown) => {
    res.checks++;
    if (!same(expected, got)) {
      res.failedChecks++;
      fails.push(`${head} ${field}: expected ${show(expected)} got ${show(got)}`);
    }
  };

  if (s.status === null) {
    res.checks++;
    res.failedChecks++;
    fails.push(`${head} request: ${s.error ?? 'failed'} after ${Math.round(s.ms)} ms`);
  } else {
    check('status', d.status, s.status);
    if (s.ms > LIMIT_MS) {
      res.checks++;
      res.failedChecks++;
      fails.push(`${head} time: ${Math.round(s.ms)} ms > ${LIMIT_MS} ms`);
    }
    const exp = d.body ?? {};
    const got = (s.body && typeof s.body === 'object' ? s.body : {}) as Record<string, unknown>;
    if ('error' in exp) {
      check('error', exp.error, got.error);
    } else {
      for (const f of ['decision', 'reason_codes', 'matched_rules', 'actions']) check(f, exp[f], got[f]);
      if (typeof exp.balance_after === 'number') check('balance_after', exp.balance_after, got.balance_after);
      const ef = exp.facts;
      if (ef && typeof ef === 'object') {
        const gf = (got.facts && typeof got.facts === 'object' ? got.facts : {}) as Record<string, unknown>;
        for (const [k, v] of Object.entries(ef as Record<string, unknown>)) {
          res.checks++;
          const has = Object.prototype.hasOwnProperty.call(gf, k);
          if (!has || !same(v, gf[k])) {
            res.failedChecks++;
            fails.push(`${head} facts.${k}: expected ${show(v)} got ${has ? show(gf[k]) : 'absent'}`);
          }
        }
        for (const k of Object.keys(gf)) {
          if (!Object.prototype.hasOwnProperty.call(ef, k)) res.warnings.push(`${head} extra fact ${k}=${show(gf[k])}`);
        }
      }
    }
  }
  if (fails.length) {
    res.failedDeliveries++;
    for (const f of fails) res.lines.push(f);
    if (verbose && d.note) res.lines.push(`    note: ${d.note}`);
  }
  res.timings.push({ night: nightName, idx: s.idx, seq: ev.seq, type: ev.type ?? (d.raw_body !== undefined ? 'RAW' : 'no-type'), ms: s.ms });
}

async function runNight(n: Night, baseUrl: string, runId: string, verbose: boolean): Promise<NightResult> {
  const res: NightResult = { night: n.night, lines: [], warnings: [], checks: 0, failedChecks: 0, failedDeliveries: 0, timings: [] };
  for (const step of steps(n.deliveries)) {
    const first = step[0]!.d;
    if (first.wave === 'late') await sleep(first.delay_ms ?? 4_500);
    const stagger = STAGGER_MS[first.wave ?? ''] ?? 0;
    const pending = step.map(async ({ idx, d }, k) => {
      if (k > 0 && stagger) await sleep(stagger * k);
      return send(baseUrl, idx, d, runId);
    });
    const results = await Promise.all(pending);
    for (const s of results) compare(s, n.night, verbose, res);
  }
  return res;
}

function printNight(r: NightResult, verbose: boolean): void {
  for (const l of r.lines) process.stdout.write(`${l}\n`);
  if (verbose) for (const w of r.warnings) process.stdout.write(`  warn: ${w}\n`);
  const status = r.failedChecks === 0 ? 'PASS' : 'FAIL';
  const warn = r.warnings.length ? `, ${r.warnings.length} warnings` : '';
  process.stdout.write(
    `${status} ${r.night}: ${r.checks - r.failedChecks}/${r.checks} checks, ` +
      `${r.failedDeliveries} failing deliveries${warn}\n\n`,
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file) {
    process.stderr.write('Usage: npm run replay -- <file.json> [baseUrl] [--night <substr>] [--parallel] [--verbose]\n');
    process.exit(2);
  }
  const data = JSON.parse(await readFile(args.file, 'utf8')) as { nights?: Night[] } & Partial<Night>;
  const all: Night[] = Array.isArray(data.nights) ? data.nights : [{ night: data.night ?? 'night', deliveries: data.deliveries ?? [] }];
  const nights = args.night ? all.filter((n) => n.night.includes(args.night!)) : all;
  if (nights.length === 0) {
    process.stderr.write(`No night matches "${args.night}".\n`);
    process.exit(2);
  }
  const runId = randomBytes(2).toString('hex');
  process.stdout.write(`Replaying ${nights.length} night(s) from ${args.file} -> ${args.baseUrl} (run ${runId}${args.parallel ? ', parallel' : ''})\n\n`);
  await waitForHealth(args.baseUrl);

  let results: NightResult[];
  if (args.parallel) {
    results = await Promise.all(nights.map((n) => runNight(n, args.baseUrl, runId, args.verbose)));
    for (const r of results) printNight(r, args.verbose);
  } else {
    results = [];
    for (const n of nights) {
      const r = await runNight(n, args.baseUrl, runId, args.verbose);
      printNight(r, args.verbose);
      results.push(r);
    }
  }

  const checks = results.reduce((a, r) => a + r.checks, 0);
  const failed = results.reduce((a, r) => a + r.failedChecks, 0);
  const passedNights = results.filter((r) => r.failedChecks === 0).length;
  const slow = results.flatMap((r) => r.timings).sort((a, b) => b.ms - a.ms).slice(0, 5);
  process.stdout.write('Slowest requests:\n');
  for (const t of slow) process.stdout.write(`  ${Math.round(t.ms)} ms  [${t.night}] #${t.idx} seq=${show(t.seq)} ${String(t.type)}\n`);
  process.stdout.write(
    `\nTOTAL: ${passedNights}/${results.length} nights passed, ${checks - failed}/${checks} checks passed, ${failed} failed\n`,
  );
  process.exitCode = failed === 0 ? 0 : 1;
}

main().catch((e: unknown) => {
  process.stderr.write(`replay error: ${(e as Error).message}\n`);
  process.exitCode = 2;
});
