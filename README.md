# Night Watch: Byte City Bank real-time rule engine

RUET CSE Fest 2K27 · Byte City AI Hackathon · Mission 01 (Online Preliminary) · Team **Mrittu Machines**

Night Watch is an HTTP service that receives one bank's night of events, one at a time. Events can arrive late, out of order or more than once. For each night the service:

- keeps an exact ledger (balances, holds, freezes, analyst verdicts);
- compiles the risk desk's **spoken English fraud rules** into executable condition trees;
- returns **one exact decision per event** within 8 seconds.

| Endpoint | Purpose |
|---|---|
| `GET /health` | `200 {"status":"ok"}` |
| `POST /decide` | One event in (any type), one decision or error out |

**Live base URL:** `https://16-179-116-169.sslip.io`

---

## 1. Results

| Check | Result |
|---|---|
| Replay of 51 test nights (T01–T48 + Night 0) against a local server | **51/51 nights, 10,255/10,255 checks**, slowest request 5.3 s |
| Unit / integration tests (`npm test`, LLM off) | **1,435 passed**, 21 skipped (they need the LLM) |
| Rule corpus: 869 paraphrases written by teammates and other AIs, parser only | 598 solved, 271 "unsure" (sent to the LLM), **0 wrong** |
| LLM on parser-unsure texts | Gemini 2.5 Flash 9/10, Groq gpt-oss-120b 8/10, **0 wrong accepted** |

"Wrong" means a rule that compiled and was accepted but differs from the gold rule. Keeping it at **0** is the main design goal of the rule compiler (see §5).

---

## 2. Architecture

```
            HTTP (Fastify)
                 │
  ┌──────────────▼──────────────┐
  │ 1. GATEWAY  src/gateway/    │  validate → session → sequencer (order, duplicates,
  │                             │  gap timeout, 8 s deadline, per-event transactions)
  └──────────────┬──────────────┘
                 │ one validated, in-order, non-duplicate event
  ┌──────────────▼──────────────┐
  │ 4. ENGINE   src/engine/     │  pipeline per event type, ledger, holds, freeze,
  │                             │  verdicts, explanation
  └───────┬──────────────┬──────┘
          │ runRules     │ facts
  ┌───────▼──────┐  ┌────▼───────────────┐
  │ 2. RULES     │  │ 3. FACTS           │  event.<path>, built-in facts,
  │ src/rules/   │◄─┤ src/facts/         │  f.<features> over the night's history
  │ compiler,    │  │ (lazy, memoised)   │
  │ evaluator,   │  └────────────────────┘
  │ engine       │
  └───────┬──────┘
          │ only when the parser is unsure
  ┌───────▼──────────────────────────┐
  │ LLM fallback: Gemini → Groq      │  output re-validated before use
  └──────────────────────────────────┘

  0. CONTRACT  src/contract/   shared types, constants, keyword table, Dhaka time (frozen)
```

| Layer | Folder | Owner | Main files |
|---|---|---|---|
| 0 Contract | `src/contract/` | Team lead | `types.ts`, `constants.ts`, `keywords.ts`, `time.ts` |
| 1 Gateway | `src/gateway/` | Member 1 | `server.ts`, `validate.ts`, `sessionStore.ts`, `sequencer.ts` |
| 2 Rules | `src/rules/` | Member 2 | `compiler.ts`, `parser.ts` + stages, `validator.ts`, `llm.ts`, `evaluator.ts`, `engine.ts` |
| 3 Facts | `src/facts/` | Member 3 | `catalog.ts`, `builtins.ts`, `features.ts`, `lookup.ts` |
| 4 Engine & Ledger | `src/engine/` | Member 4 | `pipeline.ts`, `ledger.ts`, `bankState.ts`, `explain.ts` |

Each layer talks to the others only through the frozen types in `src/contract/`. That let four people build in parallel on separate branches and merge without conflicts.

---

## 3. Layer 0: Contract (`src/contract/`)

- **`types.ts`**: every event type, response shape, compiled rule and condition node.
- **`keywords.ts`**: the complete keyword table from the Rule Language: event fields, built-in facts, and features with their windows. Both the compiler and the facts layer use this one list, so a fact the compiler can emit is always a fact the engine can compute.
- **`time.ts`**: timestamps are always `YYYY-MM-DDTHH:MM:SS+06:00`. Dhaka is UTC+6 with no DST, so we use fixed-offset arithmetic. No timezone library means no host-timezone bugs.
- **`constants.ts`**: limits such as `REQUEST_TIMEOUT_MS = 8000`.

