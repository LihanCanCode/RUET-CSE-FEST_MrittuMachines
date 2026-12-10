/**
 * Owner: Member 2 (Rules).
 * Stage 7: LLM fallback (Gemini REST API, Groq as backup). Used only when the parser is unsure or fails.
 * Keys: GEMINI_API_KEYS / GEMINI_API_KEY and GROQ_API_KEYS / GROQ_API_KEY from the environment
 * (.env locally, hosting env vars in production). Never put a key in source code.
 */
import type { CoreRule } from './types.js';
import { BUILTIN_DOCS, EVENT_FIELD_DOCS, FEATURE_DOCS } from './keywordDocs.js';
import { UNDEFINED_FACT_PREFIX } from './validator.js';

try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on real environment variables.
}

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODELS = csv(process.env.GEMINI_MODELS ?? 'gemini-2.5-flash,gemini-2.5-flash-lite');
/** Groq free tier: about 8000 tokens a minute per model, so about 2 rule compiles a minute: a backup. */
const GROQ_MODELS = csv(process.env.GROQ_MODELS ?? 'openai/gpt-oss-120b');
/** Whole LLM step, all attempts included (keeps the 8 s request budget). */
const TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS ?? 6500);
/** No answer after this long: start one more slot in parallel (hedged request). */
const HEDGE_MS = Number(process.env.LLM_HEDGE_MS ?? 2000);
/** Rest for a rate-limited slot when Google does not say how long. */
const DEFAULT_COOLDOWN_MS = 30_000;
/** Rest for a slot whose key is rejected (invalid, disabled, no access to the model). */
const BAD_KEY_COOLDOWN_MS = 10 * 60_000;

function csv(value: string): string[] {
  return value.split(',').map((v) => v.trim()).filter(Boolean);
}

/**
 * Keys: <NAME>_API_KEYS (comma-separated, one per teammate project) and/or <NAME>_API_KEY.
 * Free-tier limits are per project and model, so every key x model pair is its own quota "slot".
 */
function loadKeys(name: 'GEMINI' | 'GROQ'): string[] {
  const list = csv(process.env[`${name}_API_KEYS`] ?? '');
  list.push((process.env[`${name}_API_KEY`] ?? '').trim());
  return [...new Set(list.filter(Boolean))];
}

type Provider = 'gemini' | 'groq';

interface Slot {
  provider: Provider;
  key: string;
  model: string;
  /** Epoch ms until which this slot is resting (rate-limited or rejected). */
  coolUntil: number;
}

const KEYS = loadKeys('GEMINI');
const GROQ_KEYS = loadKeys('GROQ');
/** Model-major: every key of the first model, then every key of the next model. */
const SLOTS: Slot[] = MODELS.flatMap((model) => KEYS.map((key) => ({ provider: 'gemini' as const, key, model, coolUntil: 0 })));
const GROQ_SLOTS: Slot[] = GROQ_MODELS.flatMap((model) =>
  GROQ_KEYS.map((key) => ({ provider: 'groq' as const, key, model, coolUntil: 0 })));
let turn = 0;

export function llmAvailable(): boolean {
  return SLOTS.length + GROQ_SLOTS.length > 0;
}

/**
 * Try order for one request: models ALTERNATE (an overloaded model is slow on every key, so the backup
 * must be the other model), each attempt on a different key; the starting key rotates per request.
 * Groq goes SECOND: Gemini (tested on every night) answers first, and Groq (about 0.5 s) takes over when
 * Gemini fails or is still silent at the hedge. Covers every slot once. Resting slots go last.
 */
function slotOrder(now: number): Slot[] {
  const gemini: Slot[] = [];
  if (KEYS.length > 0) {
    const start = turn++ % KEYS.length;
    for (let i = 0; i < KEYS.length; i++) {
      for (let m = 0; m < MODELS.length; m++) {
        gemini.push(SLOTS[m * KEYS.length + ((start + i + m) % KEYS.length)]!);
      }
    }
  }
  const ordered = [...gemini.slice(0, 1), ...GROQ_SLOTS, ...gemini.slice(1)];
  const ready = ordered.filter((s) => s.coolUntil <= now);
  return ready.length > 0 ? ready : [...ordered].sort((a, b) => a.coolUntil - b.coolUntil);
}

