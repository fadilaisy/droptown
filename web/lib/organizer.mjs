import { createPublicClient, createWalletClient, custom, encodeAbiParameters, getAddress, http, isAddress, keccak256, parseAbi, parseEventLogs, parseSignature, parseUnits, parseEther, zeroAddress } from "viem";
import { aevum, RPC_URL } from "./aevum.js";
import artifact from "./organizer-vault.json";

export const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";
const tokenAbi = parseAbi(["function name() view returns (string)", "function DOMAIN_SEPARATOR() view returns (bytes32)", "function balanceOf(address) view returns (uint256)"]);
const pc = createPublicClient({ chain: aevum, transport: http(RPC_URL, { timeout: 12000 }) });
const abi = artifact.abi;
export const addresses = ([owner, coApprover, backup = ""]) => {
  const required = [owner.trim(), coApprover.trim()];
  const optional = backup.trim();
  const entered = optional ? [...required, optional] : required;
  if (entered.some(x => !isAddress(x) || x.toLowerCase() === zeroAddress)) throw Error("Enter a valid public wallet address.");
  const result = entered.map(x => getAddress(x));
  if (new Set(result.map(x => x.toLowerCase())).size !== result.length) throw Error("Use a different wallet for each approver.");
  return optional ? result : [...result, zeroAddress];
};
export function parseRecipients(input) {
  const rows = input.trim().split(/\r?\n/).filter(x => x.trim());
  if (!rows.length || rows.length > 20) throw Error("Enter 1 to 20 recipients, one per line.");
  const seen = new Set();
  return rows.map((row, i) => {
    const [address, usd, extra] = row.trim().split(/[\s,]+/);
    if (extra || !isAddress(address) || address.toLowerCase() === zeroAddress || !/^\d{1,5}(?:\.\d{1,6})?$/.test(usd || "")) throw Error("Fix line " + (i + 1) + ": enter a wallet address and a tUSD8 amount, e.g. 0.1.");
    const a = getAddress(address);
    if (seen.has(a)) throw Error("Remove the duplicate address on line " + (i + 1) + ".");
    seen.add(a);
    const amount = parseUnits(usd, 6);
    if (amount <= 0n) throw Error("Each allocation must be greater than zero.");
    return { address: a, amount: amount.toString() };
  });
}

