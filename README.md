# Night Watch — Byte City Bank real-time rule engine

RUET CSE Fest 2K27 · Byte City AI Hackathon · Mission 01 (Online Preliminary) · Team **Mrittu Machines**

An HTTP service that receives a night of banking events, keeps each night's ledger,
turns the risk desk's English fraud rules into executable rules, and returns one
exact decision per event.

- `GET /health` → `200 {"status":"ok"}`
- `POST /decide` → one event in, one decision out

**Live base URL:** _TODO_  
**Deployed commit:** _TODO_

## How it works

```mermaid
flowchart LR
  R["POST /decide"] --> V["Gateway<br/>validate → 400 codes"]
  V --> S["Sequencer<br/>one ordered queue per night"]
  S --> P["Pipeline / ledger<br/>money in · frozen · funds · rules · capacity · freeze · apply"]
  P --> E["Rule engine<br/>priority, stop, most severe wins"]
  E --> F["Facts<br/>8 built-ins + 49 history features"]
  C["Rule compiler<br/>English → exact rule"] -.->|"SESSION_START / RULES_UPDATE"| E
  P --> A["Answer<br/>decision · reasons · balance · facts"]
```

Many nights run in parallel; inside one night, events are handled one at a time in `seq` order.

## What makes our approach different

| Problem | Our solution |
|---|---|
| Rules arrive as English and can change mid-night | **Our own strict parser** translates most rules in about 1 ms, free and the same way every time. The LLM is only a **fallback** when the parser is not sure. |
| An LLM can quietly make a mistake | **One validator for every rule**, from the parser or the LLM: numbers, quoted words, boundary words and fact names are cross-checked against the original sentence. |
| The LLM can be slow, rate-limited or down | **Key pool with fail-over, hedged parallel requests**, a hard time limit, and a **cache by sentence** shared by all nights. |
| A crash or timeout could leave money half-changed | **Transactions:** every event runs on a private copy of the night's state, saved only if it finished cleanly. |
| Every request must be answered within 8 s | **Deadline guard:** each request is answered before the limit whatever happens, without breaking the night's order. |
| No grader during the contest | **Our own grader:** a replay tool, 51 test nights, 762 rule sentences with exact answers, and a parser audit. |

## The rule compiler

```mermaid
flowchart TD
  T["English rule text"] --> K{"Seen this text before?"}
  K -->|yes| D["Cached rule"]
  K -->|no| P["Strict parser<br/>1 protect quoted words<br/>2 find the outcome<br/>3 split the condition<br/>4 read each part<br/>5 match facts by meaning"]
  P -->|"sure: exactly one reading,<br/>no word left over"| C["Validator<br/>cross-check with the sentence"]
  P -->|not sure| L["LLM fallback (Gemini)<br/>key pool · hedged · time limit"]
  L --> C
  C -->|passes| OK["Compiled rule, cached"]
  C -->|fails| X["422 COMPILATION_FAILED"]
```

**The parser never guesses.** It accepts a rule only when there is exactly one way to read it and every
word is accounted for. Facts are matched **by meaning** (what is counted, over how many minutes, for whom,
whether the current event counts), not by memorised sentences, so new wordings still work.

### Worked example (official Night 0 rule)

> If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never
> paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already
> sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes
> before this one, then **decline it as an account takeover, freeze the account, and don't check any further rules.**

| Step | What the parser does | Result |
|---|---|---|
| 2. Outcome | fixed words: *decline it* · *account takeover* · *freeze the account* · *don't check any further rules* | `DECLINE`, `ACCOUNT_TAKEOVER`, freeze, stop |
| 3. Structure | *, and* · *on top of both of those* · *either … or …* | `all[ A, B, any[ C, D ] ]` (the only full reading) |
| 4–5. A | *60 minutes ago **or less*** · SIM swap of this customer | `f.mins_since_sim_swap lte 60` |
| 4–5. B | *a payee they have never paid before* | `counterparty.is_new eq true` |
| 4–5. C | *the amount is 50000 Taka **or more*** | `event.amount gte 50000` |
| 4–5. D | count · outgoing payments · this account · window **10** · *1 **or more*** | `f.out_count_10m gte 1` |
| 6. Validator | 60, 50000, 1 and 10 all in the sentence; real fact names; freeze only on DECLINE | accepted, **no LLM call** |