/**
 * Translate one rule text. One slot at a time: a failed slot (429, error, unacceptable answer) moves
 * on to the next slot at once; a slot still silent after HEDGE_MS gets a second slot racing it.
 * First answer that `accept` approves wins. Null when every slot failed or TIMEOUT_MS passed.
 */
export async function llmTranslate(
  text: string,
  hint: string | undefined,
  accept: (raw: unknown) => boolean,
): Promise<unknown | null> {
  if (!llmAvailable()) return null;
  const prompt = buildUserPrompt(text, hint);
  const deadline = Date.now() + TIMEOUT_MS;
  const firstPass = slotOrder(Date.now());
  // Second pass: a 503 ("overloaded") fails in about 1 s, so with time left each slot gets one more
  // try, unless it is resting by then (429 / rejected key).
  const queue = [...firstPass.map((slot) => ({ slot, retry: false })), ...firstPass.map((slot) => ({ slot, retry: true }))];
  const abort = new AbortController();

  return new Promise((resolve) => {
    let next = 0;
    let running = 0;
    let done = false;
    let hedge: ReturnType<typeof setTimeout> | undefined;
    let stop: ReturnType<typeof setTimeout> | undefined;

    const finish = (value: unknown | null): void => {
      if (done) return;
      done = true;
      clearTimeout(hedge);
      clearTimeout(stop);
      abort.abort();
      resolve(value);
    };
    const launch = (): void => {
      if (done) return;
      clearTimeout(hedge);
      while (next < queue.length && queue[next]!.retry && queue[next]!.slot.coolUntil > Date.now()) next++;
      if (next >= queue.length) {
        if (running === 0) finish(null);
        return;
      }
      const { slot } = queue[next++]!;
      running++;
      hedge = setTimeout(launch, HEDGE_MS);
      void callSlot(slot, prompt, deadline, abort.signal).then((raw) => {
        running--;
        if (raw !== null && safeAccept(accept, raw)) finish(raw);
        else launch();
      });
    };
    stop = setTimeout(() => finish(null), TIMEOUT_MS);
    launch();
  });
}

/** A checker that throws on a malformed answer rejects it; an escaped error would crash the server. */
function safeAccept(accept: (raw: unknown) => boolean, raw: unknown): boolean {
  try {
    return accept(raw);
  } catch {
    return false;
  }
}

/** One request to one key x model, with one log line (model, key NUMBER, outcome, ms; never the key). */
async function callSlot(slot: Slot, prompt: string, deadline: number, cancel: AbortSignal): Promise<unknown | null> {
  const started = Date.now();
  const { raw, outcome } = await requestSlot(slot, prompt, deadline, cancel);
  if (process.env.RULES_LOG !== 'off') {
    const keyNumber = (slot.provider === 'groq' ? GROQ_KEYS : KEYS).indexOf(slot.key) + 1;
    const line = { at: 'llm-call', model: slot.model, key: keyNumber, outcome, ms: Date.now() - started };
    process.stderr.write(`${JSON.stringify(line)}\n`);
  }
  return raw;
}

/** Marks the slot as resting on 429 / rejected key. Never throws. */
async function requestSlot(
  slot: Slot, prompt: string, deadline: number, cancel: AbortSignal,
): Promise<{ raw: unknown | null; outcome: string }> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return { raw: null, outcome: 'no-time' };
  try {
    const signal = AbortSignal.any([cancel, AbortSignal.timeout(remaining)]);
    const res = slot.provider === 'groq' ? await postGroq(slot, prompt, signal) : await postGemini(slot, prompt, signal);
    if (res.status === 429) {
      slot.coolUntil = Date.now() + (await retryDelayMs(res));
      return { raw: null, outcome: '429' };
    }
    if (isRejectedKey(slot.provider, res.status)) {
      slot.coolUntil = Date.now() + BAD_KEY_COOLDOWN_MS;
      return { raw: null, outcome: String(res.status) };
    }
    if (!res.ok) return { raw: null, outcome: String(res.status) };
    const out = await answerText(slot.provider, res);
    return out ? { raw: JSON.parse(out) as unknown, outcome: 'ok' } : { raw: null, outcome: 'empty' };
  } catch (err) {
    // Timeout, cancelled because a faster slot won, network error, or non-JSON answer.
    const name = err instanceof Error ? err.name : 'error';
    return { raw: null, outcome: cancel.aborted ? 'cancelled' : name === 'TimeoutError' ? 'timeout' : name };
  }
}

