# Rules module (Member 2): how it works

English rule text → compiled rule → evaluated on every money-out event.
**At runtime the strict parser goes first and the LLM is only a fallback.** A rule is accepted only if it passes the validator.

```
text → runtime cache → parser (sure + valid?) ─► done            (~1 ms)
                     → LLM, 2 models in parallel (valid?) ─► done (~1.5–5 s)
                     → otherwise ─────────────────────────► 422 COMPILATION_FAILED
```

## Files (`src/rules/`)

| File | Stage | What it does |
|---|---|---|
| `compiler.ts` | entry | `compileRuleset()`: cache → parser → validator → LLM → 422. Failures are not cached. |
| `normalize.ts` | 1 | Quoted values → `⟦0⟧…` (kept exact), apostrophes, spaces, lower-case |
| `outcome.ts` | 2 | Decision / reason / freeze / stop from the fixed RL 1.7 words; returns the condition text |
| `structure.ts` | 3 | `all` / `any` / `not` tree. Tries every split the grouping words allow; **exactly one** full reading = sure |
| `leaf.ts` | 4 | Operator + value + implicit leaves ("never paid before", "sent by RTGS", "aged 60 or more") |
| `factMatch.ts` + `factTable.ts` | 5 | Fact phrase → keyword by **properties** (measure, kinds, key, window, current, filter, target). Leftover meaningful word or ≠ 1 match = unsure |
| `validator.ts` | 6 | Keywords, operators, value types, outcome; cross-check numbers and quoted values against the text |
| `llm.ts` + `keywordDocs.ts` | 7 | Gemini fallback. Prompt = RL 1.7 conventions + keyword table + Night 0 examples |
| `evaluator.ts`, `engine.ts` | run | RL 1.4 operators (strict types), rule order, stop, default |
| `log.ts` | — | One stderr JSON line per compiled rule (`source: parser / llm / failed`) |

## Key decisions
- **Implicit leaf rule:** words that describe a fact belong to it. "it's a transfer to a payee they have never paid before" is ONE leaf (`counterparty.is_new eq true`), matching the official Night 0 compile.
- **Plain lists are flat:** "A, and B, and either C or D" → `all[A, B, any[C, D]]`. Only "both / either / headers" create nested groups.
- **Undefined window** of a known family (e.g. 40 min) → a name outside the table → reads as missing (RL 1.6 item 5).
- **Undefined concept** (e.g. "risk score") → parser unsure → LLM → `undefined.<name>` → reads as missing.
- **Several matching rules (team decision, confirmed):** the most severe decision wins (DECLINE > HOLD > APPROVE); `matched_rules` lists every matched rule; reasons in evaluation order without duplicates, NONE dropped when a real reason exists. Based on PS 10.2 step 6 ("the final decision … any matched DECLINE rule"). Example: HOLD (mule) + DECLINE (scam), no stop → `DECLINE`, `["MULE_ACTIVITY","SOCIAL_ENGINEERING_SCAM"]`.
- **No preloaded answers.** The cache only holds texts compiled while the server runs.

## Configuration (environment variables)
| Variable | Default | Meaning |
|---|---|---|
| `GEMINI_API_KEYS` | — | Comma-separated keys (one per teammate project = one free quota each). Locally in `.env` (git-ignored); on the host as an env var |
| `GEMINI_API_KEY` | — | A single key; added to the pool. At least one of the two is needed for the fallback |
| `GEMINI_MODELS` | `gemini-2.5-flash,gemini-2.5-flash-lite` | Every key x model pair is a slot. Attempts alternate model, each on another key |
| `LLM_TIMEOUT_MS` | `6500` | Whole LLM step for one rule, all attempts included (8 s request limit) |
| `LLM_HEDGE_MS` | `2000` | No answer yet: race the next slot. A 429 / 503 / error moves on at once; a 429 slot rests for Google's retry delay |
| `LLM_THINKING_BUDGET` | `512` | Thinking for 2.5 models (0 is faster but measured less accurate) |
| `RULES_LOG` | on | `off` silences the log lines: one per compiled rule (`rule-compile`) and one per LLM call (`llm-call`: model, key number, outcome, ms; never the key) |

## Tests
- `npm test`: evaluator, engine, validator, **parser on the 3 official Night 0 texts**, on `test/rules.paraphrase.ts` (mixed phrasings) and on `test/rules.features.ts` (every feature and built-in fact at least once). Both sets are team-written, not official.
- `RUN_LLM=1 npm test`: also calls the LLM (needs the key).
- Current parser score (no LLM):
  - gold + paraphrases: **28 solved, 1 unsure (→ LLM), 0 wrong**;
  - feature coverage set: **72 solved, 3 unsure (→ LLM), 0 wrong** (75 texts);
  - teammates' corpora (`test/fixtures/rule_corpus.json` + Member 3's `test/facts-rule-sentences.cases.ts`): **573 solved, 296 unsure (→ LLM), 0 wrong** (869 texts).
- Deliberately unsure: "in the 30 minutes before this one" with no "including / not counting this one" when both `f.out_sum_30m` and `f.out_sum_30m_inc` exist. The parser never guesses inclusion.

## Improving it
1. Watch the `rule-compile` log lines with `"source":"llm"`: each shows a phrasing the parser missed.
2. Add the phrase to `factTable.ts` (direct phrases / filler), `factMatch.ts` (kinds/keys/measures) or `leaf.ts` (implicit leaves / operators).
3. Add the text to `test/rules.paraphrase.ts` (or `test/rules.features.ts`) and keep **wrong = 0**.
