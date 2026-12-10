/**
 * Owner: Member 4 (Testing).
 * Parser-only audit: runs the strict rule parser (no LLM) over every rule text with a known answer
 * (test/fixtures/rule_corpus.json + the rulesets of test/fixtures/all_cases.json) and counts
 *   ok       parser sure, validator passes, same meaning as expected
 *   WRONG    parser sure but a different meaning  <- must stay 0
 *   unsure   parser not sure -> the compiler would ask the LLM
 *   rejected parser sure but the validator rejects it -> LLM
 * Meaning is compared after flattening nested all/any and treating every non-table fact as "undefined".
 *
 * Usage:  npx tsx test/parserAudit.ts [report.md]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseRule } from '../src/rules/parser.js';
import { checkRule } from '../src/rules/compiler.js';
import { isTableKeyword } from '../src/contract/keywords.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const EVENT = new Set(['type','amount','account_id','customer.id','customer.segment','customer.age_band','customer.account_age_days','customer.last_active_days','customer.avg_monthly_out','customer.home_geo','geo','device_id','rail','memo','counterparty.account_id','counterparty.bank','counterparty.name','counterparty.first_seen','agent_id','card_id','merchant.id','merchant.category','merchant.country','entry_mode','biller_category','source','source_country','success','old_device_id','new_device_id','method','beneficiary.account_id','beneficiary.bank','beneficiary.name','ref_seq','verdict'].map((p) => `event.${p}`));

type C = any;
function norm(c: C): C {
  if (c && 'all' in c) return group('all', c.all);
  if (c && 'any' in c) return group('any', c.any);
  if (c && 'not' in c) return { not: norm(c.not) };
  const fact = isTableKeyword(c.fact) || EVENT.has(c.fact) ? c.fact : 'UNDEFINED';
  return { fact, op: c.op, value: c.op === 'is_missing' ? null : c.value };
}
function group(kind: 'all' | 'any', kids: C[]): C {
  const flat: C[] = [];
  for (const k of kids.map(norm)) if (k && kind in k) flat.push(...k[kind]); else flat.push(k);
  if (flat.length === 1) return flat[0];
  return { [kind]: flat };
}
const canon = (x: unknown) => JSON.stringify(x, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
const key = (r: C) => canon({ when: norm(r.when), then: { decision: r.then.decision, reason: r.then.reason, freeze: !!r.then.freeze }, stop: r.stop });

const items: { src: string; id: string; text: string; exp: C }[] = [];
const corpus = JSON.parse(readFileSync(`${REPO}/test/fixtures/rule_corpus.json`, 'utf8'));
for (const g of corpus.groups) for (const v of g.variants) items.push({ src: g.category, id: v.vid, text: v.text, exp: g.compiled });
const cases = JSON.parse(readFileSync(`${REPO}/test/fixtures/all_cases.json`, 'utf8'));
for (const n of cases.nights) {
  for (const d of n.deliveries) {
    const rs = d.event?.type === 'SESSION_START' ? d.event.config?.rules : d.event?.type === 'RULES_UPDATE' ? d.event.rules : null;
    if (!rs || d.status !== 200 || d.wave === 'dup') continue;
    const exp = n.rules_compiled?.[rs.version] ?? [];
    for (const r of rs.rules) {
      const e = exp.find((x: C) => x.id === r.id);
      if (e) items.push({ src: `night:${n.night}`, id: `${n.night}/${rs.version}/${r.id}`, text: r.text, exp: e });
    }
  }
}

const seen = new Set<string>();
const stats = new Map<string, { ok: number; wrong: number; unsure: number; rejected: number }>();
const wrong: string[] = [];
const unsure: string[] = [];
for (const it of items) {
  if (seen.has(it.text)) continue;
  seen.add(it.text);
  const cat = it.src.startsWith('night:') ? 'all_cases' : it.src;
  const s = stats.get(cat) ?? { ok: 0, wrong: 0, unsure: 0, rejected: 0 };
  stats.set(cat, s);
  let p;
  try { p = parseRule(it.text); } catch (e) { p = { rule: null, sure: false, problems: [`threw ${String(e)}`] }; }
  if (!p.rule || !p.sure) { s.unsure++; unsure.push(`${it.id}\t${p.problems.join('; ')}\t${it.text}`); continue; }
  const probs = checkRule(it.text, p.rule);
  if (probs.length) { s.rejected++; unsure.push(`${it.id}\tVALIDATOR: ${probs.join('; ')}\t${it.text}`); continue; }
  if (key(p.rule) === key(it.exp)) s.ok++;
  else { s.wrong++; wrong.push(`${it.id}\n  TEXT: ${it.text}\n  EXPECTED: ${canon(norm(it.exp.when))} ${canon(it.exp.then)} stop=${it.exp.stop}\n  PARSER:   ${canon(norm(p.rule.when))} ${canon(p.rule.then)} stop=${p.rule.stop}`); }
}
let tot = { ok: 0, wrong: 0, unsure: 0, rejected: 0 };
console.log('category           ok  wrong unsure rejected');
for (const [c, s] of stats) {
  console.log(`${c.padEnd(18)} ${String(s.ok).padStart(3)} ${String(s.wrong).padStart(6)} ${String(s.unsure).padStart(6)} ${String(s.rejected).padStart(8)}`);
  tot = { ok: tot.ok + s.ok, wrong: tot.wrong + s.wrong, unsure: tot.unsure + s.unsure, rejected: tot.rejected + s.rejected };
}
console.log(`TOTAL ${seen.size} texts: ok ${tot.ok}, WRONG ${tot.wrong}, unsure ${tot.unsure}, rejected ${tot.rejected}`);
const out = process.argv[2];
if (out) writeFileSync(out, `# Parser audit\n\n## WRONG (parser sure, answer differs) — ${wrong.length}\n\n${wrong.join('\n\n')}\n\n## UNSURE / REJECTED (go to LLM) — ${unsure.length}\n\n${unsure.join('\n')}\n`);
