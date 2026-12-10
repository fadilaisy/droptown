# Two-round Aevum testnet demonstration (prepared, not run)

Status: **not executed**. This runbook sends real testnet transactions and spends test gas. It needs the owner's explicit approval, then the operator's keys on the operator's machine. No tx hash in this repo comes from this runbook.

It covers round 1, the round transition (new Scout report, new root, refill, renewed Courier) and round 2. The Courier grant from round 1 is **not** reused for round 2: it expires, and round 2 needs a fresh 2-of-3 grant.

## 1. Wallets, tokens and gas

Run everything from `agents/` with `AEVUM_RPC_URL=https://rpc-test.qday.info`. Keep keys in the local environment only. Never paste them into chat, a file, a command line captured by CI, or git.

| Env | Role | Needs |
|---|---|---|
| `DEPLOYER_KEY` | deploy, fund, Mayor 0 | tQDAY for deploy/fund/proposals; tUSD8 for both round totals |
| `MAYOR_1_KEY` | Mayor 1, second approval | a little tQDAY |
| `MAYOR_2` | address only, third Mayor | nothing; not needed for 2-of-3 |
| `COURIER_KEY` | scoped Courier | tQDAY for relayed claims only |
| `CLAIMER_KEY` | round 1 and 2 claimer | **no tQDAY**: proves the claim is gasless |
| `NEW_CLAIMER_KEY` | optional new round-2 wallet | no tQDAY |
| `VAULT` | set after round 1, reused for round 2 | - |

Token amounts use 6 decimals: `100000` = 0.1 tUSD8. The required tUSD8 is `round1 total + round2 total` from the two claim files, unless the vault's unclaimed round-1 balance covers the refill. The round-2 helper prints its total. The deployer needs tQDAY for gas and the Courier needs enough for every claim it relays.

Gas below was measured on a local anvil chain on 2026-12-10 (chain 44005, Shanghai), not on Aevum. Aevum's `eth_gasPrice` read at the same time was 1 gwei. Treat the tQDAY column as an estimate: `gasUsed x current gas price`, plus a 25% buffer.

| Transaction | Local gas used | Paid by |
|---|---:|---|
| Deploy AirdropVault (once) | 2,297,654 | deployer |
| Fund vault (EIP-3009) | 88,182 | deployer |
| `proposeRound` | 146,063 | Mayor 0 |
| `approve` round | 142,832 | Mayor 1 |
| `proposeCourier` | 169,292 | Mayor 0 |
| `approve` Courier | 94,780 | Mayor 1 |
| `claimFor` (one claim) | 108,299 | Courier |
| Refill with `fund-vault.js` | about 71,070-88,182 | deployer |

Estimated totals at 1 gwei: round 1 with one claim is about 0.00305 tQDAY, the round-2 transition and renewal with one claim is about 0.00086 tQDAY. Add 25%: fund the deployer with about 0.004 tQDAY and the Courier with about 0.0003 tQDAY per claim. These are estimates, not evidence of a testnet balance.

## 2. Preflight (read-only)

```powershell
cd agents
$env:AEVUM_RPC_URL = "https://rpc-test.qday.info"
node scripts/two-round-preflight.js
```

The preflight checks chain 44005, which key variables are set (never their values), and the vault's round, balance and Mayors. Last local check on 2026-12-10: the chain answered; this PC has no testnet keys configured. Stop if the chain is not 44005, a required key is missing, or the vault's Mayors are not the expected addresses.

### Fast path: one confirmed Aevum payout (do this first)

For QDay, prove one real payout before waiting for a round transition. Use a one-hour round. After step 1 below, check `out/round1/testnet-run.json`: `claimerTusd8` is `"100000"`, `claimerGasSpent` is `"0"`, and the claim step has a real explorer link. That is one confirmed Aevum payout. You can stop there for the payout milestone, then continue to round 2 later with the same short values.

The helper's own defaults are 168 hours (seven days) and 192 hours. The demo values below are deliberate, so round 1 closes in one hour instead of seven days.

## 3. Round 1

