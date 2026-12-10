# Deploy runbook (laptop)

How to put Drop City on QDay Aevum testnet (chain 44005) from your own laptop, run the fork tests on real tUSD8, and prove the deployed vault is this repo's code. Takes about 30 minutes the first time.

**Keys stay on your laptop.** Never paste a private key into a chat, an issue, a commit or a screenshot. Use fresh testnet-only wallets.

Rules this follows: Aevum testnet 44005 only, tUSD8 (`0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals) and tQDAY only, no new token, Shanghai EVM, HTTP RPC only.

## 0. What you need

| Thing | Why |
|---|---|
| WSL Ubuntu (Windows) or any Linux/macOS terminal | Foundry's installer doesn't run in PowerShell or cmd. Git Bash also works for Foundry, but WSL is easier for the Node tests. |
| git, Node 22, Python 3 | Repo, agents, Shanghai opcode check |
| 5 testnet wallets (below) | Deployer, Mayor B, Mayor C, Courier, Claimer |
| tQDAY + tUSD8 from the QDay Discord faucet | Gas and the airdrop money |

The five wallets:

| Wallet | Env var | Needs | Role |
|---|---|---|---|
| Deployer (also Mayor A) | `DEPLOYER_KEY` | tQDAY for gas + at least 0.1 tUSD8 | Deploys, funds the vault, proposes |
| Mayor B | `MAYOR_1_KEY` | a little tQDAY | Second approval (2-of-3) |
| Mayor C | `MAYOR_2` (address only) | nothing | Third Mayor, not used for 2-of-3 |
| Courier | `COURIER_KEY` | a little tQDAY | Pays the gas for claims |
| Claimer | `CLAIMER_KEY` | **nothing, keep it at 0 tQDAY** | Proves the claim is gasless |

Put the repo in your WSL home folder (for example `~/jakarta`), not in OneDrive: OneDrive sync and Foundry's cache don't mix well.

```bash
cd ~ && git clone https://github.com/fadilaisy/jakarta && cd jakarta
```

## 1. Install Foundry

```bash
curl -L https://foundry.paradigm.xyz | bash
source ~/.bashrc        # or open a new terminal
foundryup
forge --version         # should print a version, e.g. forge 1.x
```

Node 22 for the agents (skip if `node -v` already says v22):

```bash
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
source ~/.bashrc && nvm install 22
```

## 2. Build and test locally (no network, no keys)

```bash
cd contracts
forge test                         # expect: 41 passed, 2 skipped (the fork tests)
python3 script/check_shanghai.py   # expect: Cancun opcodes: none
cd ../agents
npm ci && npm test                 # expect: 84 passed (uses anvil from Foundry)
cd ..
```

If any of these fail, stop and send the output (not your keys) to Claude.

## 3. Set the environment

Check the RPC answers and is the right chain:

```bash
export AEVUM_RPC_URL=https://rpc-test.qday.info
export AEVUM_EXPLORER=https://explorer-test.qday.info
cast chain-id --rpc-url $AEVUM_RPC_URL     # must print 44005
```

Load the keys without them landing in your shell history. `read -s` hides what you type; paste each key and press Enter:

```bash
read -s -p "Deployer key: " DEPLOYER_KEY && echo && export DEPLOYER_KEY
read -s -p "Mayor B key: "  MAYOR_1_KEY  && echo && export MAYOR_1_KEY
read -s -p "Courier key: "  COURIER_KEY  && echo && export COURIER_KEY
read -s -p "Claimer key: "  CLAIMER_KEY  && echo && export CLAIMER_KEY
export MAYOR_2=0x...        # Mayor C address
export TREASURY=0x...       # where sweep() sends leftovers; defaults to the deployer if unset
```

Check balances (addresses come from the keys, nothing is sent):

```bash
for k in DEPLOYER_KEY MAYOR_1_KEY COURIER_KEY CLAIMER_KEY; do
  a=$(cast wallet address --private-key ${!k})
  echo "$k $a tQDAY=$(cast balance $a --rpc-url $AEVUM_RPC_URL --ether)"
done
cast call 0x456569838f1d43009A91ebA4263147Afd7233483 "balanceOf(address)(uint256)" \
  $(cast wallet address --private-key $DEPLOYER_KEY) --rpc-url $AEVUM_RPC_URL   # tUSD8 units, need >= 100000
```

These variables only live in this terminal. Close it when you're done and the keys are gone.

## 4. Fork tests on real tUSD8

They run the vault against the real tUSD8 contract on a local fork of Aevum. No transaction is sent and no key is used.

```bash
cd contracts
AEVUM_RPC_URL=$AEVUM_RPC_URL forge test --match-contract Fork -vv
```

Expect `2 passed, 0 skipped`. If they say skipped, `AEVUM_RPC_URL` is empty.

## 5. Deploy and run the full path (recommended)

One script deploys `AirdropVault`, checks the bytecode, funds it with one EIP-3009 signature, opens a round 2-of-3, grants the Courier 2-of-3, and has the 0-tQDAY claimer claim through the Courier. It prints the transaction table for the README.

```bash
cd contracts && forge build && cd ../agents
node scripts/testnet-path.js
```

The deployer is Mayor A, Mayor B is the second approver and `MAYOR_2` is Mayor C. Defaults: 0.1 tUSD8 to the claimer (`AMOUNT=100000`), round open for 168 hours (`ROUND_HOURS`). Add more recipients with `EXTRA_RECIPIENTS=0x..,0x..`.

Output:
- a `✓` line with an explorer link per step, then a Markdown table,
- `bytecode match: true`,
- `agents/out/testnet-run.json` (vault address, deploy block, every tx hash) and `agents/out/testnet-claims.json` (root and proofs). `out/` is git-ignored.

**Write down the vault address and deploy block.** The city feed and the next round need them.

### Alternative: deploy only, with forge

If you only want the vault (for example to run the rest by hand):

```bash
cd contracts
export MAYOR_0=$(cast wallet address --private-key $DEPLOYER_KEY)
export MAYOR_1=$(cast wallet address --private-key $MAYOR_1_KEY)
forge script script/Deploy.s.sol --rpc-url $AEVUM_RPC_URL --broadcast --legacy --private-key $DEPLOYER_KEY
```

`--legacy` is required: Aevum wants type-0 transactions. The script refuses any chain other than 44005. To then run the rest of the path on that vault: `VAULT=0x.. node scripts/testnet-path.js` from `agents/` (the deployer key must be Mayor A, or set `MAYOR_0_KEY`).

## 6. Bytecode-match verifier

Explorer verification on Aevum isn't reliable, so this proves the deployed vault runs this repo's code. It reads the on-chain bytecode, zeroes the immutable slots and strips the compiler metadata on both sides, and compares with the Foundry artifact. It needs no key.

```bash
cd contracts && forge build && cd ../agents
VAULT=0x... node src/verify-bytecode.js
```

Expect `MATCH: 0x... runs this repo's AirdropVault` (exit code 0). `MISMATCH` means the deployed code differs from your checkout: make sure you are on the commit you deployed from and rebuilt with `forge build`.

## 7. Revoke demo (optional, for the README table)

Shows the kill switch: any one Mayor revokes the Courier instantly.

```bash
cd agents
MAYOR_KEY=$MAYOR_1_KEY VAULT=0x... node src/mayor.js revoke $(cast wallet address --private-key $COURIER_KEY)
MAYOR_KEY=$MAYOR_1_KEY VAULT=0x... node src/mayor.js status
```

Do this after the demo claims, or grant a new Courier with `propose-courier` + `approve` afterwards.

## 8. Fill in the README

Copy the hashes from `agents/out/testnet-run.json` (or the printed table) into the **Deployed** tables in `README.md`, replacing each `TX_HASH` and `0x…`. Commit only `README.md`. Don't commit `out/`, `.env` files or anything with a key in it.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `cast chain-id` hangs or fails | RPC down or blocked on your network: try a phone hotspot, or set `AEVUM_RPC_URLS=url1,url2` with a fallback RPC. |
| `Refusing chain ...` | The RPC isn't Aevum testnet 44005. Check `AEVUM_RPC_URL`. |
| `deployer has ... tUSD8 units, needs ...` | Get tUSD8 from the faucet. 0.1 tUSD8 = `100000` units (6 decimals). |
| `tUSD8 EIP-712 domain mismatch: refusing to sign` | The token's domain version isn't `2`. Set `TOKEN_EIP712_VERSION` to the right one; the script will still refuse if it doesn't match on-chain. |
| Transaction rejected / unsupported type | Add `--legacy` (forge) — the Node scripts already send legacy txs. |
| `eth_getLogs` range error in the event feed | The feed already chunks at 1,000 blocks; pass `FROM_BLOCK=<deploy block>` instead of 0. |
| Fork tests skipped | `AEVUM_RPC_URL` not set in that terminal. |