The reworded version of the same rule in Night 0 ("Decline it … when three things come together: …
Once that matches, don't check any further rules.") compiles to the same rule.

**Measured** with `npx tsx test/parserAudit.ts` on 896 rule sentences: **625 solved by the parser alone,
0 wrong**, 271 sent to the LLM.

## Ordering, duplicates and safe state changes

```mermaid
sequenceDiagram
  participant G as Grader
  participant N as Night Watch (one night)
  G->>N: seq 4 (arrives early)
  Note over N: waits: seq 3 is missing
  G->>N: seq 3
  N-->>G: answer seq 3
  N-->>G: answer seq 4
  G->>N: seq 4 again (duplicate)
  N-->>G: the same stored answer
  Note over N: seq 6 missing for 1500 ms → given up
  G->>N: seq 6 (late copy)
  N-->>G: 409 STALE_SEQ
```

- **Same payload** = the event without `received_at`; a changed payload gets `409 PAYLOAD_MISMATCH`.
- **Transactions:** each handler works on a copy of the night's state; the copy replaces the real state only
  if the handler finished normally.
- **Deadline:** every request is answered within about 7 s (8 s limit minus a network margin). A money event
  that could not be answered in time has no effect on the money, as the spec requires.

## Facts and features: one table, one engine

Every one of the 49 features is a row of a table, computed by one shared function:

| Feature | Event types | Same key as current event | Window | Current event counts | Value |
|---|---|---|---|---|---|
| `f.failed_logins_45m` | failed `LOGIN` | customer | 45 min | no | count, 0 if none |
| `f.out_count_10m` | transfers, cash-outs, card, bill | account | 10 min | no | count, 0 if none |
| `f.card_max_120m` | `CARD_TXN` | card | 120 min | yes | largest amount, missing if none |

Windows include both ends (`[t − W, t]`), and a rule added mid-night still sees everything that happened before it.

## Testing: our own grader

| Tool | What it checks |
|---|---|
| `npm run replay -- <file> [url]` | Sends a night exactly like the grader (in order, out of order, bursts, duplicates, late copies) and compares every graded field. Night 0 passes **40/40**. |
| `test/fixtures/all_cases.json` | **51 test nights, 1,127 deliveries**: ledger, holds, capacity, freeze, verdicts, every feature, every error code, ordering edges, parallel nights and realistic attack nights. |
| `test/fixtures/rule_corpus.json` | **762 rule sentences** in the risk desk's style, each with its exact compiled rule. |
| `test/parserAudit.ts` | Runs the parser alone over every known sentence and counts ok / **wrong (must stay 0)** / unsure. |
| `npm test` | **1,434 unit tests** across gateway, rules, facts and ledger. |

## Tech stack

- Node.js 20+ and TypeScript
- Fastify 5 (HTTP)
- In-memory state (one process; one isolated state per `session_id`)
- Vitest (tests), tsx (run TypeScript directly)

## Setup and run

```bash
cp .env.example .env   # then put the Gemini key in .env (never commit it)
npm install
npm run dev          # http://localhost:3000, auto-reload
npm start            # production start (uses $PORT)
npm run typecheck
npm test
npm run replay -- test/fixtures/night0.json http://localhost:3000
```

## Project structure

```
src/
  contract/   shared types, constants, keyword table, Dhaka time helpers
  gateway/    HTTP server, validation, session store, sequencer (ordering / duplicates)
  rules/      English rule compiler, condition evaluator, rule runner
  facts/      event fields, built-in facts, history features
  engine/     decision pipeline, ledger (balances, holds, freeze, verdicts), explanations
test/         unit tests, replay tool, parser audit
test/fixtures night0.json, all_cases.json (51 nights), rule_corpus.json (762 sentences), parser_audit.md
```

See [TEAM_PLAN.md](TEAM_PLAN.md) for the module ownership and how the pieces connect.

## AI tools used

- Claude Code (Anthropic) — coding assistant for scaffolding and implementation.
- Google Gemini API (`gemini-2.5-flash`, `gemini-2.5-flash-lite` by default) — used **at runtime only as a fallback**
  to translate a rule text the hand-written parser is not sure about. Every LLM answer is checked by
  our validator before use. See [docs/M2_RULES_PLAN.md](docs/M2_RULES_PLAN.md).
- _TODO: list any other assistant used by team members._

## Credits

- [Fastify](https://fastify.dev/) — MIT
- [TypeScript](https://www.typescriptlang.org/) — Apache-2.0
- [tsx](https://github.com/privatenumber/tsx) — MIT
- [Vitest](https://vitest.dev/) — MIT
