#!/usr/bin/env node
// One real end-to-end path on QDay Aevum testnet (44005):
//   deploy vault -> fund with one EIP-3009 signature -> real Merkle root -> 2-of-3 Mayor approval
//   -> scoped Courier -> claimer (0 tQDAY) signs EIP-712 Claim -> Courier relays -> explorer links.
//
// Wallets (keys stay on YOUR machine; never paste them into chat):
//   DEPLOYER_KEY  needs tQDAY for gas + tUSD8 to fund (faucet: 1 tQDAY + 5 tUSD8). Also Mayor 0 by default.
//   MAYOR_1_KEY   needs a little tQDAY (second approval)
//   COURIER_KEY   needs a little tQDAY (pays the claim gas)
//   CLAIMER_KEY   needs NOTHING (proves the claim is gasless)
//   MAYOR_2       address only (third Mayor, not needed for 2-of-3)
// Optional: VAULT (reuse a deployed vault), TREASURY, AMOUNT (default 100000 = 0.1 tUSD8),
//           EXTRA_RECIPIENTS=0x..,0x.. , ROUND_HOURS (default 168),
//           COURIER_HOURS (default ROUND_HOURS + 24: time to open and fund round 2), TOKEN (tests only).
//
//   AEVUM_RPC_URL=https://rpc-test.qday.info node scripts/testnet-path.js
// Writes out/testnet-run.json and prints a Markdown tx table for the README.
import fs from "node:fs";
import { createWalletClient, encodeAbiParameters, getAddress, parseSignature, keccak256, parseAbi, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum, transport, publicClient, requireChain, TUSD8, EXPLORER } from "../src/config.js";
import { vaultAbi } from "../src/vault.js";
import { buildTree, toClaimsFile } from "../src/merkle.js";
import { createCourier } from "../src/courier-core.js";
import { normalise } from "../src/verify-bytecode.js";

const env = (k, d) => process.env[k] ?? d;
const need = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`missing ${k}`);
  return v;
};

const tokenAbi = parseAbi([
  "function name() view returns (string)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function balanceOf(address) view returns (uint256)",
]);

const pc = publicClient();
requireChain(await pc.getChainId());
const wallet = (k) => createWalletClient({ account: privateKeyToAccount(k), chain: aevum, transport: transport() });
const deployer = wallet(need("DEPLOYER_KEY"));
const mayor0 = process.env.MAYOR_0_KEY ? wallet(process.env.MAYOR_0_KEY) : deployer;
const mayor1 = wallet(need("MAYOR_1_KEY"));
const courierW = wallet(need("COURIER_KEY"));
const claimer = privateKeyToAccount(need("CLAIMER_KEY"));
const token = getAddress(env("TOKEN", TUSD8));
const amount = BigInt(env("AMOUNT", "100000"));
const link = (h) => `${EXPLORER}/tx/${h}`;
const run = { chainId: 44005, token, startedAt: new Date().toISOString(), steps: [] };
const step = (name, hash, extra = {}) => {
  run.steps.push({ name, hash, url: link(hash), ...extra });
  console.log(`✓ ${name}: ${link(hash)}`);
};
const wait = async (hash) => {
  const r = await pc.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`reverted: ${link(hash)}`);
  return r;
};
const write = async (w, functionName, args) => {
  const { request } = await pc.simulateContract({ address: run.vault, abi: vaultAbi, functionName, args, account: w.account });
  const hash = await w.writeContract({ ...request, type: "legacy" });
  return { hash, receipt: await wait(hash) };
};

// 0. Preflight: balances, so we fail before spending gas
const claimerGas = await pc.getBalance({ address: claimer.address });
const recipients = [claimer.address, ...env("EXTRA_RECIPIENTS", "").split(",").filter(Boolean)].map((a) => ({ address: getAddress(a), amount: String(amount) }));
const claims = toClaimsFile(buildTree(recipients));
const total = BigInt(claims.total);
const funderBal = await pc.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [deployer.account.address] });
if (funderBal < total) throw new Error(`deployer has ${funderBal} tUSD8 units, needs ${total}. Use the Discord faucet first.`);
console.log(`Claimer ${claimer.address} holds ${claimerGas} wei tQDAY (should be 0 to prove gasless).`);

// 1. Deploy (or reuse) the vault
if (process.env.VAULT) {
  run.vault = getAddress(process.env.VAULT);
} else {
  const art = JSON.parse(fs.readFileSync(new URL("../../contracts/out/AirdropVault.sol/AirdropVault.json", import.meta.url)));
  const mayors = [mayor0.account.address, mayor1.account.address, getAddress(need("MAYOR_2"))];
  const hash = await deployer.deployContract({ abi: art.abi, bytecode: art.bytecode.object, args: [token, getAddress(env("TREASURY", deployer.account.address)), mayors], type: "legacy" });
  const r = await wait(hash);
  run.vault = r.contractAddress;
  run.deployBlock = r.blockNumber.toString();
  step("Deploy AirdropVault", hash, { address: run.vault, gasUsed: r.gasUsed.toString() });
  const refs = art.deployedBytecode.immutableReferences;
  run.bytecodeMatch = normalise(await pc.getCode({ address: run.vault }), refs) === normalise(art.deployedBytecode.object, refs);
  console.log(`  bytecode match: ${run.bytecodeMatch}`);
}

