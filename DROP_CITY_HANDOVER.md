# Drop City — master product handover

Date: 10 December 2026. Repository: https://github.com/fadilaisy/Jakarta. Original grooming 1000 XP + V2 800 XP = 18 finalized decisions. Design completion is not implementation completion.

## Product identity
“An airdrop you can watch.” Primary users: legitimate airdrop claimers; customers: Web3 distribution organizers; operational roles: authorized administrators. Problem: wallet farming, gas barriers, opaque eligibility, unilateral control and false flags. Solution: AI-assisted risk assessment, accountable governance, gasless claims, appeals and a living city representing actual distribution activity. B2B2C, claimer-first experience. QDay Aevum testnet chain 44005, tUSD8 (6 decimals); no new token promised. Scout assesses risk, Mayor approves roots (2 of 3), Courier relays claims under caps and revocable authority.

Original usability issue: first-time user clicked without understanding; full-screen success obscured delivery; real-wallet users need clear review. City should be visible without wallet connection; primary disconnected CTA is Check my eligibility, not a forced tutorial.

## Original campaign — all ten decisions
| ID | Decision | Final interpretation | Prior audit |
|---|---|---|---|
| O1 | City-first shared experience | Guided exploration, sandbox and live city; V2 prioritizes claimers | Partial |
| O2 | Live delivery visualization | Confirmed vault-to-house delivery animation; no blocking success card | Implemented in part; UX unverified |
| O3 | Historical replay/time scrubbing | Read-only history, fork separately; V2 cinematic rounds first, continuous scrubbing deferred | Missing |
| O4 | Full sandbox | Hypothetical eligibility, rules, rewards, budgets, bots, overrides and comparisons; advanced fork deferred | Deferred |
| O5 | Hybrid building controls | Contextual buildings plus centralized management, role permissions | Partial |
| O6 | Semantic zoom and overlays | City/district/building levels; eligibility, distribution, risk, token flow overlays | Missing |
| O7 | Buildings, NPCs, agent network | Permanent landmarks, event-driven NPCs, evidence/dependency overlay; short dialogue and camera follow optional, not locked | Partial |
| O8 | Adaptive mobile HUD | Floating HUD, collapsible sheets, timeline, minimize during delivery | Partial |
| O9 | Dedicated transaction review | Explicit review/signature, wallet-free exploration, read-only replay, isolated simulation | Substantial claim flow exists; integration unverified |
| O10 | Contextual onboarding and showcase | Optional hints; developer-authored showcase deferred, V2 goal-based onboarding | Missing |

## V2 campaign — all eight decisions
| ID | Decision | Acceptance intent | Prior audit |
|---|---|---|---|
| V1 | B2B2C | Claimer-first experience, organizer-enabled infrastructure | Partial |
| V2 | City-first role-based journey | Persistent eligibility/reward action; secondary authorized organizer access | Partial |
| V3 | Hybrid eligibility and appeals | City context plus formal evidence-based private case review; neutral restriction labels; reinstatement timing | Partial |
| V4 | E: Cinematic round replay | Round chapters, recorded events, personal history and evidence; objectives nostalgia, trust, ownership, analytics; not unrestricted scrubbing | Missing |
| V5 | C: Dual-mode simulation | Explore Mode for claimers; Test Lab for organizers; shared renderer, isolated execution; advanced Test Lab deferred | Missing |
| V6 | C: Hybrid management | Contextual buildings + Organizer Studio; D agent-directed management future only | Partial |
| V7 | D: Adaptive goal-based onboarding | Dismissible guidance for check rewards, explore, manage; switch goals, remember progress, optional NPCs | Missing |
| V8 | I: Progressive evolution roadmap | G citizen lifecycle → D multidimensional districts → F cosmetic customization | Partial |

## City evolution
Product releases add capabilities; distribution rounds advance city state. Phase 1 (hackathon): empty land → funded vault/authorized agent foundation → eligible properties → confirmed delivery lights → review/appeal status → next round returning properties and new plots. These are illustrative stages, not a mandatory linear event order. Preserve property IDs and historical claim records. Do not imply every wallet is a human or every investigation improves trust. Revoked Courier stops authorized delivery; visual state must reflect evidence.
Phase 2: independently evolving community, financial, logistics, security and governance districts; growth reflects recorded activity, not trustworthiness. Phase 3: organizer branding, themes, layouts and cosmetic milestones; never allow customization to falsify financial/security meaning. All phases extend the same engine.

## Prior source audit (verify against local HEAD)
Selective GitHub inspection identified `agents/src/rounds.js` returning/new/reinstated/newly flagged participants; `agents/src/events.js` normalized events; `agents/src/city.js` current in-memory snapshot and recent feed (reported 40 events, UI eight); `web/components/CityCanvas.js` fixed artwork and status-grouped `layoutWallets()` slots; `web/public/city-art.svg`; `web/lib/city.js` deterministic sample; `/city` and `/claim`; `web/components/Appeal.js` signed appeal flow; `agents/src/scout.js`, `risk.js`, `appeals.js`, `review.js`, `courier.js`; operational CLIs for Scout, Merkle, Mayor, next round and review. Verify filenames and behavior. No organizer route, durable property registry, full replay or simulation engine identified. Prior coverage: 2 substantial, 9 partial, 6 missing, 1 deferred (qualitative, overlapping decisions).
README describes EIP-3009 funding, EIP-712 claims/appeals, Merkle roots, 2-of-3 approval, gasless claimFor, relay cap/revocation, appeal rulings and next-round reinstatement. Post-claim shared-sink analysis can flag farms missed in round one. Risk bands and thresholds are documented but must be checked in code; not probabilities of fraud. README previously had deployment placeholders; no independent test execution, contract audit or deployment verification occurred. Historical on-chain logs may be recoverable; overwritten off-chain findings may not be.

## Target architecture
Chain and existing agents → normalized events and durable round snapshots → persistent property registry → deterministic evolution reducer → shared renderer for live/replay/simulation. Separate simulation adapter with no live write capability. Organizer Studio wraps existing operations with explicit role checks. SQLite is a candidate only if durable deployment storage is available; otherwise choose supported persistence. Chain remains authoritative. Proposed entities: campaigns, citizens, properties, rounds, eligibility snapshots, city events, appeals references, city snapshots.

## Demo narrative (proposed 4:30; verify competition rules)
0:00 problem; 0:25 foundation; 0:55 gasless delivery; 1:40 Scout post-claim investigation; 2:25 appeal/governance/Courier controls; 3:10 second round and persistent citizens; 3:55 verified transaction evidence; 4:15 future roadmap (explicitly planned). Do not present simulated transactions as real. Competition deadline and current rules must be independently verified.

## Status
No code or Figma changes were made during grooming or prior audit. The audit did not run tests or verify deployment. This handover is a specification and selective audit, not proof of functionality.
