// Organizer actions from the browser wallet: deploy, fund, propose, approve, hand the list to the Courier.
// Every write is a normal MetaMask transaction from a Mayor. 2-of-3 approval stays on-chain;
// nothing here can open a round or grant a Courier with one wallet.
import { createPublicClient, createWalletClient, custom, http, getAddress, isAddress, parseUnits, formatUnits, encodeAbiParameters, keccak256, toHex, parseSignature, parseAbi } from "viem";
import { StandardMerkleTree } from "@openzeppelin/merkle-tree";
import artifact from "./vault-artifact.json";
import { aevum, RPC_URL, COURIER_URL } from "./aevum";

export const vaultAbi = artifact.abi;
export const DECIMALS = 6;
export const TUSD8 = process.env.NEXT_PUBLIC_TUSD8 ?? "0x456569838f1d43009A91ebA4263147Afd7233483";
export const ACTIONS = ["Open round", "Grant Courier", "Unpause"];
const tokenAbi = parseAbi([
  "function name() view returns (string)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function balanceOf(address) view returns (uint256)",
]);

export const reader = () => createPublicClient({ chain: aevum, transport: http(RPC_URL) });
const writer = (account) => createWalletClient({ account, chain: aevum, transport: custom(window.ethereum) });

/** "0xabc..., 0.1" per line (comma, space or tab). A line with only an address gets the default amount. */
export function parseList(text, defaultAmount = "0.1") {
  const entries = [];
  const errors = [];
  const seen = new Set();
  String(text ?? "").split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const [addr, amt = defaultAmount] = line.split(/[\s,;]+/);
    if (!isAddress(addr, { strict: false })) return errors.push(`Line ${i + 1}: not a wallet address`);
    const address = getAddress(addr.toLowerCase());
    if (seen.has(address)) return errors.push(`Line ${i + 1}: wallet listed twice`);
    let units;
    try { units = parseUnits(String(amt), DECIMALS); } catch { units = 0n; }
    if (units <= 0n) return errors.push(`Line ${i + 1}: amount must be more than 0`);
    seen.add(address);
    entries.push({ address, amount: units.toString() });
  });
  return { entries, errors };
}

/** Same tree as agents/src/merkle.js and AirdropVault.leaf(), so the Courier rebuilds the same root. */
export function buildList(entries) {
  if (!entries.length) return null;
  const tree = StandardMerkleTree.of(entries.map((e) => [e.address, e.amount]), ["address", "uint256"]);
  const total = entries.reduce((s, e) => s + BigInt(e.amount), 0n);
  const max = entries.reduce((m, e) => (BigInt(e.amount) > m ? BigInt(e.amount) : m), 0n);
  return { root: tree.root, total, max, count: entries.length };
}

export const fmt = (units) => formatUnits(BigInt(units ?? 0), DECIMALS);

/** Everything the page shows about one vault, read from the chain. */
export async function vaultState(vault, me) {
  const pc = reader();
  const r = (functionName, args) => pc.readContract({ address: vault, abi: vaultAbi, functionName, args });
  const [token, mayors, currentRound, paused, count] = await Promise.all([
    r("token"), Promise.all([0n, 1n, 2n].map((i) => r("mayors", [i]))), r("currentRound"), r("paused"), r("proposalCount"),
  ]);
  const [root, total, claimed, deadline] = await r("rounds", [currentRound]);
  const ids = [];
  for (let i = count; i > 0n && ids.length < 10; i--) ids.push(i - 1n);
  const block = await pc.getBlock();
  const proposals = (await Promise.all(ids.map(async (id) => ({ id, ...(await r("proposal", [id])) }))))
    .filter((p) => !p.executed && BigInt(p.expiresAt) > block.timestamp)
    .map((p) => ({ ...p, count: [0, 1, 2].filter((i) => p.approvals & (1 << i)).length, mine: me ? (p.approvals & (1 << mayors.findIndex((m) => m.toLowerCase() === me.toLowerCase()))) !== 0 : false }));
  const [balance, myTokens] = await Promise.all([
    pc.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [vault] }),
    me ? pc.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [me] }) : 0n,
  ]);
  const mayorIndex = me ? mayors.findIndex((m) => m.toLowerCase() === me.toLowerCase()) : -1;
  return { vault, token, mayors, mayorIndex, currentRound, paused, round: { root, total, claimed, deadline }, open: BigInt(deadline) > block.timestamp, now: block.timestamp, proposals, balance, myTokens };
}

