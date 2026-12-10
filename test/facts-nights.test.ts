/**
 * Owner: Member 3 (Facts).
 * Facts regression over the 20 generated nights (test/fixtures/all_cases.json).
 *
 * It skips the rule compiler (Member 2) and uses each night's intended compiled rules, then runs every
 * valid event in seq order through the real engine, so only facts can make it fail. It checks every
 * value of the `facts` object of every expected response: same keywords, same values, null for missing.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type {
  BankEvent, BankState, CompiledRule, CompiledRuleset, RawRuleset, SessionConfig,
} from '../src/contract/types.js';
import { parseTs } from '../src/contract/time.js';
import { createBankState } from '../src/engine/bankState.js';
import { handleEvent } from '../src/engine/pipeline.js';

interface Delivery {
  event?: BankEvent;
  status: number;
  body: { facts?: Record<string, unknown> };
}

interface Night {
  night: string;
  rules_compiled?: Record<string, CompiledRule[]>;
  deliveries: Delivery[];
}

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/all_cases.json', import.meta.url), 'utf8'),
) as { nights: Night[] };

/**
 * The intended compiled ruleset for a raw ruleset version, in engine order.
 * The fixture's compiled rules often leave out priority and enabled: those come from the raw rule.
 */
function compiled(raw: RawRuleset, night: Night): CompiledRuleset | null {
  const list = night.rules_compiled?.[raw.version];
  if (!list) return null;
  const rawById = new Map(raw.rules.map((rule) => [rule.id, rule]));
  const rules = list.map((rule): CompiledRule => {
    const source = rawById.get(rule.id);
    return {
      ...rule,
      priority: source?.priority ?? rule.priority ?? 0,
      enabled: source?.enabled ?? rule.enabled ?? true,
      then: { ...rule.then, freeze: rule.then.freeze ?? false },
    };
  });
  rules.sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { version: raw.version, default: raw.default, rules };
}

function remember(bank: BankState, event: BankEvent): void {
  bank.history.push({ seq: event.seq, tsMs: parseTs(event.ts) ?? 0, event });
  bank.processed.set(event.seq, { event, decision: 'ACK' });
}

/** Replays one night and returns every facts value that differs from the expected response. */
async function factMismatches(night: Night): Promise<{ checked: number; mismatches: string[] }> {
  // First delivery of each seq that the grader treated as processed (200 or 422).
  const bySeq = new Map<number, Delivery & { event: BankEvent }>();
  for (const delivery of night.deliveries) {
    const event = delivery.event;
    if (!event || typeof event.seq !== 'number' || bySeq.has(event.seq)) continue;
    if (delivery.status === 200 || delivery.status === 422) bySeq.set(event.seq, { ...delivery, event });
  }

  let bank: BankState | null = null;
  let checked = 0;
  const mismatches: string[] = [];
  for (const seq of [...bySeq.keys()].sort((a, b) => a - b)) {
    const { event, status, body } = bySeq.get(seq)!;
    if (event.type === 'SESSION_START') {
      const config = event.config as SessionConfig;
      bank = createBankState(config);
      bank.ruleset = compiled(config.rules, night);
      remember(bank, event);
      continue;
    }
    if (!bank) break;
    if (event.type === 'RULES_UPDATE') {
      const next = compiled(event.rules as RawRuleset, night);
      if (next && status === 200) bank.ruleset = next;
      remember(bank, event);
      continue;
    }

    const result = await handleEvent(bank, event);
    const want = body.facts ?? {};
    const got = ('facts' in result.body ? result.body.facts : undefined) ?? {};
    for (const keyword of new Set([...Object.keys(want), ...Object.keys(got)])) {
      checked += 1;
      const w = keyword in want ? want[keyword] : 'ABSENT';
      const g = keyword in got ? (got as Record<string, unknown>)[keyword] : 'ABSENT';
      if (JSON.stringify(w) !== JSON.stringify(g)) {
        mismatches.push(`seq ${seq} ${event.type} ${keyword}: want ${JSON.stringify(w)}, got ${JSON.stringify(g)}`);
      }
    }
  }
  return { checked, mismatches };
}

describe('facts over the 20 generated nights', () => {
  const nights = fixture.nights.filter((night) => night.rules_compiled);

  it('the fixture still has its nights', () => {
    expect(nights.length).toBeGreaterThanOrEqual(20);
  });

  it.each(nights.map((night) => [night.night, night] as const))('%s: every facts value matches', async (_name, night) => {
    const { mismatches } = await factMismatches(night);
    expect(mismatches).toEqual([]);
  });

  it('checks hundreds of facts values in total', async () => {
    let total = 0;
    for (const night of nights) total += (await factMismatches(night)).checked;
    expect(total).toBeGreaterThan(700);
  });
});
