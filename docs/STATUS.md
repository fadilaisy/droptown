# Drop City status: gap analysis, tests, backlog

Branch: fix/p0-acceptance (after PR #4 merged as e98e68d). Date: 2026-12-10.
"Done" below means code on this branch plus a test that ran. "Browser" means the Playwright run in `web/e2e/p0.e2e.mjs`
against a stub Courier that serves real `agents/src` output over fixture events. Fixture tx hashes are made up.
Nothing here was run on the Aevum testnet.

## Code review findings on PR #4

| # | Finding | Fix | Regression test (agents/test/review-findings.test.js) | Fails on main? |
|---|---|---|---|---|
| 1 | Replay kept round-less events after the round | `roundCut` + `beforeCut` in evolution.js | "does not show a revoke or pause ... in a round 1 replay" | Yes |
| 2 | Replay used current appeal outcomes | `casesAt` uses submit/ruling time vs the cut; "not recorded" when unknown; store fills missing block times | 4 tests under "finding 2" | Yes (3 of 4) |
| 3 | Stale claim list frozen as a new round | `syncEligibility` records only when claims root = on-chain root (city-sync.js) | "records only when the list's root matches" | n/a (new module; old code froze any list) |
| 4 | Public endpoints exposed reasons, scores, signals, signatures | privacy.js: neutral /city, /scout, /appeals, /review; POST /case (wallet CaseView), POST /mayor/cases (Mayor MayorView); mayor.js signs | 4 tests under "finding 4" + browser step 4 | n/a (new module) |
| 5 | Appeal flag list read once at start | `scoutIndex(loadReport())` on every use (scout-state.js) | "lets a wallet flagged after start appeal" | n/a (wiring in courier.js) |
| 6 | Revoked Courier stayed revoked after re-authorization | latest CourierSet/CourierRevoked decides (city.js, evolution.js) | "uses the latest set/revoke event" | Yes |

Findings 3 to 5 sit in `courier.js` wiring, which has no unit test harness. The fix moved the logic into pure modules, and the tests cover those modules.

## The 18 decisions

| ID | Decision | Status | Evidence |
|---|---|---|---|
| O1 | City-first experience | Partial | City shows without a wallet (browser step 1). Organizer journey missing |
| O2 | Live delivery, no blocking success overlay | Done (P0 scope) | Deliveries list from confirmed chain events only (browser steps 1-3); claim confirmation is inline, not a modal |
| O3 | Historical replay | Partial | `/city/replay` read-only, findings 1-2 tests. No replay UI |
| O4 | Sandbox | Partial | mode "simulation" flag only; no engine |
| O5 | Building controls + central management | Missing | - |
| O6 | Semantic zoom + overlays | Missing | P1/P2 |
| O7 | Buildings, NPCs, agent network | Partial | agent feed; no NPCs |
| O8 | Adaptive mobile HUD | Done (P0 scope) | Bottom sheet folds, CTA in viewport and not covered (browser step 3, 390x844) |
| O9 | Dedicated transaction review | Partial | Review-and-sign step exists on /claim; not re-run in a browser on this branch |
| O10 | Contextual onboarding | Partial | UX-branch mission hints; no goal onboarding |
| V1 | B2B2C, claimer-first | Partial | Claimer flow; no Organizer Studio |
| V2 | City-first, persistent eligibility CTA | Done (P0 scope) | EligibilityBar on every live city view (browser steps 1, 3) |
| V3 | Hybrid eligibility + formal appeals | Done (P0 scope) | Neutral public words; reason only after CaseView signature (browser step 4); reinstatement "from round N+1, not retroactive" |
| V4 | Cinematic round replay | Missing (data ready) | P1 |
| V5 | Dual-mode simulation | Missing | P1/P2 |
| V6 | Organizer Studio | Missing | P1 |
| V7 | Goal-based onboarding | Missing | P1 |
| V8 | Progressive evolution | Partial (Release 1 live) | City growth panel + map dimming from recorded stages (browser steps 1-2); Release 2/3 not started by design |

Count: 4 done (P0 scope), 9 partial, 5 missing.

## Acceptance criteria

| # | Criterion | Evidence | State |
|---|---|---|---|
| 1 | Existing functionality survives | CI on this PR: forge, bytecode check, agents unit + anvil e2e | See PR checks |
| 2 | Returning wallets keep properties | unit tests + browser step 2 (same window transform across rounds) | Met (fixtures) |
| 3 | New wallets get new properties | unit tests + browser step 2 ("1 new in round 2") | Met (fixtures) |
| 4 | Confirmed tx -> delivery | deliveries only from chain events with a tx; browser lists them | Met (fixtures); animation not asserted |
| 5 | Eligibility change keeps claims | unit test | Met |
| 6 | Appeal timing | unit tests; claim card text "Reinstated from round N+1" | Met |
| 7 | Replay cannot change live state | unit tests, findings 1-2 | Met (no UI yet) |
| 8 | Simulation cannot move money | no simulation engine yet | Not met |
| 9 | Unauthorized wallets blocked | contract tests; Mayor-only rulings and MayorView; CaseView tests | Met for existing operations |
| 10 | Mobile check and claim | browser step 3 (check); claim on phone not run end to end | Partial |
| 11 | First-time understanding | no usability test | Not verified |
| 12 | Evidence per decision | tables above | This file |

## Tests actually run (this PC, 2026-12-10)

| Command | Result |
|---|---|
| `npx vitest run --exclude "**/e2e.*"` (agents) | 10 files, 111 tests passed |
| same review-findings file on main's code | 5 failed, 8 passed (findings 1, 2, 6 reproduce) |
| `npx next build` (web) | compiled, 4 routes |
| `node e2e/p0.e2e.mjs` (web, Chromium, stub Courier) | all 21 checks passed |
| `node scripts/two-round-preflight.js` (agents, read-only) | chain 44005 reached; no keys, no vault |

Not run here: forge and the anvil e2e (no Foundry on this PC). CI runs them. `web/e2e/city.e2e.mjs` and `claim.e2e.mjs` still need anvil and a real Courier. They were updated for private reasons but not run.

## Needs the owner

- Approval for the two-round testnet run (docs/TESTNET_TWO_ROUNDS.md). It spends test gas and needs keys.
- Merge of this PR into main.

## Backlog

P0 left: two real testnet rounds (approval); full-chain browser e2e in CI (anvil + Courier + web); claim on phone end to end.
P1: goal onboarding (V7), replay chapters UI (V4), Organizer Studio with role checks (V6), Explore Mode on a fake adapter with no write path (V5), basic overlays (O6), NPC hints (O7).
P2: Test Lab, forks, scrubbing, districts, customization, showcases.