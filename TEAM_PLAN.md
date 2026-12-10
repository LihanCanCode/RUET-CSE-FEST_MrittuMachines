# Team Plan — Night Watch (Mission 01)

**Goal:** `POST /decide` returns exactly the expected response for every event. Accuracy first.
Speed only matters as a hard limit: every request must finish in **< 8 s**.

---

## 1. Zero-conflict rules (read first)

1. **Every file has exactly one owner.** You only edit files you own (table below). Nobody else touches them.
2. **`src/contract/*` is FROZEN.** These are the shared types and constants everyone codes against.
   If you think it must change, tell the team leader. Only the leader edits it, and announces it.
3. **`package.json` / `package-lock.json` belong to the leader.** Need a dependency? Ask the leader to add it.
   Do **not** run `npm install <pkg>` on your branch, because the lockfile will conflict.
4. **One branch per member**, created from `main` after the skeleton commit:
   `m1-gateway`, `m2-rules`, `m3-facts`, `m4-engine`.
5. **Merging:** the leader merges branches into `main`. Because the file sets don't overlap, merges are conflict-free.
   Pull `main` into your branch often (`git pull origin main`) to get the others' work.
6. Need something from another module? **Call its exported function**. Don't copy its code and don't edit its file.
   If the function is still a stub, write your test with a hand-made value and move on.

---

## 2. File ownership

| Owner | Files |
|---|---|
| **Leader** (frozen) | `src/contract/types.ts`, `src/contract/constants.ts`, `src/contract/keywords.ts`, `src/contract/time.ts`, `package.json`, `package-lock.json`, `tsconfig.json`, `.gitignore`, `README.md`, `TEAM_PLAN.md` |
| **Member 1 — Gateway** | `src/index.ts`, `src/gateway/server.ts`, `src/gateway/validate.ts`, `src/gateway/sequencer.ts`, `src/gateway/sessionStore.ts`, `test/gateway.test.ts` |
| **Member 2 — Rules** | `src/rules/compiler.ts`, `src/rules/evaluator.ts`, `src/rules/engine.ts`, any new `src/rules/*.ts`, `test/rules.test.ts` |
| **Member 3 — Facts** | `src/facts/lookup.ts`, `src/facts/builtins.ts`, `src/facts/features.ts`, any new `src/facts/*.ts`, `test/facts.test.ts` |
| **Member 4 — Engine & Ledger + Testing** | `src/engine/bankState.ts`, `src/engine/pipeline.ts`, `src/engine/ledger.ts`, `src/engine/explain.ts`, any new `src/engine/*.ts`, `test/pipeline.test.ts`, `test/replay.ts`, `test/fixtures/*` |

New files go **inside your own folder only**.

---

## 3. How the modules connect

```
POST /decide
  └─ gateway/server.ts      parse JSON → validateEvent() → get/create Session
       └─ gateway/sequencer.ts   submit(): order by seq, duplicates, gap timeout, per-night queue
            └─ engine/pipeline.ts    handleEvent(bank, event)   ← validated, in order, not a duplicate
                 ├─ rules/compiler.ts   compileRuleset()          (SESSION_START, RULES_UPDATE)
                 └─ engine/ledger.ts    handleMoneyIn / handleMoneyOut / handleVerdict
                      ├─ facts/lookup.ts   createFactLookup(event, bank) → (keyword) => value
                      ├─ rules/engine.ts   runRules(ruleset, lookup) → decision, reasons, matched, freeze
                      └─ rules/evaluator.ts factsRead(condition) → which facts to echo in `facts`
```

| Function | Owner | Signature (in the file) |
|---|---|---|
| `validateEvent` | M1 | `(raw, findSession) → { ok, event } \| { ok:false, status:400, error }` |
| `submit` | M1 | `(session, event, run) → Promise<HandlerResult>` |
| `compileRuleset` | M2 | `(RawRuleset) → Promise<CompileResult>` |
| `evaluate` | M2 | `(Condition, FactLookup) → boolean` |
| `runRules` | M2 | `(CompiledRuleset, FactLookup) → RuleRunResult` |
| `factsRead` | M2 | `(Condition) → string[]` (done) |
| `createFactLookup` | M3 | `(event, bank) → FactLookup` (wiring done) |
| `computeBuiltin` / `computeFeature` | M3 | `(keyword, event, bank) → FactValue` |
| `createBankState` | M4 | `(SessionConfig) → BankState` (done) |
| `handleEvent` | M4 | `(bank, event) → Promise<HandlerResult>` (wiring done) |

`FactValue` = `string | number | boolean | null | undefined` — **`undefined` means MISSING**.