**Why frozen:** a shared contract that changes silently is the most common way parallel work breaks. Any change needed the whole team's agreement.

---

## 4. Layer 1: Gateway (`src/gateway/`)

### 4.1 HTTP (`server.ts`)
- Fastify 5: low per-request overhead and strict JSON handling.
- A body that isn't JSON gets the spec's error body, never a framework 500.
- `//decide` and `/decide/` also route, so a trailing slash in the base URL can't turn every graded request into a 404.

### 4.2 Validation (`validate.ts`)
The spec guarantees that every invalid test event has **exactly one problem**. So the checks run in a fixed order, each relying on the ones before it, and the first failure is the answer:

1. `type` missing → `MISSING_FIELD`; not a string → `INVALID_FIELD`; unknown string → `UNKNOWN_TYPE`
2. envelope (`session_id`, `seq`, `ts`, `received_at`) missing → `MISSING_FIELD`, malformed → `INVALID_FIELD`
3. session never started → `UNKNOWN_SESSION`
4. type-specific fields, at any depth: missing → `MISSING_FIELD`, malformed → `INVALID_FIELD`

**Decision (T35):** a non-string `type` (e.g. `7`) is `INVALID_FIELD`, not `UNKNOWN_TYPE`. PS §7 declares `type` a string, and PS §8.4 defines INVALID_FIELD as "a field has the wrong type".

### 4.3 Sessions (`sessionStore.ts`)
- One `Session` per `session_id`, holding **all** of that night's mutable state, so nights are fully isolated.
- State lives in memory. **Why:** a night is short-lived, and the 8 s budget rewards zero I/O. One process with plain objects is the simplest correct design.

### 4.4 Sequencer (`sequencer.ts`): order, duplicates, deadlines
| Situation | Behaviour |
|---|---|
| Duplicate `seq`, same payload | Repeat **exactly** the first answer (even if the rules changed since) |
| Duplicate `seq`, different payload | `409 PAYLOAD_MISMATCH` |
| `seq` ahead of its turn | Request waits until earlier seqs are answered, or until `gap_timeout_ms` (1500 ms) has passed; then the missing seq is given up |
| Late seq that was given up | `409 STALE_SEQ` |
| Answer not ready by the deadline | `503 TIMEOUT`; the night still advances in order |

The sequencer makes three key decisions:
- **"Same payload" ignores `received_at`.** A re-delivery may carry a new receive time, and no rule reads that field.
- **Per-event transactions.** Each handler runs on a `structuredClone` draft of the night (about 0.3 ms). The draft is committed only on success, so a throw, timeout or abandoned handler can never leave half-applied state.
- **A timed-out money event is skipped, not applied late.** PS 5.1 says such an event "has no effect on your money"; applying it would put every later `balance_after` out of step with the grader. Non-money events (rules updates, logins, verdicts) are still applied, because later answers are graded against them.

---

## 5. Layer 2: Rules (`src/rules/`)

This layer turns English rules into exact JSON condition trees, and is the heart of the problem.

```
text ─► runtime cache ─► strict parser ──(sure & valid)──► rule
                              │ unsure
                              ▼
                    LLM (Gemini → Groq) ──(valid)──► rule
                              │ nothing valid
                              ▼
                     422 (ruleset rejected)
```

### 5.1 Why a hand-written parser first, LLM only as fallback
- **Exactness.** One wrong operator (`gte` vs `gt`) or window (`_30m` vs `_30m_inc`) silently changes decisions for a whole night. A deterministic parser is either right or knows that it isn't sure.
- **Speed and cost.** It runs in about 1 ms, versus 1–5 s for an LLM call under free-tier rate limits.
- **No answer cache.** The rulebook forbids pre-loaded or faked outputs. The cache only holds texts compiled while the server runs, and it stores the in-flight promise so identical texts arriving together compile once. Failures are not cached, so a transient LLM error can't fail a text forever.

### 5.2 Parser pipeline (`parser.ts`)
| Stage | File | Job |
|---|---|---|
| Normalize | `normalize.ts` | Lower-case, unify quotes and dashes, protect quoted strings (copied exactly, Bangla included) |
| Outcome | `outcome.ts` | Split the outcome clause: decision, reason, freeze, stop ("don't check any further rules") |
| Structure | `structure.ts` | Build the boolean tree: "both A and B", "either", "N things:", "any one of these:", "it is not the case that" |
| Leaf | `leaf.ts` | One comparison per leaf: operator words ("X or more" → `gte`), values with exact JSON type |
| Fact match | `factMatch.ts`, `factTable.ts` | Map the phrase to a keyword by **properties** (measure, window, include-current, key), not by memorised sentences |
| Check | `validator.ts` | Structural validation plus a cross-check against the text |

