#!/usr/bin/env node
// Top up a deployed vault with one EIP-3009 signature (no approve tx). Used by the two-round runbook.
// Env: DEPLOYER_KEY (the tUSD8 holder), VAULT, AMOUNT (token units), optional TOKEN, AEVUM_RPC_URL.
//   AMOUNT=2100000 node scripts/fund-vault.js
import { createWalletClient, encodeAbiParameters, getAddress, keccak256, parseAbi, parseSignature, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum, transport, publicClient, requireChain, TUSD8, EXPLORER } from "../src/config.js";
import { vaultAbi } from "../src/vault.js";

const env = (k, d) => process.env[k] ?? d;
const need = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`missing ${k}`);
  return v;
};
const token = getAddress(env("TOKEN", TUSD8));
const vault = getAddress(need("VAULT"));
const value = BigInt(need("AMOUNT"));
const pc = publicClient();
requireChain(await pc.getChainId());
const account = privateKeyToAccount(need("DEPLOYER_KEY"));
const tokenAbi = parseAbi([
  "function name() view returns (string)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function balanceOf(address) view returns (uint256)",
]);
const balance = await pc.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [account.address] });
if (balance < value) throw new Error(`deployer has ${balance} tUSD8 units, needs ${value}`);
const name = await pc.readContract({ address: token, abi: tokenAbi, functionName: "name" });
const domain = { name, version: env("TOKEN_EIP712_VERSION", "2"), chainId: 44005, verifyingContract: token };
const expected = keccak256(encodeAbiParameters(
  [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
  [keccak256(toHex("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)")), keccak256(toHex(domain.name)), keccak256(toHex(domain.version)), 44005n, token],
));
const onchainDomain = await pc.readContract({ address: token, abi: tokenAbi, functionName: "DOMAIN_SEPARATOR" });
if (expected !== onchainDomain) throw new Error("tUSD8 EIP-712 domain mismatch: refusing to sign");
const nonce = keccak256(toHex(`drop-city-refill-${vault}-${Date.now()}`));
const validBefore = BigInt(Math.floor(Date.now() / 1000) + 3600);
const signature = await account.signTypedData({
  domain,
  types: { ReceiveWithAuthorization: [
    { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
  ] },
  primaryType: "ReceiveWithAuthorization",
  message: { from: account.address, to: vault, value, validAfter: 0n, validBefore, nonce },
});
const { r, s, v } = parseSignature(signature);
const { request } = await pc.simulateContract({
  address: vault, abi: vaultAbi, functionName: "fundWithAuthorization",
  args: [account.address, value, 0n, validBefore, nonce, Number(v), r, s], account,
});
const wallet = createWalletClient({ account, chain: aevum, transport: transport() });
const tx = await wallet.writeContract({ ...request, type: "legacy" });
const receipt = await pc.waitForTransactionReceipt({ hash: tx });
if (receipt.status !== "success") throw new Error(`refill reverted: ${EXPLORER}/tx/${tx}`);
console.log(`Refilled ${value} tUSD8 units. gasUsed ${receipt.gasUsed} -> ${EXPLORER}/tx/${tx}`);