---

## 4. Tasks per member

### Member 1 — Gateway (Concurrency 12 + Out-of-order 12 + Idempotency 9 + Validation 7 + Isolation 6)
Spec: PS 5, 6, 6.2, 7, 8.4, 12.
- [ ] `validate.ts`: all 400 codes (`MISSING_FIELD`, `INVALID_FIELD`, `UNKNOWN_TYPE`, `UNKNOWN_SESSION`, `UNKNOWN_ACCOUNT`), using `REQUIRED_FIELDS`, `RAILS`, `ENTRY_MODES`, `VERDICTS`, `parseTs`.
- [ ] `sequencer.ts`: hold requests for missing seqs, `gap_timeout_ms` give-up, duplicates → same stored response, `409 PAYLOAD_MISMATCH`, `409 STALE_SEQ`. Only 200/422 take a seq's turn; 400 changes nothing.
- [ ] Concurrency: many nights at once; one night = strictly one event at a time.
- [ ] Deployment (Railway / always-on), confirm `GET /health` over public HTTPS.

### Member 2 — Rules (Rule engine 14, and it affects everything)
Spec: RL 1.1–1.8, RL 2.
- [ ] `compiler.ts`: English → `CompiledRule` with a strict parser and an LLM fallback (§5.1). Outcome words are fixed (RL 1.7 table). Cache by text.
- [ ] `evaluator.ts`: all operators with strict typing (RL 1.4 "missing facts and type mismatches").
- [ ] `engine.ts`: priority order, `stop`, collect matches, default when none matched.
- [ ] Unit tests: the three Night 0 rule texts must compile to the JSON in RL 1.7 (page 8).

### Member 3 — Facts (Facts & features 18)
Spec: RL 1.5, 1.6, RL 2 (built-in facts + features table).
- [ ] `builtins.ts`: the 8 built-in facts.
- [ ] `features.ts`: all features in `contract/keywords.ts` (`FEATURES`). Watch for: same key as the current event; window `[t−W, t]` both ends included; "current event counts" vs not; "0 if none" vs "missing if none".
- [ ] Unit tests with small hand-built histories.

### Member 4 — Engine & Ledger + Testing (Ledger 10 + Consequences 12)
Spec: PS 10.1–10.5, PS 8.2.
- [ ] `ledger.ts`: money in, money-out pipeline steps 2–7, holds, hourly capacity (Dhaka hour), freeze, analyst verdicts, `fraudPayees`.
- [ ] `facts` in the response: every non-`event.*` table keyword read by **enabled** rules of the live ruleset.
- [ ] `explanation` on every money event (`explain.ts`).
- [ ] `test/replay.ts`: replay `test/fixtures/night0.json` against a URL and diff every graded field. Then write extra test nights (frozen account, insufficient funds, HOLD capacity, verdicts, duplicates, late events).

### 4.1 Working in parallel

**Everyone starts now. Nobody waits for anyone.** Every module has fixed function signatures, so you write
and unit-test your part against fakes.

| Member | How to test without the others |
|---|---|
| **1, Gateway** | Fake events into `validateEvent` / `submit`. Pass a fake `run()` that returns `ACK`, so ordering, duplicates and timeouts are testable with no engine. |
| **2, Rules** | Compiler: English text in, expected JSON out (the three Night 0 rules are in RL 1.7). Evaluator: hand-written condition + a fake `lookup` returning fixed values. |
| **3, Facts** | A small fake `BankState` with a hand-made `history` array, then e.g. `computeFeature('f.failed_logins_45m', event, bank)` and check the number. |
| **4, Engine** | Ledger logic (balances, holds, capacity, freeze, verdicts) with a fake `runRules` result. Write the replay script now and run it against the stub server. |

**Where it becomes sequential: integration only.**

```
Member 3 (facts) ──┐
                   ├──► Member 4 (ledger uses facts + rules) ──► Night 0 end-to-end
Member 2 (rules) ──┘                                                ▲
Member 1 (gateway: ordering, validation) ───────────────────────────┘
```

- Night 0 passes end-to-end only when all four parts work (target ~8:30 PM).
- Member 4 is last in the chain: the real pipeline needs `runRules` (M2) and `createFactLookup` (M3).
  Until then, test against fakes and build the replay script.
- Member 2 is the biggest risk (the parser). Whoever finishes early helps there, e.g. writing test
  sentences, but in their **own** test file, not in `src/rules/`.

**Rules for staying parallel:**
1. **Merge small and often.** Push working pieces to your branch; the leader merges into `main` about every
   45 min. Then `git pull origin main` so you run against the others' latest real code.
