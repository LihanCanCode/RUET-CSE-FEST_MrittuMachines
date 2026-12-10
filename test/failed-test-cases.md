# Failed test cases

Run on 2026-12-10, branch `jehad` after merging `main` (commit `1aa8a7c`), with no `GEMINI_API_KEY` set.

## Summary

| Check | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm test` (unit tests) | **0 failed**, 329 passed, 25 skipped, 5 todo (359 total) |
| `npm run replay -- test/fixtures/night0.json` | 1/1 night passed, 40/40 checks |
| `npm run replay -- test/fixtures/all_cases.json` | **4/20 nights passed**, 1356/2551 checks passed, 1195 failed |
| Facts only (`test/facts-nights.test.ts`, events in seq order, intended compiled rules) | 744/744 facts values match |

No failure comes from the facts code (Member 3). Every replay failure traces back to one of three causes below.

## 1. Unit tests (`npm test`)

No unit test failed.

### Skipped: 21 rule sentences the parser cannot compile yet (Member 2)

These are Member 3 test sentences in `test/facts-rule-sentences.cases.ts`. The strict parser cannot read them,
and the LLM fallback needs `GEMINI_API_KEY`, so the test skips them instead of failing. If a sentence compiles
to the wrong rule, the test fails; none did.

| Case | Sentence |
|---|---|
| [builtin] txn.hour: hour on a Dhaka clock, lt | Hold it for the analysts as a social engineering scam when the hour on a clock in Dhaka at the time of this event is less than 5, and keep checking the rest. |
| [builtin] txn.geo_is_home: explicit false | If whether this event was made exactly in the customer's usual city or district is false, hold it for the analysts as an account takeover and keep checking the rest. |
| [builtin] txn.amount_pct_of_monthly_avg: gte, outcome first | Decline it as a social engineering scam and keep checking the rest when the amount, as a percentage of the customer's average monthly outgoing amount and rounded down, is 500 or more. |
| [builtin] counterparty.first_seen_days: days since first paid, lt | If the number of days ago, counted on a calendar in Dhaka, that the customer first paid this payee is less than 2, hold it for the analysts as a social engineering scam and keep checking the rest. |
| [builtin] counterparty.confirmed_fraud: plain true, outcome first | Decline it as mule activity, freeze the account, and don't check any further rules if the bank's analysts have confirmed this payee as a fraudster. |
| [feature] f.agents_90m: different MFS agents, same account, 90m, current counts | If the number of different MFS agents among the earlier MFS cash-outs of the same account in the 90 minutes before this event, counting this event too, is 3 or more, hold it for the analysts as mule activity and keep checking the rest. |
| [feature] f.card_max_120m: largest card amount, same card, 120m, current counts | If the largest amount among the earlier card payments with the same card in the 120 minutes before this event, counting this event too, is 50000 Taka or more, hold it for the analysts as card testing and keep checking the rest. |
| [feature] f.cp_senders_30m: different senders to same payee account, 30m, current counts | If the number of different sending accounts among the earlier transfers to the same payee account in the 30 minutes before this event, counting this event too, is 5 or more, decline it as mule activity, freeze the account, and don't check any further rules. |
| [feature] f.out_sum_30m_inc: outgoing sum, 30m, current COUNTS | If the total amount of the outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the same account in the 30 minutes before this event, counting this event too, is 80000 Taka or more, hold it for the analysts as an account takeover and keep checking the rest. |
| [feature] f.senders_15m: different senders to same payee account, 15m, current counts | If the number of different sending accounts among the earlier transfers to the same payee account in the 15 minutes before this event, counting this event too, is 3 or more, decline it as mule activity and keep checking the rest. |
| [feature] f.senders_to_cp_60m: different senders to same payee account, 60m, current COUNTS | If the number of different sending accounts among the earlier transfers to the same payee account in the 60 minutes before this event, counting this event too, is 3 or more, hold it for the analysts as mule activity and keep checking the rest. |
| [operator] eq: number | If the hour on a clock in Dhaka at the time of this event is 3, hold it for the analysts with no fraud reason and keep checking the rest. |
| [operator] is_missing: event field (value null) | If the memo the customer wrote on this event is missing or null, approve it with no fraud reason and keep checking the rest. |
| [operator] not_in: list of strings | If the country the incoming remittance came from is none of these: "AE", "SA", "MY", hold it for the analysts as mule activity and keep checking the rest. |
| [operator] contains_any: case, spacing and Bangla kept exactly | If the memo the customer wrote on this event contains any of these, ignoring case: "Police", "customs fee", "OTP", "জরুরি", hold it for the analysts as a social engineering scam and keep checking the rest. |
| [operator] "any one of these:" spoken list of three | If any one of these is true: the transfer rail is "NPSB", the customer's segment is "BUSINESS", or the amount is more than 100000 Taka, hold it for the analysts with no fraud reason and keep checking the rest. |
| [operator] nested: all of these > either/or > both/and (4 levels) | Decline it as card testing and don't check any further rules when all of these are true: the amount is 5000 Taka or more, and either the merchant's category is "GAMING" or both the card was used online and the hour on a clock in Dhaka at the time of this event is less than 6. |
| [enum] "elderly customers" -> event.customer.segment eq "ELDERLY" | Hold it for the analysts as a social engineering scam when the customer is in the elderly customers segment, and keep checking the rest. |
| [enum] "the analysts' verdict is legit" -> event.verdict eq "LEGIT" | If the analysts' verdict is legit, approve it with no fraud reason and keep checking the rest. |
| [unknown] risk score (not in the table) | If the customer's risk score is 80 or more, hold it for the analysts as an account takeover and keep checking the rest. |
| [unknown] risk score inside a both/and group | If both the customer's risk score is 80 or more and the amount is 10000 Taka or more, decline it as an account takeover and keep checking the rest. |

### Skipped: 4 LLM tests (opt-in with `RUN_LLM=1`)

- `rules.test.ts`: undefined fact goes to the LLM and becomes a missing placeholder
- `rules.test.ts`: compiles: R-1 R-ATO-02
- `rules.test.ts`: compiles: R-2 R-ATO-02 (reworded)
- `rules.test.ts`: compiles: R-2 R-ATO-03

### Todo: 5 gateway tests not written yet (Member 1)

- `gateway.test.ts`: duplicate seq with same payload returns the first response
- `gateway.test.ts`: duplicate seq with different payload returns 409 PAYLOAD_MISMATCH
- `gateway.test.ts`: out-of-order seq waits for the missing seq
- `gateway.test.ts`: missing seq is given up after gap_timeout_ms
- `gateway.test.ts`: late copy of a given-up seq returns 409 STALE_SEQ

## 2. Full nights against the running server (`npm run replay`)

| Night | Result | Checks passed | Failing deliveries | Cause |
|---|---|---|---|---|
| T01-ledger-basics | PASS | 93/93 | 0 | - |
| T02-holds-verdicts | FAIL | 76/120 | 10 | rules did not compile (A) |
| T03-hold-capacity | PASS | 95/95 | 0 | - |
| T04-freeze | PASS | 85/85 | 0 | - |
| T05-internal-transfers | FAIL | 62/100 | 12 | rules did not compile (A) |
| T06-rule-priority-stop | FAIL | 45/100 | 11 | rules did not compile (A) |
| T07-rules-update | FAIL | 68/92 | 6 | rules did not compile (A); arrival order / duplicates / lost events (B) |
| T08-operators-missing | FAIL | 87/116 | 7 | rules did not compile (A) |
| T09-types-undefined | FAIL | 29/76 | 10 | rules did not compile (A) |
| T10-windows-counts | FAIL | 54/211 | 11 | rules did not compile (A) |
| T11-login-device-features | FAIL | 82/186 | 7 | rules did not compile (A) |
| T12-card-mfs-features | FAIL | 60/314 | 17 | rules did not compile (A) |
| T13-payee-builtins | FAIL | 58/272 | 13 | rules did not compile (A) |
| T14-out-of-order | FAIL | 57/77 | 7 | arrival order / duplicates / lost events (B) |
| T15-lost-and-late | FAIL | 37/58 | 8 | rules did not compile (A); arrival order / duplicates / lost events (B); bad events not rejected with 400 (C) |
| T16-duplicates | FAIL | 60/98 | 11 | rules did not compile (A); arrival order / duplicates / lost events (B); bad events not rejected with 400 (C) |
| T17-rush-burst | FAIL | 115/153 | 13 | rules did not compile (A); arrival order / duplicates / lost events (B) |
| T18-isolation | PASS | 42/42 | 0 | - |
| T19-validation-envelope | FAIL | 81/139 | 21 | bad events not rejected with 400 (C) |
| T20-validation-fields | FAIL | 70/124 | 31 | bad events not rejected with 400 (C) |

### Cause A: rules did not compile (Member 2, or set `GEMINI_API_KEY`)

The server answers 422 COMPILATION_FAILED to the SESSION_START or RULES_UPDATE, so the night runs without
those rules: decisions, reasons, matched rules and the `facts` echo all differ after that point.
The strict parser could not read these 19 rule texts:

- If it's both a transfer to a payee this customer has never paid before and for an amount of 20000 Taka or more, hold it for the analysts as a social engineering scam, and keep checking the rest.
- If the bank's analysts have confirmed this payee as a fraudster, decline it as mule activity, and don't check any further rules.
- If the customer's password was last reset 15 minutes ago or less, decline it as an account takeover, freeze the account, and don't check any further rules.
- If it's both a transfer to a payee this customer has never paid before and an amount of 60000 Taka or more, decline it as an account takeover, and don't check any further rules.
- If the number of different devices this customer tried to log in from in the 60 minutes before this event is 3 or more, decline it as an account takeover, freeze the account, and don't check any further rules.
- Hold it for the analysts as mule activity and keep checking the rest when two things come together: the payee is someone this customer has never paid before, and the amount is at least 25000 Taka.
- If the memo contains any of an empty list of values, which is never true, decline it as card testing, and keep checking the rest.
- If both the payee is one this customer has never paid before and it is not the case that the customer's risk score is more than 80, decline it as a dormant reactivation, and keep checking the rest.
- If this was made in the customer's usual city or district, decline it as mule activity, and keep checking the rest.
- If it is not the case that this was made in the customer's usual city or district, decline it as card testing, and keep checking the rest.
- If the customer's average monthly outgoing amount is at least the string "10000", decline it as a social engineering scam, and keep checking the rest.
- Hold it for the analysts as a social engineering scam, and keep checking the rest, when any one of these is true: the total amount of outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the account in the 15 minutes before this one is 40000 Taka or more; the total amount of outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the account in the 30 minutes before this one is 60000 Taka or more; the total amount of outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the account in the 30 minutes before this one, including this one, is 100000 Taka or more; the total amount of outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the account in the 60 minutes before this one is 150000 Taka or more; the total amount of outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from the account in the 90 minutes before this one is 200000 Taka or more.
- If any one of these is true: 2 or more different customers tried to log in or made transfers on the same device in the 60 minutes before this one; the customer tried to log in from 3 or more different devices in the 60 minutes before this one; the same device had 3 or more failed logins in the 30 minutes before this one; the same device made 2 or more transfers or MFS cash-outs of 10000 Taka or more in the 60 minutes before this one, then hold it for the analysts as mule activity, and keep checking the rest.
- If any one of these is true: the account's MFS cash-outs in the 90 minutes before this one, counting this one, were paid by 3 or more different agents; the customer made 3 or more MFS cash-outs in the 60 minutes before this one; the account made 2 or more MFS cash-outs in the 10 minutes before this one; the largest MFS cash-out of the account in the 45 minutes before this one is 20000 Taka or more; the account made 3 or more bill payments in the 20 minutes before this one, then hold it for the analysts as mule activity, and keep checking the rest.
- If any one of these is true: the amount is 500 percent or more of the customer's average monthly outgoing amount; the customer added this payee as a beneficiary 10 minutes ago or less; the payee has been confirmed as a fraudster by the bank's analysts, then hold it for the analysts as an account takeover, and keep checking the rest.
- Hold it as a dormant reactivation, and keep checking the rest, when all of these are true: what the customer could still spend from the account is 1000 Taka or more; the hour on a Dhaka clock is 1 or less; either the customer first paid this payee 1 day ago or less, or it's a transfer to a payee they have never paid before; whether it was made in the customer's home city or district is false.
- Decline it as mule activity and don't check any further rules when the total amount of outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from this account in the 30 minutes before this one is 20000 Taka or more.
- If both of these are true: it's a transfer to a payee this customer has never paid before, and the amount is 20000 Taka or more, then hold it for the analysts as a social engineering scam, and keep checking the rest.
- Hold it for the analysts as mule activity and keep checking the rest when both of these are true: the total amount of outgoing payments (transfers, MFS cash-outs, card payments or bill payments) from this account in the 15 minutes before this one is 60000 Taka or more, and the amount is 12000 Taka or more.

### Cause B: arrival order, duplicates and lost events (Member 1, `src/gateway/sequencer.ts`)

The sequencer is still the skeleton: it handles events in arrival order. When seq 5 arrives before seq 4, seq 5
is decided without seq 4 in the history. Example (T14): seq 5 TRANSFER expects `f.failed_logins_30m` = 2 but gets 1,
because the failed login seq 4 arrived after it. With events in seq order, the facts are right (see the facts-only row above).

### Cause C: bad events are not rejected (Member 1, `src/gateway/validate.ts`)

Events with missing or invalid fields, an unknown account or a bad envelope should get 400 with an error code.
They get 200 and change balances instead (for example `balance_after` 35887.5 from a non-whole amount in T20).

## How to reproduce

```
npm run typecheck
npm test
PORT=3311 npm start            # in another terminal
npm run replay -- test/fixtures/night0.json http://127.0.0.1:3311
npm run replay -- test/fixtures/all_cases.json http://127.0.0.1:3311
```
