# Kiro prompt pack: Drop City contracts + agents (Dec 3 2026)

Source of truth: Drop City Design Doc, section 2 ("Appeal lifecycle", "Scout risk score", "Hard rules") and section 4 ("Scout accuracy checks").
Scope: agents/ and contracts/ only. Do NOT touch web/ (UI design is not final).

Already merged on main (PRs #1-#3), do NOT rebuild: AirdropVault.sol (Merkle claims, rounds, 2-of-3 Mayor proposals with 3-day expiry, scoped Courier cap/per-claim/expiry, any-one-Mayor revoke + pause, 2-of-3 unpause, EIP-3009 fundWithAuthorization, sweep), Scout shared-funder clusters (scout.js), shared-destination check (rounds.js consolidationClusters), appeals (appeals.js), Courier HTTP relayer, Mayor CLI, event feed, testnet-path script.

## HARD RULES (paste into every prompt)
- QDay Aevum testnet only, chain id 44005. Agents refuse any other chain id.
- Only tUSD8 (0x456569838f1d43009A91ebA4263147Afd7233483, 6 decimals) and tQDAY. Never mint or add a new token.
- EVM Shanghai only: no Cancun opcodes (TSTORE/TLOAD/MCOPY/BLOBHASH/BLOBBASEFEE), no OpenZeppelin transient storage, legacy (type-0) txs. Solidity 0.8.24, OZ 5.0.2.
- No WebSocket RPC; HTTP polling only. eth_getLogs ranges max 1,000 blocks.
- Appeal window is 10 days from when the flag is published. One Mayor's signed ruling decides an appeal. 2 of 3 Mayors for big actions (open round/new root, grant Courier, unpause).
- Node ESM + viem + vitest. Do not add new dependencies. Do not change existing public function signatures unless the prompt says so; keep all existing tests passing.
- Do not edit anything under web/. Do not edit CI except if a prompt says so.

---

## Prompt 1: Appeal window (design doc §2 "Appeal lifecycle", decision Dec 3)
In agents/src/appeals.js, enforce a 10-day appeal window.
- submitAppeal's options get `flaggedAt` (unix seconds when this round's Scout flag list was published) and an optional `windowSeconds` (default 10*24*3600, exported as APPEAL_WINDOW_SECONDS).
- If now() > flaggedAt + windowSeconds, throw err(410, "appeal window closed (10 days after the flag was published)"). If flaggedAt is missing, throw err(500, "flag publish time unknown") rather than silently allowing.
- Store `windowClosesAt` (ISO) on each appeal record.
- courier.js: read flaggedAt from the Scout report's `publishedAt` field (unix seconds; fall back to Date.parse(generatedAt)/1000), pass it to submitAppeal, and return `appealWindowClosesAt` in GET /scout/:address.
- scout-cli.js: write `publishedAt` (unix seconds) into the report.
- Keep: one appeal per wallet per round, one Mayor ruling, each appeal ruled once.
- Tests in agents/test/appeals.test.js: appeal on day 9 accepted; at exactly 10 days accepted; 10 days + 1 s refused with 410; missing flaggedAt refused.

## Prompt 2: Scout risk score (design doc §2 "Scout risk score")
Add agents/src/risk.js (pure functions, no network) and wire it into Scout. Keep clusterByFunder and consolidationClusters as they are; the score builds on them.
- Signals and default weights (export DEFAULT_WEIGHTS):
  sharedFunder +40 (wallet is in a clusterByFunder cluster; evidence: funder, funding tx hash if known);
  sharedDestination +40 (wallet is in a consolidationClusters cluster; evidence: sink, transfer txs);
  sameTiming +15 (first activity within 10 minutes of at least 2 other wallets in its funder/destination cluster; evidence: timestamps);
  sameBehaviour +20 (same ordered list of contracts called (first 5 outbound tx `to` addresses) as at least 2 other candidates; evidence: the call sequence);
  freshWallet +10 (first tx less than 7 days before the snapshot time; evidence: first tx date);
  longHistory -15 (first tx 90+ days before snapshot AND 10+ distinct contracts called; evidence: age, contract count).
- score = clamp(sum, 0, 100). Bands: 0-29 "clean" (on the list), 30-59 "review" (Mayors decide; LLM summary of the evidence), 60-100 "flagged" (left off the list, reason shown, can appeal).
- Each wallet result: { address, score, band, signals: [{ id, points, evidence }], reason } where reason is one plain-English line a non-developer can read.
- Extend scout.js with `walletHistory(address, {explorer, fetchImpl})` that reuses the same Blockscout txlist call (one request per wallet, offset up to 100, sort asc) and returns { firstTxAt, funder, fundedAt, callSequence, distinctContracts }. lookupAll may use it; keep firstFunder working.
- scout-cli.js: report gets `scored` (all wallets), and keeps `clean`/`sybil` (sybil = flagged band only) plus new `review` array, so courier.js and rounds.js keep working. explain() gets the review wallets too.
- Tests (vitest, no network, use fixtures): seeded farm of 8 wallets funded by one address + 5 honest wallets → all 8 score >= 60, no honest wallet >= 30 (precision 100%, recall 8/8, design doc §4). Each signal has its own test, clamp test, band boundary tests (29/30/59/60), and reason text test.

## Prompt 3: Weights learn from appeals (design doc §2 "Scout risk score", §5 FAQ)
Add `adjustWeights(weights, appeals, scored, { minShare = 0.5, minOverturned = 2, step = 0.25, floor = 0 })` to agents/src/risk.js.
- For each signal, count overturned appeals whose wallet had that signal (from the scored report). If overturned >= minOverturned and they are >= minShare of all overturned appeals, lower that signal's points by `step` (25%), rounded, not below floor. Never raise weights automatically. longHistory (negative) is never changed.
- Return { weights, changes: [{ id, from, to, overturnedWithSignal }] } so the report can show what Scout learned.
- next-round-cli.js: load weights from out/scout-weights.json if present (else DEFAULT_WEIGHTS), call adjustWeights with the appeals file, save the new weights, and include `changes` in the next-round report's before/after section.
- Tests: 3 overturned appeals all sharing sameTiming → sameTiming 15 → 11; 1 overturned → no change; upheld appeals ignored; longHistory unchanged.

## Prompt 4 (no code): fork tests on real tUSD8 (design doc §4)
Only if the machine can reach https://rpc-test.qday.info: `cd contracts && AEVUM_RPC_URL=https://rpc-test.qday.info forge test --match-path test/Fork.t.sol -vv`. Report output; do not change contract code to make it pass.