**Decision: match facts by properties, not phrases.** A phrase like "the total Taka sent from this account in the 30 minutes before this one" is broken into properties: measure = sum, unit = money, window = 30, current excluded. Those properties select exactly one feature, so unseen paraphrases still compile. If zero or several readings fit, the parser says **unsure** instead of guessing.

### 5.3 Validator and cross-check (`validator.ts`): the safety net
Every candidate rule, from the parser or the LLM, must pass:
- **Structure:** only known facts (or `undefined.<name>` for facts the text invents); valid ops; values of the right JSON type; `freeze` only on DECLINE; a depth limit.
- **Text cross-check:** every number and quoted value in the text is used by the rule, and every value in the rule comes from the text. A `not` group requires "it is not the case that" in the text.
- **Robustness:** the cross-check only runs on a structurally valid rule. A malformed LLM answer is rejected, never thrown, because an escaped exception would crash the server and every in-memory session.

### 5.4 LLM fallback (`llm.ts`)
- **Prompt:** the full keyword table generated from `keywordDocs.ts` (the same source the parser uses), operator and outcome vocabulary, and two worked examples. JSON-only output.
- **Gemini 2.5 Flash (primary), Gemini 2.5 Flash-Lite (backup):** the best accuracy on our corpus. `temperature 0`, `thinkingBudget 512`.
- **Groq `openai/gpt-oss-120b` (second attempt):** about 0.5–1 s. The free tier allows about 8,000 tokens a minute (around 2 compiles), so it is a fast backup, not the main engine.
- **Key × model slot pool:** each teammate's key is a separate free-tier quota. The order alternates models (an overloaded model is slow on every key), rotates the starting key per request, and puts resting slots last.
- **Rate limits:** a 429 rests the slot for the provider's `retry-after` / `retryDelay`. A rejected key or model rests for 10 min. A Groq 400 is about that one answer, not the key.
- **Hedging:** if no answer arrives within 2 s, the next slot races in parallel; the first answer that passes the validator wins. The overall LLM deadline is 6.5 s, which keeps the request under 8 s.
- Logs record the model, key **number**, outcome and ms. They never record a key.

### 5.5 Evaluation (`evaluator.ts`, `engine.ts`)
- Strict typing: a comparison against a missing fact or a value of the wrong type is simply `false`, never an exception.
- Rules run in `priority` order, then by `id` code point. Every matching rule is collected, and a matching `stop` rule ends evaluation.
- **Team decision: the most severe decision wins** (DECLINE > HOLD > APPROVE). `reason_codes` lists the matched reasons in evaluation order without duplicates, and `NONE` is dropped when a real reason exists. `freeze` = the final decision is DECLINE and a matched DECLINE rule has freeze.

---

## 6. Layer 3: Facts (`src/facts/`)

- **`catalog.ts`**: every keyword with its type and the spec's own meaning text. A test checks it against the contract.
- **`builtins.ts`**: `account.balance`, `txn.hour` (Dhaka clock), `txn.amount_pct_of_monthly_avg`, `txn.geo_is_home`, `counterparty.*`. Each is *missing* on events where it doesn't apply.
- **`features.ts`**: `f.<name>` over the night's history (every valid, non-duplicate event processed so far, in seq order). A feature has a key (account, customer, card, device, counterparty) and a window `[t − W, t]`, and includes the current event only where the table says so. Counts and sums are 0 when there is no match; max, latest and minutes-since are missing.
- **`lookup.ts`**: one lazy, memoised lookup per event. **Why:** a fact read by several rules is computed once, and it is always computed against the night *as it was just before this event*, even when it is first read after the money effect was applied.

---

## 7. Layer 4: Engine & Ledger (`src/engine/`)

The money-out pipeline (PS 10.2) stops at the first step that answers, except that steps 5–7 always follow step 4. The numbers are the spec's step numbers:

2. Account frozen → `DECLINE ["ACCOUNT_FROZEN"]`
3. Available < amount → `DECLINE ["INSUFFICIENT_FUNDS"]`
4. Rule engine (or the ruleset default)
5. HOLD over the hourly cap → `APPROVE ["HOLD_CAPACITY_EXCEEDED"]`
6. DECLINE + freeze → `FREEZE` action, account frozen
7. Apply the money effect; `balance_after`, `facts`, `explanation`

