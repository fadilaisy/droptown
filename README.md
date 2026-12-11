# Drop City

**An airdrop you can watch.** Drop City is a tUSD8 airdrop vault on the QDay Aevum testnet (chain 44005), run by three AI-assisted roles and shown as a live isometric city.

- **Scout** looks at every claimant wallet and flags sybil farms (many wallets funded by the same address at the same time). It writes a short plain-English report for the Mayors.
- **Mayor** is three keys. A claim list only goes live after **2 of 3** approve it on-chain.
- **Courier** delivers claims for users, so **users pay no gas**. Its power is capped on-chain and any single Mayor can revoke it instantly.
- **The city**: every house is a wallet. Red houses are flagged sybils. A courier walking to a house is a payout transaction. A lit window means *Claimed*.

> Testnet only. Drop City uses only tUSD8 and tQDAY on Aevum testnet 44005. No new token is minted or promised.

## Start an airdrop from MetaMask

Open `/organize`, connect a Mayor wallet, paste `address, amount` lines and press **Start airdrop** (one free signature to fund, two transactions to propose). A second Mayor presses **Approve**. The Courier takes the list only if it matches the on-chain root, and claimers claim gasless on `/claim`. See [docs/DEPLOY_VERCEL.md](docs/DEPLOY_VERCEL.md#4-start-a-round-from-the-browser-no-terminal).

## How a claim works

```
candidates.json ──► Scout ──► clean list ──► Merkle root ──► Mayor A proposes ──► Mayor B approves ──► round is live
                     │                                                                                  │
                     └─ sybil report (red houses)                                                       ▼
user wallet ──signs EIP-712 "Claim" (free)──► Courier ──claimFor()──► AirdropVault ──tUSD8──► user (0 gas)
```

1. Funder signs one **EIP-3009** `receiveWithAuthorization` and the vault pulls the tUSD8 (no approve tx).
2. Scout builds the clean list. The Merkle tree uses OpenZeppelin's standard double-hashed leaves.
3. Mayor A calls `proposeRound(root, total, deadline)`. Mayor B calls `approve(id)`. The vault checks it holds enough tUSD8 before opening the round.
4. The user signs a typed-data `Claim(round, account, amount, courier, deadline)` in their wallet. It's free and sends no transaction.
5. The Courier checks everything off-chain, simulates, then sends `claimFor`. The user receives tUSD8 with zero tQDAY in their wallet.

## One real path on testnet

`agents/scripts/testnet-path.js` runs the whole loop on Aevum in one command and prints the tx table for this README:

1. Deploy `AirdropVault` and check the bytecode matches.
2. Fund it with **one EIP-3009 `receiveWithAuthorization` signature**. The script checks tUSD8's EIP-712 domain before signing.
3. Build a **real Merkle root**. Mayor A proposes it and Mayor B approves it, so it's 2-of-3 on-chain.
4. Grant the scoped Courier the same way.
5. A claimer wallet holding **0 tQDAY** signs the EIP-712 `Claim`, and the Courier relays it, so the claimer gets tUSD8 without paying gas.

```bash
cd agents
AEVUM_RPC_URL=https://rpc-test.qday.info DEPLOYER_KEY=.. MAYOR_1_KEY=.. MAYOR_2=0x.. COURIER_KEY=.. CLAIMER_KEY=.. \
  node scripts/testnet-path.js        # writes out/testnet-run.json + prints the tx table
```

You need 3 funded wallets: the deployer (tQDAY plus at least 0.1 tUSD8), Mayor B and the Courier (a little tQDAY each). The claimer and Mayor C need nothing. Keys stay on your machine. `test/e2e.testnet-path.anvil.test.js` rehearses the exact script on a local chain.

## Scout is accountable: appeals and a false-positive counter

- A flagged wallet sees **Scout's reason** on the claim page and can **appeal with a free signature** (EIP-712 `Appeal`, which proves they own the wallet).
- A Mayor rules with a signed `Ruling`: `node src/mayor.js appeals` lists them and `node src/mayor.js rule <wallet> overturned|upheld "note"` decides. Only the 3 vault Mayors can rule, and only once per appeal.
- Overturned flags are **Scout false positives**. They're counted publicly on the claim page ("2 flagged · 1 appealed · 1 overturned (50.0% false positives)") and served at `GET /scout/stats`. `GET /appeals` serves the same aggregate counts, not individual cases.
- Overturned wallets are **reinstated** in the next round's list (`next-round-cli.js` reads `out/appeals.json`).

## Living city and private case review

The Courier keeps a durable city store (`agents/src/city-store.js`, file `CITY_STORE`). It holds one home per wallet that never moves, every confirmed claim, and a frozen eligibility list per round. The list is recorded only when `claims.json`'s root equals the round's on-chain root. `agents/src/evolution.js` turns those records into the city's stages (open land, foundation, homes, deliveries, reviews, next round) for live, replay and simulation views.

| Endpoint | Who | Shows |
|---|---|---|
| `GET /city`, `GET /city/evolution` | anyone | neutral statuses (claimed, eligible, under review, not eligible this round), stages, confirmed deliveries |
| `GET /city/replay?round=N` | anyone | read-only city at the end of round N |
| `GET /scout/:address`, `/appeals`, `/review` | anyone | neutral status and aggregate counts; a flagged wallet looks like any other wallet that is not on the list |
| `GET /view-context` | anyone | chain, vault, campaign and open round to sign a private view for |
| `POST /case` | the wallet (free CaseView signature) | its own Scout finding, appeal right and appeal; one signature, one view |
| `POST /mayor/cases` | a vault Mayor (MayorView signature) | review list and appeal details |

The public city never lists a flagged wallet as a separate status. `GET /city` also carries `claimListCurrent`: while the claim file's root does not match the open round, the UI says the list is being checked instead of "Can claim".

The appeals file is campaign-wide (`out/appeals.json` by default), so replay keeps each round's outcomes. Scout's finding is a risk signal, not proof. A won appeal applies from the next round, never retroactively. Status: `docs/STATUS.md`. Two-round testnet runbook (not run yet): `docs/TESTNET_TWO_ROUNDS.md`.
## Town loop: rounds and citizens

Drop City runs in rounds. Each round has its own Merkle root, its own 2-of-3 Mayor approval and its own refill. A new round can only open after the last one's deadline.

1. **Citizens.** Wallets that claimed honestly in round N are eligible again in round N+1, along with new opt-ins.
2. **Scout learns from claim data.** Before round N+1, Scout checks what round-N claimers did with their tUSD8. If several of them forwarded it to the same address within a day, it flags them as a farm, even if they slipped past the funder check in round N.
3. **Before/after in the report.** `beforeAfter` shows the clean and flagged counts before and after, every newly flagged wallet with its reason, and who didn't claim.

```bash
VAULT=0x.. ROUND=1 FROM_BLOCK=<deploy block> node src/next-round-cli.js out/round1/scout-report.json optins.json out/round2/scout-report.json
node src/merkle-cli.js out/round2/scout-report.json out/round2/claims.json
MAYOR_KEY=.. VAULT=.. node src/mayor.js propose-round out/round2/claims.json 72   # after a refill
```

`agents/test/e2e.rounds.anvil.test.js` runs both rounds end to end. In round 1, a 3-wallet farm gets past the funder check and claims, then forwards its tUSD8 to one address. Scout catches it from that claim data. In round 2, the honest citizens and a newcomer are approved, a citizen claims again, and the farm is refused.

## Repo layout

| Path | What |
|---|---|
| `contracts/src/AirdropVault.sol` | The vault: Merkle claims, 2-of-3 Mayor, scoped Courier, pause, sweep |
| `contracts/test/` | Unit, fuzz, invariant and tUSD8 fork tests (Foundry) |
| `contracts/script/Deploy.s.sol` | Aevum deploy script (legacy tx) |
| `contracts/script/check_shanghai.py` | Fails if the bytecode has Cancun opcodes Aevum doesn't support |
| `agents/src/scout*.js` | Scout: funder lookup (Blockscout API), clustering, LLM report |
| `agents/src/merkle*.js` | Builds `claims.json` (root, total, proof per wallet) |
| `agents/src/courier*.js` | Courier HTTP relayer (`/quote`, `/relay`, `/health`) |
| `agents/src/mayor.js` | Mayor CLI: propose, approve, revoke, pause |
| `agents/src/events*.js` | City event feed: HTTP polling, `eth_getLogs` in ≤1,000-block chunks |
| `agents/src/verify-bytecode.js` | Proves the deployed vault is this repo's code (see below) |
| `docs/DEPLOY.md` | Laptop runbook: Foundry, env vars, deploy, fork tests, verifier |
| `agents/test/e2e.anvil.test.js` | Full loop on a local Aevum-shaped chain (Shanghai, chain id 44005) |
| `agents/scripts/local-demo.js` | Sets up a full round on local anvil for UI work and demo rehearsal |
| `agents/src/city.js` | City snapshot for `GET /city` on the Courier: vault events + claim list + Scout report |
| `web/` | Next.js app, Night theme from the Figma Foundation. `/city` = live city screen (Figma page "6 · City screen"), `/claim` = gasless claim page (Figma screen 02) |
| `web/public/city-art.svg` | Neon Metropolis city art, exported from the Figma file (node 29:72157) |
| `web/e2e/claim.e2e.mjs` | Browser test of the claim page: eligible, not eligible, wrong network, reject, already claimed |
| `web/e2e/city.e2e.mjs` | Browser test of the city: live claims light windows, feed, Scout's reason on a flagged tower, your house |

## Run it

```bash
# contracts
cd contracts && forge test                      # unit + fuzz + invariant
AEVUM_RPC_URL=https://rpc-test.qday.info forge test --match-contract Fork -vv   # real tUSD8

# web (city + claim page) against a local chain
anvil --chain-id 44005 --hardfork shanghai &
cd agents && node scripts/local-demo.js 0xYourWallet && set -a && . out/local.env && set +a && node src/courier.js &
cd web && NEXT_PUBLIC_COURIER_URL=http://localhost:8787 NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8545 npm run dev
# open http://localhost:3000/city   (or /city?sample=1 for a labelled sample town without a chain)
# on testnet, start the Courier with VAULT_FROM_BLOCK=<deploy block> so /city does not scan the whole chain

# agents
cd agents && npm ci && npm test                 # unit + anvil end-to-end (needs anvil)
node src/scout-cli.js candidates.json out/scout-report.json
node src/merkle-cli.js out/scout-report.json out/claims.json
MAYOR_KEY=.. VAULT=.. node src/mayor.js propose-round out/claims.json 72
MAYOR_KEY=.. VAULT=.. node src/mayor.js approve 0        # second Mayor
COURIER_KEY=.. VAULT=.. node src/courier.js
```

Deploy to Aevum testnet: follow the step-by-step runbook in [docs/DEPLOY.md](docs/DEPLOY.md).

## Deployed (Aevum testnet 44005)

Fill these in from the output of `agents/scripts/testnet-path.js` (it prints the same rows) or from the explorer. Steps are in the order they run. See [docs/DEPLOY.md](docs/DEPLOY.md) for how to run them.

**Deploy flow** (organizer side)

| # | Step | Who signs | Contract call | Tx / address |
|---|---|---|---|---|
| 1 | Deploy `AirdropVault` | Deployer | constructor(tUSD8, treasury, 3 Mayors) | `0x…` address · [tx](https://explorer-test.qday.info/tx/TX_HASH) |
| 2 | Bytecode match | nobody (read only) | `verify-bytecode.js` | `MATCH` / `MISMATCH` |
| 3 | Fund vault with one EIP-3009 signature | Funder signs, Deployer sends | `fundWithAuthorization` | [tx](https://explorer-test.qday.info/tx/TX_HASH) |
| 4 | Mayor A proposes round (Merkle root) | Mayor A | `proposeRound(root, total, deadline)` | [tx](https://explorer-test.qday.info/tx/TX_HASH) |
| 5 | Mayor B approves round, round goes live | Mayor B | `approve(id)` | [tx](https://explorer-test.qday.info/tx/TX_HASH) |
| 6 | Mayor A proposes Courier (cap, per-claim cap, expiry) | Mayor A | `proposeCourier(...)` | [tx](https://explorer-test.qday.info/tx/TX_HASH) |
| 7 | Mayor B approves Courier | Mayor B | `approve(id)` | [tx](https://explorer-test.qday.info/tx/TX_HASH) |

**Claim flow** (claimer side)

| # | Step | Who signs | Contract call | Tx |
|---|---|---|---|---|
| 1 | Claimer signs EIP-712 `Claim` | Claimer (0 tQDAY) | none, off-chain | no tx (free) |
| 2 | Courier relays the claim, claimer gets tUSD8 | Courier | `claimFor(account, amount, proof, deadline, sig)` | [tx](https://explorer-test.qday.info/tx/TX_HASH) |
| 3 | Claimer's tQDAY spent on gas | — | — | `0` wei |
| 4 | Mayor revokes Courier (demo of the kill switch) | any one Mayor | `revokeCourier(courier)` | [tx](https://explorer-test.qday.info/tx/TX_HASH) |
| 5 | Sweep leftovers to treasury after deadline (optional) | anyone | `sweep()` | [tx](https://explorer-test.qday.info/tx/TX_HASH) |

## Bytecode-match verifier

Explorer source verification on Aevum doesn't work reliably, so `agents/src/verify-bytecode.js` proves the deployed vault runs this repo's code another way:

1. It refuses to run unless the RPC reports chain id 44005.
2. It reads the vault's runtime bytecode with `eth_getCode`.
3. It loads the Foundry build artifact (`contracts/out/AirdropVault.sol/AirdropVault.json`).
4. On both copies it zeroes the **immutable** slots (token, treasury and Mayor addresses differ per deploy) and strips the trailing **CBOR metadata** (compiler hash), then compares byte for byte.
5. It prints `MATCH: <vault> runs this repo's AirdropVault` and exits 0, or prints `MISMATCH` and exits 1.

```bash
cd contracts && forge build                    # same compiler settings as the deploy
cd ../agents && VAULT=0x.. AEVUM_RPC_URL=https://rpc-test.qday.info node src/verify-bytecode.js
```

Anyone can re-run it: it needs no key. `testnet-path.js` runs the same check right after its deploy. A separate CI check, `contracts/script/check_shanghai.py`, fails the build if the bytecode contains Cancun opcodes (`TLOAD`, `TSTORE`, `MCOPY`, `BLOBHASH`, `BLOBBASEFEE`).

## Safety and threat model

**Sybil farms** (Scout, off-chain, before the list is built)

| Threat | What stops it |
|---|---|
| Farm of wallets funded from one address | **Shared-funder cluster**: Scout looks up each wallet's first funder on the explorer API and groups 3 or more wallets funded by the same address within 24 hours (+40). |
| Farm that pools its tUSD8 after claiming | **Shared-sink cluster**: before the next round Scout checks where round-N claimers sent their tUSD8. 3 or more wallets forwarding to the same address within 24 hours are grouped (+40) and dropped next round. |
| Farm that hides its funder | Weaker signals add up: wallets active within 10 minutes of each other (+15), same first transactions in the same order (+20), wallet younger than 7 days (+10). A long, varied history (90+ days, 10+ contracts) counts in the wallet's favour (−15). |
| One score deciding everything | **Risk bands** on a 0–100 score: **0–29 clean** (on the list), **30–59 review** (off the list until one Mayor signs an approve decision), **60+ flagged** (off the list, red house). Every flag carries a plain-English reason. |
| Scout wrongly flags an honest claimer | **Appeals**: the wallet signs a free EIP-712 `Appeal` within 10 days. A Mayor signs a `Ruling` (overturned or upheld). Overturned wallets come back next round, the false-positive rate is public on the claim page and at `GET /scout/stats`, and signals behind repeated overturns lose weight. |

**Keys and funds** (on-chain, enforced by `AirdropVault`)

| Threat | What stops it |
|---|---|
| One Mayor key stolen | **Mayor 2-of-3**: a Merkle root, a Courier grant and an unpause each need 2 of 3 Mayors on-chain. One key can only pause or revoke the Courier, which delays claims but can't move funds. |
| A bad Merkle root | Mayors see Scout's report before approving. The vault checks it holds enough tUSD8 for the root's total before the round opens. Proposals expire after 3 days. |
| Courier key stolen | **Courier caps**: it can only submit claims a user signed naming this Courier, the round and a deadline, for amounts on the approved list. A total cap, a per-claim cap and an expiry are enforced on-chain. |
| Courier misbehaves | **Revoke**: any one Mayor calls `revokeCourier`, which takes effect in the same block. Users can still call `claim` themselves. |
| Replay of a signed claim | One claim per wallet per round. The signature names the round, the Courier and a deadline. |
| Round drains more than approved | `claimed ≤ total` is enforced and checked by an invariant test. |
| Unclaimed funds stuck | After the deadline, anyone can `sweep()` to the fixed treasury. |
| Wrong chain | Agents and the deploy script refuse any chain id other than 44005. |

Tests: 41 Foundry tests (incl. fuzz and 4 invariants) plus 2 fork tests on real tUSD8 that run when `AEVUM_RPC_URL` is set, and 84 agent tests, including the full single-round loop and the 2-round town loop on a local chain.

**Disclosure:** the 8-wallet sybil farm in the demo is seeded by us to show Scout working. The builder payout is real.

## Aevum notes

- Shanghai EVM only: compiled with `evm_version = "shanghai"`, OpenZeppelin 5.0.2, and a CI check for Cancun opcodes.
- No WebSocket RPC: the city polls over HTTP. `eth_getLogs` is capped at 1,000 blocks, so logs are fetched in chunks.
- Legacy (type-0) transactions.
- Fallback RPC list via `AEVUM_RPC_URLS`.

## Credits

- QDay Aevum starter kit (MIT): the chunked `getLogs` pattern follows its approach.
- OpenZeppelin Contracts and merkle-tree (MIT), Foundry, viem.
- Kenney CC0 tiles for the city.

MIT licensed.