function postGemini(slot: Slot, prompt: string, signal: AbortSignal): Promise<Response> {
  return fetch(`${API_BASE}/${slot.model}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': slot.key },
    signal,
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json', ...thinkingConfig(slot.model) },
    }),
  });
}

/** Groq speaks the OpenAI chat API; JSON mode guarantees a parseable object. */
function postGroq(slot: Slot, prompt: string, signal: AbortSignal): Promise<Response> {
  const reasoning = slot.model.startsWith('openai/gpt-oss')
    ? { reasoning_effort: process.env.GROQ_REASONING_EFFORT ?? 'low' }
    : {};
  return fetch(GROQ_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${slot.key}` },
    signal,
    body: JSON.stringify({
      model: slot.model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: prompt }],
      ...reasoning,
    }),
  });
}

/** A rejected key or model rests long. Groq 400 is about this one answer (e.g. invalid JSON), not the key. */
function isRejectedKey(provider: Provider, status: number): boolean {
  if (status === 401 || status === 403 || status === 404) return true;
  return provider === 'gemini' && status === 400;
}

async function answerText(provider: Provider, res: Response): Promise<string> {
  if (provider === 'groq') {
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return (data.choices?.[0]?.message?.content ?? '').trim();
  }
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? '').join('').trim();
}

/** Groq "retry-after" header or Google "retryDelay": "17s" from a 429 body; DEFAULT_COOLDOWN_MS when absent. */
async function retryDelayMs(res: Response): Promise<number> {
  const header = Number.parseFloat(res.headers.get('retry-after') ?? '');
  if (Number.isFinite(header)) return Math.ceil(header * 1000);
  try {
    const body = (await res.json()) as { error?: { details?: { retryDelay?: string }[] } };
    const delay = body.error?.details?.find((d) => d.retryDelay)?.retryDelay;
    const seconds = delay ? Number.parseFloat(delay) : NaN;
    return Number.isFinite(seconds) ? Math.ceil(seconds * 1000) : DEFAULT_COOLDOWN_MS;
  } catch {
    return DEFAULT_COOLDOWN_MS;
  }
}

function thinkingConfig(model: string): Record<string, unknown> {
  if (model.startsWith('gemini-2.5')) {
    return { thinkingConfig: { thinkingBudget: Number(process.env.LLM_THINKING_BUDGET ?? 512) } };
  }
  return {};
}

function buildUserPrompt(text: string, hint?: string): string {
  const extra = hint ? `\nA first attempt had these problems, avoid them: ${hint}` : '';
  return `Rule text:\n${text}${extra}\n\nReturn only the JSON object.`;
}

function docsBlock(docs: Readonly<Record<string, string>>): string {
  return Object.entries(docs).map(([k, v]) => `- ${k}: ${v}`).join('\n');
}

