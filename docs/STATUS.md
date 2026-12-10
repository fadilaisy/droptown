# Drop City status: gap analysis, tests, backlog

Branch: migration/jakarta-to-droptown (PR #4). Date: 2026-12-10.
Statuses below were checked against this branch's code, not taken from the earlier Jakarta audit.
"Done" means code plus a unit test on this branch. Nothing here was checked in a browser or on the testnet.

## The 18 decisions

| ID | Decision | Status | Evidence on this branch | Gap |
|---|---|---|---|---|
| O1 | City-first experience | Partial | web/app/city/page.js, sample town banner | Claimer/organizer journeys not split |
| O2 | Live Courier delivery | Partial | CityCanvas pods; evolve() deliveries list only confirmed chain claims with tx | UI not yet fed from /city/evolution |
| O3 | Historical replay | Partial (data) | GET /city/replay?round=N, evolve(mode "replay") read-only; test "replays round 1 without touching live state" | No replay UI; scrubbing deferred (P2) |
| O4 | Sandbox | Partial (boundary) | evolve(mode "simulation") marks simulated + readOnly | No simulation engine or UI |
| O5 | Building controls + central management | Missing | - | Organizer Studio not built |
| O6 | Semantic zoom + overlays | Missing | - | P1/P2 |
| O7 | Buildings, NPCs, agent network | Partial | agent feed on city page | NPCs, network view missing |
| O8 | Adaptive mobile HUD | Partial | UX polish branch (touch, claimer status beside map) | Bottom sheets not built; not tested on a phone |
| O9 | Transaction review | Partial | claim page: preview + sign EIP-712, Courier relays | Not verified in browser on this branch |
| O10 | Contextual onboarding | Partial | UX branch: house reveal to claim guidance | Goal-based onboarding missing |
| V1 | B2B2C, claimer-first | Partial | claimer flow exists; no organizer area | Organizer Studio |
| V2 | City-first, persistent eligibility CTA | Partial | city page claimer status | Persistent CTA not checked |
| V3 | Eligibility + formal appeals | Partial | appeals.js signed appeal + Mayor ruling; evolve() neutral words, effectiveRound = round + 1, retroactive false | Private case view UI; Appeal.js still shows Scout reason card |
| V4 | Cinematic round replay | Missing (data ready) | /city/replay | Chapters UI (P1) |
| V5 | Dual-mode simulation | Missing | mode boundary only | Explore Mode (P1), Test Lab (P2) |
| V6 | Hybrid management + Organizer Studio | Missing | - | P1 |
| V7 | Adaptive goal-based onboarding | Missing | - | P1 |
| V8 | Progressive city evolution | Partial (Release 1 engine) | city-store.js + evolution.js: empty, foundation, settlement, delivery, review, next-round | UI must render stages; Release 2/3 not started (by design) |

Count: 0 fully done, 12 partial, 6 missing.

## Acceptance criteria

| # | Criterion | Evidence |
|---|---|---|
| 1 | Existing functionality survives | CI on PR #4: forge tests, bytecode check, agents tests incl. anvil e2e - see PR checks |
| 2 | Returning wallets keep properties | test "keeps the same property for a returning wallet", "survives a restart" |
| 3 | New wallets get new properties | same test (wallet D, createdRound 2) |
| 4 | Confirmed tx -> delivery animation | data: evolve().deliveries; animation not verified |
| 5 | Eligibility change keeps claims | test "keeps a claim when the wallet is not eligible later" |
| 6 | Appeal timing | test "uses neutral words and says when an appeal takes effect" |
| 7 | Replay cannot change live state | test "replays round 1 without touching live state"; endpoint computes from a copy |
| 8 | Simulation cannot move money | Not met: no simulation engine yet; only the mode flag |
| 9 | Unauthorized wallets blocked | Existing: contract 2-of-3 + Courier caps (forge tests), Mayor-only rulings (appeals tests) |
| 10 | Mobile check and claim | Not verified |
| 11 | First-time understanding | Not verified |
| 12 | Evidence per decision | table above |

## Tests actually run (this PC, 2026-12-10)

Command: `npx vitest run --exclude "**/e2e.*" --maxWorkers=1` in agents/.
Result: 9 files, 98 tests passed (before the appeal-word change). After it: city-evolution + city 18/18 passed.
Not run here: forge tests and anvil e2e (Foundry not installed), web build, web e2e (low memory, no browser run).
CI (GitHub Actions) runs forge, the bytecode check and all agents tests on every push to PR #4.

## Not done, needs the owner

- Testnet writes (fund, approve root, gasless claims for two real rounds): needs approval and keys. No tx hashes are claimed here.
- Merge of PR #4 into main.

## Backlog (in order)

P0
1. City page reads /city/evolution: stages, lights, deliveries; persistent eligibility CTA.
2. Mobile bottom sheet for claim; delivery feedback without a blocking card.
3. Appeal.js: neutral words in public, reasons only in the wallet's own case view.
4. Two real testnet rounds (after approval), evidence table in README.
5. Web build + e2e in CI.
P1: onboarding goals (V7), replay chapters UI (V4), Organizer Studio with role checks (V6), Explore Mode with a fake adapter that has no write path (V5), basic overlays (O6).
P2: Test Lab, forks, scrubbing, districts, customization, showcases.