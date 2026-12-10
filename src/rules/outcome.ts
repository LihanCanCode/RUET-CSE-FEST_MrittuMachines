/**
 * Owner: Member 2 (Rules).
 * Stage 2: find the outcome (decision, reason, freeze, stop) with the fixed words of RL 1.7,
 * cut it out, and return what is left: the condition text.
 */
import type { FraudReason, RuleDecision } from '../contract/types.js';
import { trimPunct } from './normalize.js';

export interface OutcomeResult {
  decision: RuleDecision;
  reason: FraudReason;
  freeze: boolean;
  stop: boolean;
  condition: string;
}

const CUT = ' | ';

const DECISION_RE =
  /\b(approve|approves|approved|approving|hold|holds|held|holding|decline|declines|declined|declining)\b( it| this( one| event| payment)?)?( for (the )?(analysts?|review|analyst review))?/g;

const REASONS: [RegExp, FraudReason][] = [
  [/\b(as |for |with )?(an? )?account takeover\b/g, 'ACCOUNT_TAKEOVER'],
  [/\b(as |for |with )?(an? )?mule activity\b/g, 'MULE_ACTIVITY'],
  [/\b(as |for |with )?(an? )?social engineering scam\b/g, 'SOCIAL_ENGINEERING_SCAM'],
  [/\b(as |for |with )?(an? )?card testing\b/g, 'CARD_TESTING'],
  [/\b(as |for |with )?(an? )?dormant reactivation\b/g, 'DORMANT_REACTIVATION'],
  [/\b(with |for |as )?(an? )?no fraud reason\b/g, 'NONE'],
];

const FREEZE_RE = /\b(and )?(also )?(freeze|freezes|freezing) (the|their|this|its) (source )?account\b/g;
const STOP_RE =
  /\b(and )?(then )?(don't|do not|does not|doesn't|never|no need to) (check|evaluate|look at) any (further|more|other|later) rules?\b|\b(and )?check no (further|more) rules\b/g;
const CONTINUE_RE = /\b(and )?(then )?(keep|keeps|continue|continues|carry on) (checking|evaluating)( the rest( of the rules)?| the other rules| the remaining rules)?\b/g;
const CONNECTOR_RE =
  /\b(once|when|if|as soon as) (that|this|it|the rule) (matches|has matched|applies)\b|\bin that case\b|\bwhen that happens\b/g;

const LEADING_RE =
  /^(and |then |so |also )*((do (this|that|so|it) |this applies |it applies |apply this )?(if|when|whenever|in case|provided( that)?|where|only if))\b\s*/;
const TRAILING_RE = /\s*\b(then|and|so)$/;

function countMatches(re: RegExp, s: string): number {
  return (s.match(re) ?? []).length;
}

function decisionOf(word: string): RuleDecision {
  if (word.startsWith('approv')) return 'APPROVE';
  if (word.startsWith('hold') || word === 'held') return 'HOLD';
  return 'DECLINE';
}

/** Returns the outcome and the condition text, or a list of problems. */
export function extractOutcome(text: string): OutcomeResult | { problems: string[] } {
  const problems: string[] = [];
  const decisions = [...text.matchAll(DECISION_RE)];
  if (decisions.length !== 1) problems.push(`expected 1 decision, found ${decisions.length}`);

  const reasonHits = REASONS.filter(([re]) => countMatches(re, text) > 0);
  const reasonCount = REASONS.reduce((n, [re]) => n + countMatches(re, text), 0);
  if (reasonCount !== 1) problems.push(`expected 1 reason, found ${reasonCount}`);

  const freezeCount = countMatches(FREEZE_RE, text);
  const stopCount = countMatches(STOP_RE, text);
  const contCount = countMatches(CONTINUE_RE, text);
  if (freezeCount > 1) problems.push('freeze said twice');
  if (stopCount + contCount !== 1) problems.push(`expected 1 stop/continue, found ${stopCount + contCount}`);
  if (problems.length > 0) return { problems };

  const decision = decisionOf(decisions[0]![1]!);
  const freeze = freezeCount === 1;
  if (freeze && decision !== 'DECLINE') return { problems: ['freeze on non-DECLINE'] };

  const cut = [DECISION_RE, ...REASONS.map(([re]) => re), FREEZE_RE, STOP_RE, CONTINUE_RE, CONNECTOR_RE]
    .reduce((s, re) => s.replace(re, CUT), text);
  const condition = pickCondition(cut);
  if (condition === null) return { problems: ['could not isolate the condition'] };

  return { decision, reason: reasonHits[0]![1], freeze, stop: stopCount === 1, condition };
}

/** After cutting the outcome out, exactly one meaningful segment must remain. */
function pickCondition(cut: string): string | null {
  const segments = cut
    .split('|')
    .map((s) => cleanSegment(s))
    .filter((s) => s.length > 0);
  return segments.length === 1 ? segments[0]! : null;
}

function cleanSegment(s: string): string {
  let out = trimPunct(s);
  for (let i = 0; i < 3; i++) {
    out = trimPunct(out.replace(LEADING_RE, '').replace(TRAILING_RE, ''));
  }
  return /^(and|then|so|also|it|this)?$/.test(out) ? '' : out;
}