2. **Don't wait. Fake it.** If a function you call is still a stub, hard-code a value in your test and move on.
3. **Integration checkpoint ~8:00–8:30 PM:** merge everything, run
   `npm run replay -- test/fixtures/night0.json`, fix whatever does not match.

---

## 5. Open questions (decide together, write the answer here)

- [x] **Rule translation:** strict hand-written parser first, LLM API as fallback → see §5.1. _LLM provider: decided later._
- [ ] Several rules match with different decisions: which decision wins? (M2) → _decision:_
- [ ] Duplicate detection: is `received_at` part of the "same payload"? (M1) → _decision:_
- [ ] Order of validation checks when building errors (M1) → _decision:_

### 5.1 Rule translation: strict parser + LLM fallback (Member 2)

```
rule text ─► cache hit? ─► yes: reuse
               │ no
               ▼
           strict parser ─► passes checks? ─► yes: use it, cache it
               │ fails
               ▼
           LLM API (timeout 4–5 s) ─► passes checks? ─► yes: use it, cache it
                                         │ no / timeout
                                         ▼
                                   422 COMPILATION_FAILED
```

**The parser must know when it fails.** A wrong rule that the parser accepts is worse than a failure,
because the LLM is never asked. So the parser rejects (→ LLM) when:
1. **Any word is left over** after parsing. Every part of the sentence must be accounted for. No guessing.
2. A fact phrase matches **zero or more than one** keyword.
3. Structure is off: not exactly one decision, invalid reason, freeze on a non-DECLINE rule,
   stop/continue not stated (RL 1.7 says it is always said).

**Phrase list (the "huge list"):** outcome words, the boundary words (`X or more`, `at least X`, `X or less`,
`no more than X`, `more than X`, `less than X`), not/missing words, list words, grouping words
(`both … and …`, `either … or …`, `all of these:`, `any one of these:`, `it is not the case that …`), enum
plain words (`sent by RTGS`, `elderly customers`, `aged 60 or more`), and a phrase entry for every built-in fact
and feature in `contract/keywords.ts`. All from RL 1.7 and RL 2.

**LLM fallback rules:**
- Prompt contains the keyword table + RL 1.7 conventions; output is JSON only, temperature 0.
- Its output goes through the **same checks** as the parser (only `event.*` or table keywords, valid enums).
- Something the table does not define (RL 1.1, on purpose, e.g. "a risk score") → a placeholder fact name
  that resolves to MISSING. **Never** 422 for this, and never guess the nearest keyword.
- One call per failed rule, all **in parallel**, hard timeout **4–5 s**, no retry chains.
- API key only from an environment variable (never in the repo).
- **Log every fallback.** Each one shows a phrase missing from the parser's list: add it.

**Cache by rule text** so a repeated text (same rule in a later `RULES_UPDATE`, duplicate delivery) never recompiles.

### 5.2 The 8-second budget (per `/decide` request)

Everything counts: network both ways, waiting in the night's queue, waiting for a missing seq
(max `gap_timeout_ms` = 1.5 s), and rule compilation. Features + rules + ledger take milliseconds.
Worst case ≈ 1.5 s gap wait + 4–5 s LLM fallback + network, so:
- LLM timeout 4–5 s, parallel calls, no retry chains.
- Never wait longer than `gap_timeout_ms` for a missing event.
- Deploy in a region close to Bangladesh (Singapore).
- No heavy synchronous work: all nights share one Node process.

---

## 6. Timeline (BST)

| By | Milestone |
|---|---|
| 6:45 PM | Skeleton committed to `main`, deployed, `/health` = 200 on the public URL |
| 8:30 PM | Night 0 passes end-to-end through the deployed service |
| 9:30 PM | **Feature freeze.** Only bug fixes after this |
| 9:45 PM | README final (tech stack, AI tools), video recorded, final deploy, note the commit hash, submit the form |
| 10:05 PM | Repo made public |
| After 10 PM | **No commits, no redeploys** until finalists are announced (14 Dec, 10 PM) |

---

## 7. Git cheat sheet

```bash
# once, after the leader pushes the skeleton
git clone https://github.com/LihanCanCode/RUET-CSE-FEST_MrittuMachines.git
cd RUET-CSE-FEST_MrittuMachines && npm install
git checkout -b m2-rules            # your branch name

# while working
git add src/rules test/rules.test.ts   # only YOUR files
git commit -m "feat: evaluator operators"
git push -u origin m2-rules
git pull origin main                # get others' merged work

# before pushing, always
npm run typecheck && npm test
```
