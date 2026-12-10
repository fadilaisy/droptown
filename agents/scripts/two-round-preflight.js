#!/usr/bin/env node
// Two-round Aevum testnet demo: READ-ONLY preflight. It sends no transaction and signs nothing.
// It checks what the real run needs and prints the steps an authorized person runs next
// (docs/TESTNET_TWO_ROUNDS.md). Key values are never printed: only whether each is set.
//   AEVUM_RPC_URL=https://rpc-test.qday.info VAULT=0x.. node scripts/two-round-preflight.js
import { formatUnits, parseAbi } from "viem";
import { publicClient, requireChain, TUSD8, EXPLORER } from "../src/config.js";
import { vaultAbi } from "../src/vault.js";

const KEYS = ["DEPLOYER_KEY", "MAYOR_1_KEY", "COURIER_KEY"];
const pc = publicClient();
const chainId = await pc.getChainId();
requireChain(chainId);
console.log(`chain ${chainId} (Aevum testnet) ok · explorer ${EXPLORER}`);
for (const k of KEYS) console.log(`${k.padEnd(13)} ${process.env[k] ? "set" : "MISSING"}`);
console.log(`CLAIMER_KEY   ${process.env.CLAIMER_KEY ? "set" : "MISSING"} (needs 0 tQDAY: proves the claim is gasless)`);

const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)"]);
const vault = process.env.VAULT;
if (!vault) {
  console.log("VAULT not set: round 1 will deploy a new vault (scripts/testnet-path.js).");
} else {
  const read = (functionName, args = []) => pc.readContract({ address: vault, abi: vaultAbi, functionName, args });
  const round = await read("currentRound");
  const mayors = await Promise.all([0n, 1n, 2n].map((i) => read("mayors", [i])));
  const bal = await pc.readContract({ address: TUSD8, abi: erc20, functionName: "balanceOf", args: [vault] });
  console.log(`vault ${vault}: round ${round}, ${formatUnits(bal, 6)} tUSD8, Mayors ${mayors.join(", ")}`);
}
console.log(`
Plan (needs the owner's approval before any step that sends a transaction):
  Round 1  node scripts/testnet-path.js            deploy/fund, approve root (2 of 3), Courier relays a gasless claim
  Round 2  node src/next-round-cli.js ...          returning + new wallets, Scout re-check (no tx)
           node src/merkle-cli.js ...              round 2 list (no tx)
           node scripts/fund-vault.js             refill if needed (tx)
           node src/mayor.js propose-round / approve   open round 2 (tx)
           node src/mayor.js propose-courier / approve renew Courier (tx, required)
           Courier relays round 2 claims           (tx paid by Courier)
  Evidence curl $COURIER/city/evolution and /city/replay?round=1 ; tx hashes into README from out/testnet-run.json
No transaction was sent by this preflight.`);