export function walletProvider() {
  const injected = window.ethereum;
  const provider = injected?.providers?.find(p => p.isMetaMask) || injected;
  if (!provider) throw Error("Open this page in a browser with MetaMask installed.");
  return provider;
}
export async function connect(provider) {
  const [account] = await provider.request({ method: "eth_requestAccounts" });
  if (!account) throw Error("No wallet connected.");
  return getAddress(account);
}
export async function switchToAevum(provider) {
  const hex = "0xabe5";
  try { await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] }); }
  catch (e) {
    if (e.code !== 4902) throw e;
    await provider.request({ method: "wallet_addEthereumChain", params: [{ chainId: hex, chainName: aevum.name, nativeCurrency: aevum.nativeCurrency, rpcUrls: [aevum.rpcUrls.default.http[0]], blockExplorerUrls: [aevum.blockExplorers.default.url] }] });
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  }
}
async function safeWallet(provider, account) {
  const [active] = await provider.request({ method: "eth_accounts" });
  if (!active || getAddress(active) !== getAddress(account)) throw Error("Switch to the wallet shown for this step.");
  if (Number(await provider.request({ method: "eth_chainId" })) !== 44005 || await pc.getChainId() !== 44005) throw Error("Switch to QDay Aevum Testnet (44005).");
  return createWalletClient({ chain: aevum, transport: custom(provider), account });
}
export async function courierFunded(courier) {
  return (await pc.getBalance({ address: getAddress(courier) })) >= parseEther("0.001");
}
export async function sendCourierGas(provider, account, courier) {
  const wallet = await safeWallet(provider, account);
  if (await courierFunded(courier)) throw Error("Courier already has testnet gas. Use Check gas balance to continue.");
  return wallet.sendTransaction({ to: getAddress(courier), value: parseEther("0.01"), type: "legacy" });
}
export async function sendDeploy(provider, account, mayors, total) {
  const wallet = await safeWallet(provider, account);
  const [gas, balance] = await Promise.all([pc.getBalance({ address: account }), pc.readContract({ address: TUSD8, abi: tokenAbi, functionName: "balanceOf", args: [account] })]);
  if (!gas) throw Error("This organizer wallet needs testnet tQDAY for gas.");
  if (balance < BigInt(total)) throw Error("This organizer wallet does not have enough testnet tUSD8 for the round.");
  return wallet.deployContract({ abi, bytecode: artifact.bytecode, args: [TUSD8, account, mayors], type: "legacy" });
}
async function write(provider, account, address, functionName, args) {
  const wallet = await safeWallet(provider, account);
  const { request } = await pc.simulateContract({ account, address, abi, functionName, args });
  return wallet.writeContract({ ...request, type: "legacy" });
}
export async function sendFund(provider, account, vault, total) {
  const wallet = await safeWallet(provider, account);
  const [name, onchainDomain, head] = await Promise.all([
    pc.readContract({ address: TUSD8, abi: tokenAbi, functionName: "name" }),
    pc.readContract({ address: TUSD8, abi: tokenAbi, functionName: "DOMAIN_SEPARATOR" }),
    pc.getBlock(),
  ]);
  const domain = { name, version: "2", chainId: 44005, verifyingContract: TUSD8 };
  const types = { ReceiveWithAuthorization: [
    { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
  ] };
  const sep = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }], [
    keccak256(new TextEncoder().encode("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)")),
    keccak256(new TextEncoder().encode(name)), keccak256(new TextEncoder().encode("2")), 44005n, TUSD8,
  ]));
  if (sep !== onchainDomain) throw Error("The token domain changed. No funding signature was requested.");
  const nonce = keccak256(crypto.getRandomValues(new Uint8Array(32)));
  const validBefore = head.timestamp + 900n;
  const value = BigInt(total);
  const sig = await wallet.signTypedData({ domain, types, primaryType: "ReceiveWithAuthorization", message: { from: account, to: vault, value, validAfter: 0n, validBefore, nonce } });
  const { v, r, s, yParity } = parseSignature(sig);
  return write(provider, account, vault, "fundWithAuthorization", [account, value, 0n, validBefore, nonce, Number(v ?? (27 + yParity)), r, s]);
}
export async function sendProposal(provider, account, draft, kind, courier) {
  const now = (await pc.getBlock()).timestamp;
  const total = BigInt(draft.total);
  if (kind === "round") return write(provider, account, draft.vault, "proposeRound", [draft.root, total, now + 168n * 3600n]);
  return write(provider, account, draft.vault, "proposeCourier", [courier, total, BigInt(draft.max), now + 192n * 3600n]);
}
export async function verifyApprovalVault(vault, deployHash, owner) {
  if (!/^0x[0-9a-f]{64}$/i.test(deployHash ?? "")) throw Error("This approval link lacks a deployment receipt.");
  if (await pc.getChainId() !== 44005) throw Error("The network is not Aevum testnet.");
  const [r, t] = await Promise.all([pc.getTransactionReceipt({ hash: deployHash }), pc.getTransaction({ hash: deployHash })]);
  if (r.status !== "success" || !r.contractAddress || getAddress(r.contractAddress) !== getAddress(vault) ||
      t.to !== null || getAddress(t.from) !== getAddress(owner) ||
      ![artifact.bytecode, artifact.legacyBytecode].some(code => code && t.input.length === code.length + 5 * 64 && t.input.toLowerCase().startsWith(code.toLowerCase()))) throw Error("This link does not point to the organizer’s verified DropTown vault.");
  const token = await pc.readContract({ address: vault, abi, functionName: "token" });
  if (getAddress(token) !== getAddress(TUSD8)) throw Error("The vault is not configured for testnet tUSD8.");
}
export async function proposal(vault, id) {
  return pc.readContract({ address: vault, abi, functionName: "proposal", args: [BigInt(id)] });
}
export async function approve(provider, account, vault, id) {
  const [p, now, ...mayors] = await Promise.all([
    proposal(vault, id), pc.getBlock(), ...[0n, 1n, 2n].map(i => pc.readContract({ address: vault, abi, functionName: "mayors", args: [i] })),
  ]);
  const i = mayors.findIndex(a => a.toLowerCase() !== zeroAddress && a.toLowerCase() === account.toLowerCase());
  if (i < 0 || p.approvals & (1 << i)) throw Error("Connect a listed Mayor who hasn’t approved this proposal yet.");
  if (p.executed || p.expiresAt <= now.timestamp || ![0, 1].includes(p.action)) throw Error("This proposal is not awaiting an approval.");
  return write(provider, account, vault, "approve", [BigInt(id)]);
}
export async function receipt(hash) {
  return pc.waitForTransactionReceipt({ hash, timeout: 30000 });
}
export function proposalId(r, vault) {
  const event = parseEventLogs({ abi, logs: r.logs.filter(l => l.address.toLowerCase() === vault.toLowerCase()), eventName: "Proposed" })[0];
  if (!event) throw Error("Proposal receipt found, but the event is missing. Do not resubmit.");
  return event.args.id.toString();
}
export async function signOperator(provider, account, message) {
  return (await safeWallet(provider, account)).signMessage({ message });
}

