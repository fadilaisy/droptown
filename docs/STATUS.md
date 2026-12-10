# Drop City status: gap analysis, tests, backlog

Branch: `fix/p0-acceptance` (PR #5, after PR #4 merged as `e98e68d`). Date: 2026-12-10.

"Done" means code on this branch plus a test that ran. Three kinds of evidence are separated below:

- **unit / HTTP**: agents tests, including real HTTP calls to the Courier app with a fake chain.
- **local chain**: anvil with chain id 44005, Shanghai, real contract writes and real signatures. These are local hashes, not testnet evidence.
- **browser**: Playwright against either the local chain + real Courier, or the P0 stub that serves real `agents/src` output over fixture events. Fixture tx hashes are made up and only used by `p0.e2e.mjs`.

Nothing in this file was executed on the Aevum testnet.

## PR #5 review findings (2026-12-10)

| Priority | Finding | Fix | Regression evidence |
|---|---|---|---|
| P1 | City said "Can claim" from a claim file that quote and relay did not use | `courier-core.js` exports one `matchesRound(claims, state)` check. `quote`, `relay` and `/city` all read the claim file per request and compare its root with the open round's on-chain root. `/city` returns `claimListCurrent`; the eligibility bar says the list is being checked instead of "Can claim" during a transition. | `agents/test/http.integration.test.js`: stale root -> quote 503, relay 503, city has no eligible wallets and `claimListCurrent: false`; new root is picked up without a restart. |
| P1 | Two-round runbook could not finish: Courier expired at round 1's deadline and the Scout report was assumed, not produced | `scripts/testnet-path.js` gives the Courier its own `COURIER_HOURS` (default `ROUND_HOURS + 24`) and writes `out/round1/scout-candidates.json`, `claims.json` and `testnet-run.json`. The runbook now generates the report with `scout-cli.js`, refills with `scripts/fund-vault.js`, opens round 2, and renews the Courier with a fresh 2-of-3 grant before claims. | `agents/test/e2e.runbook.anvil.test.js`: after the time jump the old grant cannot pay, a 2-of-3 renewal can. `e2e.testnet-path.anvil.test.js`: `courierExpiry > roundDeadline` and round-1 Scout inputs exist. |
| P2 | Replay dropped events logged before the next round opened when both shared a block | `roundCut` records the next round-open's block and log index; `beforeCut` compares both. Same-block events with a lower log index stay in round N. | `agents/test/city-evolution.test.js`: `courier-set` at block 25 log 0 is in round-1 replay, `courier-revoked` at log 2 is not. |

## Follow-up review on 3cded61

| Finding | Fix | Evidence |
|---|---|---|
| Round 2 switched to `out/round2/appeals.json`, so replay would lose round-1 appeals | The runbook now uses one campaign-wide `out/appeals.json` for round 1, round 2, `next-round-cli` and replay. `courier-app.js` documents that the store must not be swapped per round. | `city-evolution.test.js`: round-1 appeal outcomes remain in round-1 replay after round 2 opens. |
| The two-round demo waited seven days for round 1 | The runbook has a fast path with `ROUND_HOURS=1` and `COURIER_HOURS=2`. One confirmed Aevum payout is the first milestone; round 2 uses the same short values. | Helper defaults remain 168/192 for production-like rounds; the fast path is explicit. |
| Railway and train art were still in the city | Removed `elevated-transit-supports`, `curved-transit-viaduct` and `transit-train` from `web/public/city-art.svg`, plus the stale comment in `CityCanvas.js`. | Source search has no railway, viaduct or train references. |

## Earlier code review findings on PR #4

| # | Finding | Fix | Regression test | Fails on main? |
|---|---|---|---|---|
| 1 | Replay kept round-less events after the round | `roundCut` + `beforeCut` in evolution.js | "does not show a revoke or pause ... in a round 1 replay" | Yes |
| 2 | Replay used current appeal outcomes | `casesAt` uses submit/ruling time vs the cut; "not recorded" when unknown; store fills missing block times | 4 tests under "finding 2" | Yes (3 of 4) |
| 3 | Stale claim list frozen as a new round | `syncEligibility` records only when claims root = on-chain root (city-sync.js) | "records only when the list's root matches" | n/a (new module; old code froze any list) |
| 4 | Public endpoints exposed reasons, scores, signals, signatures | privacy.js: neutral `/city`, `/scout`, `/appeals`, `/review`; private `POST /case` and `POST /mayor/cases`; `mayor.js` signs | HTTP integration + browser local-chain appeal flow | n/a (new module) |
| 5 | Appeal flag list read once at start | `scoutIndex(loadReport())` on every use (scout-state.js) | "lets a wallet flagged after start appeal" + HTTP "re-reads a newly published report" | n/a (wiring) |
| 6 | Revoked Courier stayed revoked after re-authorization | latest CourierSet/CourierRevoked decides (city.js, evolution.js) | "uses the latest set/revoke event" | Yes |

Findings 3 to 5 now have HTTP-level coverage in `agents/test/http.integration.test.js`, not only pure-module tests. The tests start the real `courier-app.js` handler on an ephemeral port and call it with `fetch`.

## Privacy and round consistency (new in this update)

- Public `GET /scout/:address` returns only `{ round, status }`. A flagged wallet and an unknown wallet that is not on the list return the same body. `canAppeal`, appeal status and the appeal window moved to the signed private view.
- Public `/city` omits restricted wallets instead of listing them as "not eligible", and its `totals` do not count or label them.
- `POST /case` and `POST /mayor/cases` use an EIP-712 domain with `verifyingContract = vault`, plus `campaign`, the open `round`, and a random single-use `nonce`. `GET /view-context` supplies the values to sign. Replays get 409; another vault, campaign or round is rejected.
- `round-guard.js` is the single check for claim-list root and Scout-report round. `/appeal` rejects a different round or a report that is not for the open round. A stale report cannot restrict a wallet, grant an appeal, or feed Mayor review.
- `courier.js` is a thin entry point; routes live in `courier-app.js` so the real server can be tested over HTTP.

## Browser organizer flow (feat/organizer-metamask)

| Part | State | Evidence |
|---|---|---|
| `/organize`: fund, propose round + Courier from MetaMask | Built | `web/e2e/organize.e2e.mjs` on a local chain in CI (`web-chain`) |
| Second Mayor approves in the browser (2 of 3 kept) | Built | same e2e |
| Courier `POST /claims`, kept only on on-chain root match | Built | `agents/test/http.integration.test.js`, `agents/test/vercel-courier.test.js` |
| Connect switches MetaMask to Aevum | Built | `web/e2e/claim.e2e.mjs` |
| Deploy a vault from the browser | Built | organize e2e checks code at the new address |
| Real Aevum payout through the browser | Not run | needs the owner's MetaMask Mayors, tUSD8 and the live Courier |

## The 18 decisions

| ID | Decision | Status | Evidence |
|---|---|---|---|
| O1 | City-first experience | Partial | City shows without a wallet (local-chain browser + P0 browser). Organizer journey missing |
| O2 | Live delivery, no blocking success overlay | Done (P0 scope) | Local-chain browser: 5 real local-chain claims appear in the list and light windows; claim confirmation is inline, not a modal |
| O3 | Historical replay | Partial | `/city/replay` read-only, findings 1-2 tests and same-block cutoff test. No replay UI |
| O4 | Sandbox | Partial | Sample town has no live Courier data, claim link or wallet control (local-chain browser); no separate engine |
| O5 | Building controls + central management | Missing | - |
| O6 | Semantic zoom + overlays | Missing | P1/P2 |
| O7 | Buildings, NPCs, agent network | Partial | agent feed; no NPCs |
| O8 | Adaptive mobile HUD | Done (P0 scope) | Local-chain browser at 390x844: bottom sheet folds, CTA stays in viewport and is not covered, no horizontal scroll |
| O9 | Dedicated transaction review | Done (P0 scope) | Local-chain browser claim flow: review screen, wallet signature, confirmed receipt link; reject path sends nothing |
| O10 | Contextual onboarding | Partial | UX-branch mission hints; no goal onboarding |
| V1 | B2B2C, claimer-first | Partial | Claimer flow; no Organizer Studio |
| V2 | City-first, persistent eligibility CTA | Done (P0 scope) | EligibilityBar on every live city view (local-chain browser + P0 browser) |
| V3 | Hybrid eligibility + formal appeals | Done (P0 scope) | Local-chain browser: neutral public card, private reason after CaseView, signed appeal, Mayor overturn, 50.0% counter; reinstatement "from round N+1, not retroactive" |
| V4 | Cinematic round replay | Missing (data ready) | P1 |
| V5 | Dual-mode simulation | Missing | P1/P2 |
| V6 | Organizer Studio | Missing | P1 |
| V7 | Goal-based onboarding | Missing | P1 |
| V8 | Progressive evolution | Partial (Release 1 live) | Local-chain browser: stages from recorded events, returning window keeps its transform, new home in round 2; Release 2/3 not started by design |

Count: 5 done (P0 scope), 7 partial, 6 missing.

## Acceptance criteria

| # | Criterion | Evidence | State |
|---|---|---|---|
| 1 | Existing functionality survives | 128 agent tests incl. contract anvil e2e; CI forge, bytecode, agents and web jobs | Met on this branch; see PR checks |
| 2 | Returning wallets keep properties | unit tests + local-chain browser + P0 browser (same window transform across rounds) | Met (local chain) |
| 3 | New wallets get new properties | unit tests + P0 browser ("1 new in round 2") | Met (fixtures) |
| 4 | Confirmed tx -> delivery | local-chain browser lists 5 relayed claims with local tx hashes; P0 browser lists fixture deliveries | Met on local chain; animation not asserted |
| 5 | Eligibility change keeps claims | unit test | Met |
| 6 | Appeal timing | local-chain browser: signed appeal, Mayor ruling, private status, public false-positive counter | Met on local chain |
| 7 | Replay cannot change live state | unit tests, findings 1-2, same-block cutoff | Met (no UI yet) |
| 8 | Simulation cannot move money | local-chain browser: sample town has no live Courier data, no claim link, no wallet control | Met for the sample simulation |
| 9 | Unauthorized wallets blocked | contract tests; HTTP 401/403/409 tests for case views, Mayor views, stale reports and replays; real Mayor CLI | Met for existing operations |
| 10 | Mobile check and claim | local-chain browser at 390x844 checks eligibility, bottom sheet, CTA and no horizontal scroll; claim flow ran at desktop size | Partial: phone claim not run end to end |
| 11 | First-time understanding | no usability test | Not verified |
| 12 | Evidence per decision | tables above | This file |

## Tests actually run (this PC, 2026-12-10)

| Command | Result |
|---|---|
| `npx vitest run` (agents, Foundry on PATH) | 15 files, 129 tests passed, including HTTP integration and four anvil suites |
| `npx next build` (web) | compiled, 4 routes |
| `node e2e/p0.e2e.mjs` (web, Chromium, stub Courier) | all checks passed |
| `node e2e/claim.e2e.mjs` (web, Chromium, local anvil + real Courier) | ALL PASS: wallet rejection, private case, signed appeal, Mayor overturn, counter, gasless claim, already claimed |
| `node e2e/city.e2e.mjs` (web, Chromium, local anvil + real Courier) | passed: 5 real local claims, lit windows, feed, neutral public data, stable home, sample mode, desktop and mobile layouts |
| `node scripts/two-round-preflight.js` (agents, read-only) | chain 44005 reached; no keys, no vault |
| `node scripts/fund-vault.js` (local anvil) | refilled 1000 units; gasUsed 71070 (local only) |
| GitHub CI on `8f0a0b6` | `test`, `web` and the new `web-chain` job all passed, twice (push and pull_request runs) |

Foundry (`anvil`, `forge`, `cast`) is installed under `C:\Users\Pongo\.kiro\crew\workspace\tools\foundry`, outside the repo. The agents suite runs the anvil tests; CI installs Foundry itself.

## Needs the owner

- Approval of the two-round Aevum testnet plan in `docs/TESTNET_TWO_ROUNDS.md`, including its wallets, gas estimate and exact transactions. It spends test gas and needs keys. No testnet writes have been made.
- Merge of PR #5 into main. This branch does not merge it.
- Restore the `sandbox-escape-ssh-self` safety rule if it is still off.

## Remaining blockers

- Real Aevum testnet evidence does not exist yet. The local-chain browser job does not prove testnet payouts.
- Phone claim flow has not been run end to end at 390x844 (the phone city and eligibility flow has).
- The `web-chain` CI job runs the real local chain and Courier in GitHub Actions and passed on `8f0a0b6`. It still does not prove an Aevum testnet payout.
- The landing pop exists only in the Vercel demo, not in this repository. It is not part of this P0 branch. The railway and train were removed from the city SVG.

## Backlog

P0 left: two real testnet rounds (approval); phone claim end to end. The chain-backed browser CI job is in place and passing.
P1: goal onboarding (V7), replay chapters UI (V4), Organizer Studio with role checks (V6), Explore Mode on a fake adapter with no write path (V5), basic overlays (O6), NPC hints (O7).
P2: Test Lab, forks, scrubbing, districts, customization, showcases.