const EXAMPLE_1 = {
  text: "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules.",
  json: {
    when: { all: [
      { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
      { fact: 'counterparty.is_new', op: 'eq', value: true },
      { any: [
        { fact: 'event.amount', op: 'gte', value: 50000 },
        { fact: 'f.out_count_10m', op: 'gte', value: 1 },
      ] },
    ] },
    decision: 'DECLINE', reason: 'ACCOUNT_TAKEOVER', freeze: true, stop: true,
  },
};

const EXAMPLE_2 = {
  text: 'If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest.',
  json: {
    when: { all: [
      { fact: 'f.failed_logins_45m', op: 'gte', value: 2 },
      { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
    ] },
    decision: 'HOLD', reason: 'ACCOUNT_TAKEOVER', freeze: false, stop: false,
  },
};

const SYSTEM_PROMPT = `You translate one bank fraud rule, spoken in English, into an exact JSON rule.

OUTPUT: one JSON object {"when": condition, "decision": "APPROVE"|"HOLD"|"DECLINE", "reason": reason, "freeze": boolean, "stop": boolean}
condition = {"fact": keyword, "op": operator, "value": value} | {"all": [condition, ...]} | {"any": [condition, ...]} | {"not": condition}
reason = "ACCOUNT_TAKEOVER" | "MULE_ACTIVITY" | "SOCIAL_ENGINEERING_SCAM" | "CARD_TESTING" | "DORMANT_REACTIVATION" | "NONE"

OUTCOME WORDS: "approve it" / "hold it" / "decline it" = decision. "as an account takeover" / "as mule activity" / "as a social engineering scam" / "as card testing" / "as a dormant reactivation" = reason; "with no fraud reason" = NONE. "freeze the account" = freeze true (otherwise false). "don't check any further rules" = stop true; "keep checking the rest" = stop false.

OPERATORS: eq, neq, gt, gte, lt, lte (numbers), in, not_in (array), contains_any (array of strings), is_missing (value null).
"X or more"/"at least X" = gte. "X or less"/"no more than X" = lte. "more than X" = gt. "less than X" = lt.
"is not equal to"/"is something other than" = neq. "is one of" = in. "is none of" = not_in (also for one element).
"contains any of these, ignoring case: ..." = contains_any. "is missing or null" = is_missing.
"it is not the case that ..." = {"not": ...} over the whole group it covers.
"both A and B" / "all of these:" / "N things:" = all. "either A or B" / "any one of these:" = any.
"one of an empty list of values" = in []; "all of an empty list of conditions" = {"all": []}; "any one of an empty list of conditions" = {"any": []}.

VALUES keep their exact JSON type. Numbers are digits as written. Text in double quotes is a string, copied exactly (case, spacing, Bangla kept).
"the number 1" = number 1. "the string \\"7000\\"" = string "7000". true/false/null as JSON literals.
Published enum values said in plain words map to the exact enum: "sent by RTGS" -> event.rail eq "RTGS"; "elderly customers" -> event.customer.segment eq "ELDERLY"; "aged 60 or more" -> event.customer.age_band eq "60+"; "online" -> event.entry_mode eq "ONLINE"; "at a point of sale" -> "POS".

FACTS: use ONLY these keywords. A phrase that describes a fact maps to exactly one keyword; words that are part of a fact's description are NOT separate conditions
(e.g. "it's a transfer to a payee they have never paid before" is ONE leaf: counterparty.is_new eq true, NOT an extra event.type leaf).
A count over a window: "in the N minutes before this one" picks the keyword with that window.
If the text names a known feature family with a window the table does not define, keep the family name with that window (e.g. f.failed_logins_40m).
If the text mentions something no keyword defines (e.g. a risk score), use the fact "${UNDEFINED_FACT_PREFIX}<snake_case_name>". Never guess a different keyword. Add nothing the text does not say.

Event fields (event.<path>):
${docsBlock(EVENT_FIELD_DOCS)}

Built-in facts:
${docsBlock(BUILTIN_DOCS)}

Features ("incl" = the current event also counts, "excl" = it does not):
${docsBlock(FEATURE_DOCS)}

EXAMPLES
Text: ${EXAMPLE_1.text}
JSON: ${JSON.stringify(EXAMPLE_1.json)}

Text: ${EXAMPLE_2.text}
JSON: ${JSON.stringify(EXAMPLE_2.json)}`;

/** Shape-check the LLM output into a CoreRule (full validation happens in validator.ts). */
export function toCoreRule(raw: unknown): CoreRule | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.when !== 'object' || r.when === null) return null;
  return {
    when: r.when as CoreRule['when'],
    then: {
      decision: r.decision as CoreRule['then']['decision'],
      reason: r.reason as CoreRule['then']['reason'],
      freeze: r.freeze === true,
    },
    stop: r.stop as boolean,
  };
}
