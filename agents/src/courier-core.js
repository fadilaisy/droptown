// Courier: relays users' signed claims so they pay no gas. It can only do what the
// vault's scoped Courier role allows (cap, per-claim cap, expiry), and any Mayor can revoke it.
import { getAddress, verifyTypedData } from "viem";
import { vaultAbi, claimTypedData } from "./vault.js";

/** True when the claim list is the one the vault opened this round with. Both the live claim flow and the city use it. */
export function matchesRound(claims, state) {
  return Boolean(claims?.root && state?.root && String(claims.root).toLowerCase() === String(state.root).toLowerCase());
}

export function createCourier({ publicClient, walletClient, vault, claims: claimsSource, now = () => Math.floor(Date.now() / 1000), receiptTimeout }) {
  const courier = walletClient.account.address;
  const inFlight = new Set();
  // A function is read on every call, so the list can never be older than the file on disk.
  const loadClaims = () => (typeof claimsSource === "function" ? claimsSource() : claimsSource);

  async function state() {
    const [round, c, paused] = await Promise.all([
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "currentRound" }),
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "couriers", args: [courier] }),
      publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "paused" }),
    ]);
    const [cap, spent, perClaimCap, expiry] = c;
    const [root, , , roundDeadline] = await publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "rounds", args: [round] });
    return { round, cap, spent, perClaimCap, expiry, paused, root, roundDeadline };
  }

  /** The claim list, only if it is the one the vault opened this round with. */
  function listFor(s) {
    const list = loadClaims();
    if (!matchesRound(list, s)) throw httpError(503, "claim list does not match the open round yet; try again shortly");
    return list;
  }

  /** What the UI needs to ask the user's wallet for a signature. */
  async function quote(address, ttlSeconds = 600) {
    const a = address.toLowerCase();
    const s0 = await state();
    const entry = listFor(s0).claims[a];
    if (!entry) return { eligible: false };
    const { round } = s0;
    const claimed = await publicClient.readContract({
      address: vault, abi: vaultAbi, functionName: "hasClaimed", args: [round, getAddress(a)],
    });
    const deadline = now() + ttlSeconds;
    const chainId = await publicClient.getChainId();
    const typedData = claimTypedData({ chainId, vault, round, account: getAddress(a), amount: entry.amount, courier, deadline });
    return { eligible: true, claimed, amount: entry.amount, round: String(round), deadline, typedData };
  }

  /** Checks everything off-chain first so a bad request never costs gas. */
  async function relay({ account, deadline, signature }) {
    const a = account.toLowerCase();
    if (inFlight.has(a)) throw httpError(429, "claim already in progress");
    if (Number(deadline) < now()) throw httpError(400, "signature expired");

    const s = await state();
    const entry = listFor(s).claims[a];
    if (!entry) throw httpError(404, "not on the claim list");
    const amount = BigInt(entry.amount);
    if (s.paused) throw httpError(503, "vault paused by a Mayor");
    if (s.expiry === 0n) throw httpError(503, "courier not authorised (revoked or never granted)");
    if (BigInt(now()) > s.expiry) throw httpError(503, "courier role expired");
    if (amount > s.perClaimCap || s.spent + amount > s.cap) throw httpError(503, "courier cap reached");

    const chainId = await publicClient.getChainId();
    const td = claimTypedData({ chainId, vault, round: s.round, account: getAddress(a), amount, courier, deadline });
    const ok = await verifyTypedData({ address: getAddress(a), ...td, signature });
    if (!ok) throw httpError(401, "bad signature");

    inFlight.add(a);
    try {
      const args = [getAddress(a), amount, entry.proof, BigInt(deadline), signature];
      const { request } = await publicClient.simulateContract({
        address: vault, abi: vaultAbi, functionName: "claimFor", args, account: walletClient.account,
      });
      // Aevum (cdk-erigon) prefers legacy (type-0) transactions.
      const hash = await walletClient.writeContract({ ...request, type: "legacy" });
      const receipt = await publicClient.waitForTransactionReceipt({ hash, ...(receiptTimeout ? { timeout: receiptTimeout } : {}) });
      if (receipt.status !== "success") throw httpError(502, `tx reverted ${hash}`);
      return { hash, amount: entry.amount, blockNumber: receipt.blockNumber.toString(), gasUsed: receipt.gasUsed?.toString() };
    } catch (e) {
      if (e.status) throw e;
      throw httpError(400, e.shortMessage ?? e.message);
    } finally {
      inFlight.delete(a);
    }
  }

  return { courier, state, quote, relay };
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
