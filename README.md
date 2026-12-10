# Night Watch — Byte City Bank real-time rule engine

RUET CSE Fest 2K27 · Byte City AI Hackathon · Mission 01 (Online Preliminary) · Team **Mrittu Machines**

An HTTP service that receives a night of banking events, keeps each night's ledger,
turns the risk desk's English fraud rules into executable rules, and returns one
exact decision per event.

- `GET /health` → `200 {"status":"ok"}`
- `POST /decide` → one event in, one decision out

**Live base URL:** _TODO_  
**Deployed commit:** _TODO_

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
test/         unit tests, Night 0 fixture, replay script
```

See [TEAM_PLAN.md](TEAM_PLAN.md) for the module ownership and how the pieces connect.

## AI tools used

- Claude Code (Anthropic) — coding assistant for scaffolding and implementation.
- Google Gemini API (`gemini-2.5-flash`, `gemini-3.5-flash`) — used **at runtime only as a fallback**
  to translate a rule text the hand-written parser is not sure about. Every LLM answer is checked by
  our validator before use. See [docs/M2_RULES_PLAN.md](docs/M2_RULES_PLAN.md).
- _TODO: list any other assistant used by team members._

## Credits

- [Fastify](https://fastify.dev/) — MIT
- [TypeScript](https://www.typescriptlang.org/) — Apache-2.0
- [tsx](https://github.com/privatenumber/tsx) — MIT
- [Vitest](https://vitest.dev/) — MIT
