# Two-round Aevum testnet demonstration (prepared, not run)

Status: **not executed**. It sends real testnet transactions and spends test gas, so it waits for the owner's approval.
No tx hash in this repo comes from this runbook yet.

## Preflight (read-only, safe to run any time)

```
cd agents
AEVUM_RPC_URL=https://rpc-test.qday.info [VAULT=0x..] node scripts/two-round-preflight.js
```

Checks chain 44005, which keys are set (never their values), and the vault's round, balance and Mayors.
Last run 2026-12-10: chain 44005 reached; no keys set on this PC; no vault configured.

## Keys (on the operator's machine only; never in chat, logs or git)

| Env | Needs | Role |
|---|---|---|
| DEPLOYER_KEY | tQDAY + tUSD8 | deploys/funds, Mayor 0 |
| MAYOR_1_KEY | a little tQDAY | second approval (2 of 3) |
| COURIER_KEY | a little tQDAY | pays claim gas |
| CLAIMER_KEY | nothing | proves the claim is gasless |

## Round 1

1. `node scripts/testnet-path.js` (deploy or reuse VAULT, EIP-3009 fund, real Merkle root, 2-of-3 approval, scoped Courier, gasless claim). Writes `out/testnet-run.json`.
2. Start the Courier with `CITY_STORE=out/city-store.json VAULT_FROM_BLOCK=<deploy block>` and check `GET /city/evolution`: stages foundation → settlement → delivery, the claimer's home lit, the delivery carrying the real tx hash.

## Round 2

1. `node src/next-round-cli.js out/round1/scout-report.json optins.json out/round2/scout-report.json` (returning citizens, new opt-ins, post-claim Scout check; no tx).
2. `node src/merkle-cli.js out/round2/scout-report.json out/round2/claims.json` (no tx).
3. After round 1's deadline and a refill: `node src/mayor.js propose-round out/round2/claims.json <hours>`, then a second Mayor `approve <id>` (tx).
4. Point the Courier at `CLAIMS_FILE=out/round2/claims.json`. The store records round 2 only once that file's root equals the on-chain root (finding 3).
5. Relay round 2 claims (returning wallet + one new wallet).

## Evidence to capture

- `GET /city/evolution`: returning wallet keeps its propertyId; new wallet has createdRound 2; round 1 claim still in its history.
- `GET /city/replay?round=1`: round 1 state, readOnly true, unchanged after round 2.
- Explorer links for every tx in a README table, copied from `out/testnet-run.json`, not typed by hand.