1. Set a short demo round, then run the helper. It deploys (or reuses `VAULT`), funds with one EIP-3009 signature, opens the round with 2-of-3 approval, grants the Courier, and relays one gasless claim:

   ```powershell
   $env:ROUND_HOURS = "1"       # QDay demo: one hour; use 168 for a production-like round
   $env:COURIER_HOURS = "2"     # outlives round 1; round 2 still needs a fresh grant
   node scripts/testnet-path.js
   ```

   It writes `out/testnet-run.json` and the round-1 files:

   - `out/round1/claims.json`
   - `out/round1/scout-candidates.json`
   - `out/round1/testnet-run.json`

   Check `bytecodeMatch` is `true`, `claimerGasSpent` is `"0"`, and `courierExpiry > roundDeadline`. Keep the vault address and deploy block from the run file. Set `$env:VAULT` for later commands.

2. Generate the round-1 Scout report. The old runbook assumed this file but the helper did not produce it:

   ```powershell
   $env:ROUND = "1"
   node src/scout-cli.js out/round1/scout-candidates.json out/round1/scout-report.json
   ```

   This reads chain history for the candidates. An `ANTHROPIC_API_KEY` is optional and only adds a summary. If Scout puts a wallet in `review` or `sybil`, handle that through the normal review/appeal flow before round 2. Do not edit the report by hand.

3. Start the Courier with the round-1 files:

   ```powershell
   $env:CLAIMS_FILE = "out/round1/claims.json"
   $env:SCOUT_REPORT = "out/round1/scout-report.json"
   $env:APPEALS_FILE = "out/appeals.json"   # campaign-wide: every round and replay reads this one file
   $env:CITY_STORE = "out/city-store.json"
   $env:VAULT_FROM_BLOCK = "<deploy block>"
   $env:PORT = "8787"
   node src/courier.js
   ```

   Check `GET /health`, `GET /view-context`, `GET /city/evolution` and `GET /quote/<claimer>`. The city should show foundation, homes and the delivery with the real tx hash from `out/round1/testnet-run.json`. `/quote` returns 503 while the claim file's root does not match the on-chain round; that is the intended protection, not a failure to retry blindly.

## 4. Build round 2 (no writes)

Wait until round 1's deadline has passed. Then build the round-2 Scout report and claim list. `optins.json` is `[]` when there is no new wallet, or `[{"address":"0x...","amount":"100000"}]` for a new claimer.

```powershell
New-Item -ItemType Directory -Force out/round2 | Out-Null
if (-not (Test-Path out/round2/optins.json)) { "[]" | Set-Content out/round2/optins.json }
$env:ROUND = "1"
$env:FROM_BLOCK = "<deploy block>"
$env:AMOUNT = "100000"
$env:APPEALS_FILE = "out/appeals.json"   # same file: round-1 appeals feed round 2 and replay
node src/next-round-cli.js out/round1/scout-report.json out/round2/optins.json out/round2/scout-report.json
node src/merkle-cli.js out/round2/scout-report.json out/round2/claims.json
```

Record the printed round-2 root and total. The Courier must not be pointed at this file until round 2 is open; before that, its root check rejects it.

## 5. Open round 2 (writes, 2-of-3)

1. Refill the vault if the round-2 total needs it:

   ```powershell
   $env:AMOUNT = "<round-2 total in token units>"
   node scripts/fund-vault.js
   ```

   The helper refuses a tUSD8 EIP-712 domain mismatch and checks the deployer's balance before signing.

2. Mayor 0 proposes round 2 with the same demo deadline (`$env:ROUND_HOURS`; one hour for the fast path):

   ```powershell
   $env:MAYOR_KEY = $env:DEPLOYER_KEY
   node src/mayor.js propose-round out/round2/claims.json $env:ROUND_HOURS
   ```

3. Read the proposal id with `node src/mayor.js status`, then Mayor 1 approves it:

   ```powershell
   $env:MAYOR_KEY = $env:MAYOR_1_KEY
   node src/mayor.js approve <round-2 proposal id>
   ```

   `currentRound` must become `2`. If the previous round is still open, the contract reverts `RoundStillOpen`; wait for the real deadline.

## 6. Renew the Courier (writes, 2-of-3)