// 2. Fund with ONE EIP-3009 signature (no approve tx). Check the token's domain before signing.
const name = await pc.readContract({ address: token, abi: tokenAbi, functionName: "name" });
const domain = { name, version: env("TOKEN_EIP712_VERSION", "2"), chainId: 44005, verifyingContract: token };
const expected = keccak256(encodeAbiParameters(
  [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
  [keccak256(toHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)")), keccak256(toHex(domain.name)), keccak256(toHex(domain.version)), 44005n, token],
));
const onchainDomain = await pc.readContract({ address: token, abi: tokenAbi, functionName: "DOMAIN_SEPARATOR" });
if (expected !== onchainDomain) throw new Error("tUSD8 EIP-712 domain mismatch: refusing to sign");
const nonce = keccak256(toHex(`drop-city-${run.vault}-${Date.now()}`));
const validBefore = BigInt(Math.floor(Date.now() / 1000) + 3600);
const sig = await deployer.account.signTypedData({
  domain,
  types: { ReceiveWithAuthorization: [
    { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
  ] },
  primaryType: "ReceiveWithAuthorization",
  message: { from: deployer.account.address, to: run.vault, value: total, validAfter: 0n, validBefore, nonce },
});
const { r, s, v } = parseSignature(sig);
const funded = await write(deployer, "fundWithAuthorization", [deployer.account.address, total, 0n, validBefore, nonce, Number(v), r, s]);
step("Fund vault (EIP-3009 receiveWithAuthorization)", funded.hash, { amount: total.toString(), gasUsed: funded.receipt.gasUsed.toString() });

// 3. Real Merkle root, approved 2-of-3
const now = BigInt((await pc.getBlock()).timestamp);
const roundHours = Number(env("ROUND_HOURS", "168"));
// The Courier must outlive round 1's deadline: round 2 opens only after that deadline, and it needs
// a fresh 2-of-3 Courier grant before it can pay. The runbook renews it for round 2.
const courierHours = Number(env("COURIER_HOURS", String(roundHours + 24)));
const deadline = now + BigInt(roundHours) * 3600n;
const courierExpiry = now + BigInt(courierHours) * 3600n;
run.roundDeadline = deadline.toString();
run.courierExpiry = courierExpiry.toString();
const proposalCount = await pc.readContract({ address: run.vault, abi: vaultAbi, functionName: "proposalCount" });
const proposed = await write(mayor0, "proposeRound", [claims.root, total, deadline]);
step("Mayor A proposes round (Merkle root)", proposed.hash, { root: claims.root, gasUsed: proposed.receipt.gasUsed.toString() });
const roundApproved = await write(mayor1, "approve", [proposalCount]);
step("Mayor B approves round -> live", roundApproved.hash, { gasUsed: roundApproved.receipt.gasUsed.toString() });

// 4. Scoped Courier, approved 2-of-3
const proposedCourier = await write(mayor0, "proposeCourier", [courierW.account.address, total, amount, courierExpiry]);
step("Mayor A proposes Courier (cap, per-claim cap, expiry)", proposedCourier.hash, { expiry: courierExpiry.toString(), gasUsed: proposedCourier.receipt.gasUsed.toString() });
const courierApproved = await write(mayor1, "approve", [proposalCount + 1n]);
step("Mayor B approves Courier", courierApproved.hash, { gasUsed: courierApproved.receipt.gasUsed.toString() });

// 5. Claimer signs (free), Courier relays
const courier = createCourier({ publicClient: pc, walletClient: courierW, vault: run.vault, claims });
const q = await courier.quote(claimer.address);
const claimSig = await claimer.signTypedData({ ...q.typedData, message: { ...q.typedData.message } });
const relayed = await courier.relay({ account: claimer.address, deadline: q.deadline, signature: claimSig });
step("Gasless claim relayed by Courier", relayed.hash, { claimer: claimer.address, amount: relayed.amount, gasUsed: relayed.gasUsed, paidBy: "Courier" });
const after = await pc.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [claimer.address] });
run.claimerTusd8 = after.toString();
run.claimerGasSpent = (claimerGas - (await pc.getBalance({ address: claimer.address }))).toString();

fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/testnet-run.json", JSON.stringify(run, null, 2));
fs.writeFileSync("out/testnet-claims.json", JSON.stringify(claims, null, 2));
// Round 1 artifacts for the two-round runbook. Scout runs as its own step (it reads chain history);
// the candidate file makes that step exact instead of leaving next-round-cli without a report.
fs.mkdirSync("out/round1", { recursive: true });
fs.writeFileSync("out/round1/testnet-run.json", JSON.stringify(run, null, 2));
fs.writeFileSync("out/round1/claims.json", JSON.stringify(claims, null, 2));
fs.writeFileSync("out/round1/scout-candidates.json", JSON.stringify(recipients, null, 2));
console.log(`\n| Step | Tx |\n|---|---|\n${run.steps.map((s) => `| ${s.name} | [${s.hash.slice(0, 10)}…](${s.url}) |`).join("\n")}`);
console.log(`\nVault ${run.vault} · root ${claims.root} · claimer received ${after} units, spent ${run.claimerGasSpent} wei gas`);
