/**
 * Owner: Member 2 (Rules).
 * GOLD tests: the only official text -> rule answers (Night 0, RL 1.7 page 8).
 */
import type { CoreRule } from '../src/rules/types.js';

const ATO_02: CoreRule = {
  when: { all: [
    { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
    { fact: 'counterparty.is_new', op: 'eq', value: true },
    { any: [
      { fact: 'event.amount', op: 'gte', value: 50000 },
      { fact: 'f.out_count_10m', op: 'gte', value: 1 },
    ] },
  ] },
  then: { decision: 'DECLINE', reason: 'ACCOUNT_TAKEOVER', freeze: true },
  stop: true,
};

const ATO_03: CoreRule = {
  when: { all: [
    { fact: 'f.failed_logins_45m', op: 'gte', value: 2 },
    { fact: 'f.mins_since_sim_swap', op: 'lte', value: 60 },
  ] },
  then: { decision: 'HOLD', reason: 'ACCOUNT_TAKEOVER', freeze: false },
  stop: false,
};

export const GOLD: { name: string; text: string; expected: CoreRule }[] = [
  {
    name: 'R-1 R-ATO-02',
    text: "If the customer's SIM was swapped 60 minutes ago or less, and it's a transfer to a payee they have never paid before, and on top of both of those either the amount is 50000 Taka or more or the account has already sent 1 or more outgoing payments (transfers, MFS cash-outs, card payments or bill payments) in the 10 minutes before this one, then decline it as an account takeover, freeze the account, and don't check any further rules.",
    expected: ATO_02,
  },
  {
    name: 'R-2 R-ATO-02 (reworded)',
    text: "Decline it as an account takeover and freeze the account when three things come together: the customer's latest SIM swap was 60 minutes ago or less, it's a transfer to a payee this customer has never paid before, and either the amount is at least 50000 Taka or this account already made at least 1 outgoing payment (a transfer, MFS cash-out, card payment or bill payment) in the 10 minutes before this one. Once that matches, don't check any further rules.",
    expected: ATO_02,
  },
  {
    name: 'R-2 R-ATO-03',
    text: 'If the customer has failed to log in 2 or more times in the 45 minutes before this event, and their SIM was swapped 60 minutes ago or less, hold it for the analysts as an account takeover, and keep checking the rest.',
    expected: ATO_03,
  },
];
