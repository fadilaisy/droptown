# Drop City — implementation and orchestration plan

Read AGENTS.md and DROP_CITY_HANDOVER.md. IDs O1–O10 and V1–V8 refer to the decision tables. Priorities are proposed, not a commitment to deliver every feature before submission.

## Phase 0 — baseline (lead + QA + Web3)
Record HEAD, working tree, runtime versions, package scripts, CI, existing instructions, deployment configuration (redact secrets). Inspect contracts, agent APIs, city renderer, claim/appeal routes and tests. Run documented local tests using actual package scripts and available Foundry tooling; report skipped prerequisites. Verify testnet evidence read-only where possible; request approval for writes. Check deadline and demo rules. Establish baseline screenshots if browser available. Produce decision-to-file matrix and revise estimates. Gate: no unexplained baseline failures; if failures exist, document and isolate before proceeding.

## P0 — critical path
| Task | Owner | Dependencies | Decisions | Acceptance |
|---|---|---|---|---|
| T1 Financial validation | Web3 | Phase 0 | O2,O9,V3 | Verify funding, root approval, gasless claim, confirmed receipt, relay caps/revocation, signed appeal; no fabricated evidence |
| T2 Event and storage contracts | Backend | Phase 0 | O3,V4,V8 | Stable event IDs, round/campaign keys, ordering, deduplication, durable snapshots, provenance; restart recovery |
| T3 Persistent property registry | Backend/city | T2 | O1,V8 | Same normalized wallet and campaign retains property across refresh, restart and rounds; new eligible wallet gets unique plot |
| T4 Evolution reducer and renderer | City | T2,T3 | O2,O7,V8 | Empty/foundation/settlement/delivery/review/next-round states reflect recorded events; no status-based reshuffling; history retained |
| T5 Primary claimer journey | UI | T3 interface,T1 | O1,O8,O9,V1,V2 | City visible without wallet; eligibility CTA; explicit claim review; pending/confirmed/rejected states; mobile nonblocking delivery |
| T6 Case review | Web3/UI | T1,T2 | V3 | Neutral labels, authorized evidence access, signed appeal, correct next-round reinstatement; no retroactive payment implication |
| T7 Two-round integration | QA | T1–T6 | V8,O2,V3 | Returning/new/reinstated/flagged cases, post-claim risk detection, historical records preserved; actual and simulated evidence distinguished |

P0 rough prior estimate 19 hours, unvalidated and potentially optimistic. Re-estimate after baseline. If deadline is tight, preserve working financial flow and prioritize stable properties, two-round narrative and clear claim UX; do not claim deferred functionality works.

## P1 — experience enhancements (after P0 interfaces stable)
| Task | Owner | Dependencies | Decisions | Acceptance |
|---|---|---|---|---|
| T8 Adaptive onboarding | UI | T5 | O10,V7 | Dismissible goals, switchable, remembered, no forced wallet, optional scripted NPC hints |
| T9 Cinematic round replay | Backend/city | T2,T4 | O3,V4 | Select round, replay recorded events and evidence, personal history, read-only; missing history explicitly labeled |
| T10 Essential Organizer Studio | Organizer/Web3 | T1,T2 | O5,V1,V6 | Contextual shortcuts, balance/round/review/relay status; authorized actions only; no role escalation |
| T11 Explore Mode | Simulation | T4,T5 | O4,V5 | Preset claim/appeal scenarios, persistent simulation label, no live writes or signatures |
| T12 Basic overlays and zoom | City/UI | T4 | O6,O7 | Legible building labels and essential overlays; accessible navigation, no clutter |
| T13 Regression and usability | QA | T8–T12 | All | Browser/mobile tests, reduced motion, keyboard navigation, first-time task completion without narration |

## P2 — future, explicitly deferred
Advanced Test Lab, historical forks and continuous scrubbing (O3,O4,V5); full semantic zoom and agent network (O6,O7); developer-authored showcase (O10); agent-directed management (V6); multidimensional districts and organizer cosmetic customization (V8). No financial/security status overrides. Optional future demo mention only.

## Proposed file ownership (verify actual paths)
Backend: `agents/src/events.js`, `city.js`, new `city-store.js`; reuse `rounds.js`. City: `web/lib/evolution.js`, `web/components/CityCanvas.js`, assets. UI: `web/app/city/page.js`, `CityHUD.js`, `Onboarding.js`, CSS. Web3: `web/app/claim/page.js`, `web/components/Appeal.js`, existing agent APIs; coordinate shared files with lead. Organizer: new `web/app/organizer/page.js`; backend API changes assigned to backend/Web3, not concurrent edits. Replay: `RoundReplay.js`; simulation: `web/lib/simulation.js`. QA: existing agent/contract/browser test directories. Names are proposals, not existing files unless verified.

## Interface contract to agree before parallel implementation
Event: campaignId, roundId, eventId, type, timestamp, source, evidenceRef, wallet (when necessary), payload, schemaVersion. Chain events use chain/tx/log identity and confirmation policy; off-chain events use durable IDs and provenance. Handle reorgs/reconciliation and missing historical data. Property: campaignId, normalized wallet, stable propertyId, plot coordinates, createdRound; eligibility and claim history separate. Deterministic reducer accepts ordered events and prior state; duplicate event application must not duplicate properties or deliveries. Replay consumes immutable historical data; simulation consumes synthetic data via a separate adapter. Do not persist secrets or unnecessary private case details.

## Windows worker dispatch template
Use PowerShell discovery in AGENTS.md. Codex first verifies Kiro CLI help and local availability; if supported, launch bounded sessions in distinct worktrees using documented syntax. Otherwise paste the following brief into interactive Kiro. No invented CLI flags, automatic permission escalation or unattended financial operations.

```text
Implement task [Tn] in your assigned worktree only. Read AGENTS.md, DROP_CITY_HANDOVER.md and IMPLEMENTATION_PLAN.md. Verify baseline and agreed interfaces. Owned files: [paths]. Dependencies: [tasks/commit]. Acceptance: [criteria]. Do not modify other workers' files, contracts without demonstrated need, secrets, deployment settings or main. Run relevant existing and new tests. Return changed files, diff summary, commands/results, blockers and commit ID if authorized. Do not push or merge. Stop and ask lead if shared interface or scope changes are needed.
```

Suggested waves: lead/QA baseline; backend T2 and Web3 T1 parallel if file ownership disjoint; T3 then T4; UI T5 and case T6 once interfaces stable (coordinate overlapping UI files); QA T7; P1 workers only after P0 gates. Lead reviews each diff, checks tests, integrates sequentially, reruns full suite. If Kiro unavailable, Codex performs same tasks itself. Use no real wallet secrets in prompts. No automatic main merge.

## Final acceptance and reporting
Test stable property mapping across restart/rounds, duplicate events, confirmed vs pending claims, historical claim preservation, appeal timing, unauthorized operations, replay immutability, simulation isolation, mobile layout, onboarding and failure states. Include actual commands, exit status, skipped tests, screenshots if available, verified transaction references if authorized, remaining risks, and mapping of all 18 IDs to implemented/partial/deferred status. A source audit is not a security audit. Ask user before deployment, external writes, push or merge. Deliver reviewable branch/diff and a truthful demo readiness report.