Team decisions in the engine:
- A default HOLD uses hold capacity like any other final HOLD.
- `facts` covers every enabled rule of the live ruleset, even after a stop rule.
- Responses from the frozen and insufficient-funds steps, and money-in responses, carry no `facts` key.
- Analyst verdicts release or settle holds exactly as PS 10.4–10.5 describe.

---

## 8. Reliability on the live service

| Risk | Mitigation |
|---|---|
| 8 s per request | Parser in about 1 ms; LLM capped at 6.5 s with hedging; sequencer returns `503 TIMEOUT` before 8 s |
| LLM overload (503) or rate limit (429) | 4 Gemini keys × 2 models, plus Groq; resting slots; a second pass |
| Malformed LLM output | JSON mode plus full validation; a throwing checker counts as a rejection |
| A crash mid-night | Per-event transactions; the process runs under a process manager |
| Bursts of about 30 concurrent requests across nights | One writer per night, nights interleaved; compile promises shared |

---

## 9. Run locally

```bash
cp .env.example .env    # add GEMINI_API_KEYS / GROQ_API_KEY (never commit .env)
npm ci
npm start               # listens on $PORT (default 3000), host 0.0.0.0
npm run typecheck
npm test                # unit + integration (runs offline; LLM tests skip without keys)
npm run replay -- test/fixtures/all_cases.json http://localhost:3000   # full replay
npm run replay -- test/fixtures/night0.json http://localhost:3000 --night P-03
```

| Variable | Default | Meaning |
|---|---|---|
| `GEMINI_API_KEYS` / `GEMINI_API_KEY` | none | Comma-separated Gemini keys, one per project quota |
| `GROQ_API_KEY` / `GROQ_API_KEYS` | none | Groq backup key(s) |
| `GEMINI_MODELS` | `gemini-2.5-flash,gemini-2.5-flash-lite` | Gemini models in the pool |
| `GROQ_MODELS` | `openai/gpt-oss-120b` | Groq models in the pool |
| `LLM_TIMEOUT_MS` / `LLM_HEDGE_MS` | `6500` / `2000` | Whole LLM step / start a parallel attempt |
| `LLM_THINKING_BUDGET` | `512` | Gemini 2.5 thinking tokens |
| `RULES_LOG` | `on` | One JSON log line per compile and LLM call (never keys) |

Keys are read only from the environment (`.env` locally, host variables in production). The git history was scanned and contains none.

## 10. Testing strategy

- **Unit tests per layer:** validation order, sequencer (out of order, duplicates, gap timeout), evaluator operators, features and built-ins, ledger.
- **Rule corpora:** gold rules, paraphrases, 75 feature sentences, and an 869-text corpus written by teammates and other AIs. The test gate is that **no accepted rule may be wrong**.
- **Replay harness** (`test/replay.ts`): plays recorded nights against any base URL, including waves (out of order, duplicates), and compares status and body field by field. This is how we checked the deployed service.

## 11. Project structure

```
src/
  contract/  shared types, constants, keyword table, Dhaka time (frozen)
  gateway/   HTTP server, validation, session store, sequencer
  rules/     compiler (parser stages, validator, LLM fallback), evaluator, rule engine
  facts/     keyword catalog, built-in facts, history features, per-event lookup
  engine/    event pipeline, ledger, bank state, explanations
test/        unit/integration tests, corpora, fixtures (51 nights), replay harness
docs/        M2_RULES_PLAN.md: rule compiler design and measurements
TEAM_PLAN.md module ownership and team decisions
```

## 12. AI tools used

- **Claude Code (Anthropic):** coding assistant for implementation, tests and reviews.
- **Google Gemini API** (`gemini-2.5-flash`, `gemini-2.5-flash-lite`) and **Groq** (`openai/gpt-oss-120b`): used **at runtime only as a fallback** to translate a rule text the parser is unsure about. Every answer is re-validated before use.
- Other AI assistants were used by teammates to write paraphrase corpora for testing.

## 13. Credits

[Fastify](https://fastify.dev/) (MIT) · [TypeScript](https://www.typescriptlang.org/) (Apache-2.0) · [tsx](https://github.com/privatenumber/tsx) (MIT) · [Vitest](https://vitest.dev/) (MIT)
