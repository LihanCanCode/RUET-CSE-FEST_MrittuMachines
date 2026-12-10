/**
 * Owner: Member 2 (Rules).
 * Stage 7: LLM fallback (Gemini REST API). Used only when the parser is unsure or fails.
 * Key: GEMINI_API_KEY from the environment (.env locally, hosting env vars in production).
 * Never put the key in source code.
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
const MODELS = (process.env.GEMINI_MODELS ?? 'gemini-2.5-flash,gemini-3.5-flash')
  .split(',').map((m) => m.trim()).filter(Boolean);
const TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS ?? 5500);

export function llmAvailable(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

/**
 * Translate one rule text. All models are asked IN PARALLEL (hedging against slow or overloaded
 * models); the first answer that `accept` approves wins. Null on failure / timeout.
 */
export async function llmTranslate(
  text: string,
  hint: string | undefined,
  accept: (raw: unknown) => boolean,
): Promise<unknown | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key || MODELS.length === 0) return null;
  const prompt = buildUserPrompt(text, hint);

  const attempts = MODELS.map(async (model) => {
    const raw = await callModel(model, key, prompt, TIMEOUT_MS);
    if (raw === null || !accept(raw)) throw new Error(`${model}: no acceptable answer`);
    return raw;
  });
  try {
    return await Promise.any(attempts);
  } catch {
    return null;
  }
}

async function callModel(model: string, key: string, prompt: string, timeoutMs: number): Promise<unknown | null> {
  try {
    const res = await fetch(`${API_BASE}/${model}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json', ...thinkingConfig(model) },
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const out = parts.map((p) => p.text ?? '').join('').trim();
    return out ? (JSON.parse(out) as unknown) : null;
  } catch {
    return null;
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