export async function courierState(vault) {
  const pc = reader();
  const health = await fetch(`${COURIER_URL}/health`).then((x) => x.json());
  const [cap, spent, perClaimCap, expiry] = await pc.readContract({ address: vault, abi: vaultAbi, functionName: "couriers", args: [health.courier] });
  return { address: health.courier, cap, spent, perClaimCap, expiry };
}

export async function courierVault() {
  const ctx = await fetch(`${COURIER_URL}/view-context`).then((x) => x.json());
  return ctx.vault ? getAddress(ctx.vault) : null;
}

async function wait(hash) {
  const receipt = await reader().waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`transaction failed: ${hash}`);
  return receipt;
}

/** Simulate first (a bad call never costs gas), then ask the wallet. Aevum takes legacy transactions. */
export async function send(account, vault, functionName, args) {
  const pc = reader();
  const { request } = await pc.simulateContract({ address: vault, abi: vaultAbi, functionName, args, account });
  const gasPrice = await pc.getGasPrice();
  const hash = await writer(account).writeContract({ ...request, type: "legacy", gasPrice });
  return { hash, receipt: await wait(hash) };
}

export async function deployVault(account, { token = TUSD8, treasury, mayors }) {
  const gasPrice = await reader().getGasPrice();
  const hash = await writer(account).deployContract({ abi: vaultAbi, bytecode: artifact.bytecode, args: [getAddress(token), getAddress(treasury), mayors.map((m) => getAddress(m))], type: "legacy", gasPrice });
  const receipt = await wait(hash);
  return { hash, address: receipt.contractAddress };
}

/** Fund with ONE EIP-3009 signature plus one transaction (no approve). Refuses to sign if the token's domain is not what we expect. */
export async function fund(account, vault, token, value) {
  const pc = reader();
  const name = await pc.readContract({ address: token, abi: tokenAbi, functionName: "name" });
  const onchain = await pc.readContract({ address: token, abi: tokenAbi, functionName: "DOMAIN_SEPARATOR" });
  const sep = (version) => keccak256(encodeAbiParameters(
    [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
    [keccak256(toHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)")), keccak256(toHex(name)), keccak256(toHex(version)), BigInt(aevum.id), getAddress(token)],
  ));
  const version = ["2", "1"].find((v) => sep(v) === onchain);
  if (!version) throw new Error("The token's signing domain is not the expected one. Nothing was signed.");
  const nonce = keccak256(toHex(`drop-city-${vault}-${Date.now()}-${Math.random()}`));
  // The token checks validBefore against block time, so count from the chain's clock, not the PC's.
  const validBefore = (await pc.getBlock()).timestamp + 3600n;
  const signature = await writer(account).signTypedData({
    account,
    domain: { name, version, chainId: aevum.id, verifyingContract: getAddress(token) },
    types: { ReceiveWithAuthorization: [
      { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
    ] },
    primaryType: "ReceiveWithAuthorization",
    message: { from: account, to: vault, value, validAfter: 0n, validBefore, nonce },
  });
  const { r, s, v } = parseSignature(signature);
  return send(account, vault, "fundWithAuthorization", [account, value, 0n, validBefore, nonce, Number(v), r, s]);
}

/** Hand the list to the Courier. It rebuilds the tree and keeps it only if the root is the open round's. */
export async function publishList(entries) {
  const res = await fetch(`${COURIER_URL}/claims`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entries }) });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `Courier answered ${res.status}`);
  return body;
}