The round-1 grant expires at `courierExpiry`. Do not relay round-2 claims on it. Mayor 0 proposes a new grant for the round-2 total, with an expiry that covers round 2's deadline plus 24 hours:

```powershell
$env:COURIER_RENEW_HOURS = ([int]$env:ROUND_HOURS + 24)   # 25 for the demo, 192 for 168-hour rounds
$env:MAYOR_KEY = $env:DEPLOYER_KEY
node src/mayor.js propose-courier <courier address> <round-2 total> <per-claim amount> $env:COURIER_RENEW_HOURS
$env:MAYOR_KEY = $env:MAYOR_1_KEY
node src/mayor.js approve <courier proposal id>
```

If more than 24 hours pass after round 1's deadline, the old grant is simply expired; the same renewal still works. Until the approval lands, `claimFor` reverts `CourierExpired` and the Courier returns 503. Never work around it with an unscoped key.

## 7. Relay round 2 and capture evidence

Restart the Courier with the round-2 files:

```powershell
$env:CLAIMS_FILE = "out/round2/claims.json"
$env:SCOUT_REPORT = "out/round2/scout-report.json"
$env:APPEALS_FILE = "out/appeals.json"   # same campaign-wide file: round-1 appeals stay visible
$env:CITY_STORE = "out/city-store.json"   # same store: properties persist
node src/courier.js
```

Relay the returning claimer and the new claimer through the claim page or `POST /relay`. Verify each claimer's tQDAY balance did not change.

Capture the following from actual responses and receipts:

- `out/round2/claims.json` root and total, and the `RoundActivated` tx.
- `GET /city/evolution`: returning wallet keeps its `propertyId`; new wallet has `createdRound: 2`; round-1 claims remain in `claims` history.
- `GET /city/replay?round=1`: `readOnly: true`, round-1 deliveries and round-1 appeal outcomes only, unchanged after round 2. The cutoff uses block **and log index**, so an event logged before `RoundActivated` in the same block stays in round 1. This works only because `APPEALS_FILE` is the same campaign-wide file in both rounds; never switch to `out/round2/appeals.json`.
- `GET /city`: `claimListCurrent: true` after the new file and root agree; `false` during the transition, when the UI says the list is being checked instead of "Can claim".
- Every tx hash from the CLI/run files and the explorer links. Do not type hashes by hand.
- Courier `/relay` responses: amount, block, gasUsed (paid by the Courier), and the claimer's unchanged tQDAY balance.

## 8. Exact transaction list

| # | Phase | Signer / payer | Contract call |
|---:|---|---|---|
| 1 | round 1 | deployer | deploy `AirdropVault(token, treasury, [mayor0,mayor1,mayor2])` |
| 2 | round 1 | deployer | `fundWithAuthorization(from, total, 0, validBefore, nonce, v, r, s)` |
| 3 | round 1 | Mayor 0 | `proposeRound(root1, total1, deadline1)` |
| 4 | round 1 | Mayor 1 | `approve(roundProposal1)` |
| 5 | round 1 | Mayor 0 | `proposeCourier(courier, cap1, perClaim, courierExpiry1)` |
| 6 | round 1 | Mayor 1 | `approve(courierProposal1)` |
| 7 | round 1 | Courier | `claimFor(claimer, amount, proof, sigDeadline, signature)` |
| 8 | round 2 prep | deployer | `fundWithAuthorization(from, total2, 0, validBefore, nonce, v, r, s)` if needed |
| 9 | round 2 | Mayor 0 | `proposeRound(root2, total2, deadline2)` |
| 10 | round 2 | Mayor 1 | `approve(roundProposal2)` |
| 11 | round 2 | Mayor 0 | `proposeCourier(courier, cap2, perClaim, courierExpiry2)` |
| 12 | round 2 | Mayor 1 | `approve(courierProposal2)` |
| 13+ | round 2 | Courier | `claimFor(...)` for each claimer |

## 9. Stop conditions

Stop and report instead of continuing when the chain is not 44005, bytecode does not match, a key is missing, tUSD8 or tQDAY is insufficient, a root does not match after the correct files are in place, a wallet is in Scout's review band without a Mayor decision, or any step asks for a key in chat. Do not merge the PR or run this on mainnet.
