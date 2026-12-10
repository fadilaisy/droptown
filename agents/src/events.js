// Polls vault events over HTTP in <=1,000-block chunks (Aevum getLogs cap, no WebSocket).
// Output is the city's feed: each event becomes a house/courier animation in the UI.
import { parseEventLogs } from "viem";
import { MAX_LOG_RANGE } from "./config.js";
import { vaultAbi } from "./vault.js";

export function chunkRanges(from, to, size = MAX_LOG_RANGE) {
  const out = [];
  for (let s = from; s <= to; s += size) out.push([s, s + size - 1n > to ? to : s + size - 1n]);
  return out;
}

export async function getLogsChunked(client, { address, fromBlock, toBlock }) {
  const logs = [];
  for (const [f, t] of chunkRanges(fromBlock, toBlock)) {
    logs.push(...(await client.getLogs({ address, fromBlock: f, toBlock: t })));
  }
  return parseEventLogs({ abi: vaultAbi, logs });
}

/** Map raw vault events to what the city draws. */
export function toCityEvent(ev) {
  const base = { block: Number(ev.blockNumber), log: ev.logIndex != null ? Number(ev.logIndex) : null, tx: ev.transactionHash };
  switch (ev.eventName) {
    case "Claimed":
      return { ...base, kind: ev.args.relayer.toLowerCase() === ev.args.account.toLowerCase() ? "claim" : "courier-delivery",
        round: Number(ev.args.round), account: ev.args.account.toLowerCase(), amount: ev.args.amount.toString(), relayer: ev.args.relayer.toLowerCase() };
    case "RoundActivated":
      return { ...base, kind: "round-open", round: Number(ev.args.round), root: ev.args.root, total: ev.args.total.toString() };
    case "Approved":
      return { ...base, kind: "mayor-approval", id: Number(ev.args.id), approvals: Number(ev.args.approvals), by: ev.args.by.toLowerCase() };
    case "CourierRevoked":
      return { ...base, kind: "courier-revoked", courier: ev.args.courier.toLowerCase(), by: ev.args.by.toLowerCase() };
    case "Paused":
      return { ...base, kind: "paused", by: ev.args.by.toLowerCase() };
    case "Unpaused":
      return { ...base, kind: "unpaused" };
    case "Proposed":
      return { ...base, kind: "mayor-proposal", id: Number(ev.args.id), action: Number(ev.args.action), by: ev.args.by.toLowerCase() };
    case "Funded":
      return { ...base, kind: "factory-refill", from: ev.args.from.toLowerCase(), amount: ev.args.amount.toString() };
    case "CourierSet":
      return { ...base, kind: "courier-set", courier: ev.args.courier.toLowerCase(), cap: ev.args.cap.toString(), perClaimCap: ev.args.perClaimCap.toString(), expiry: Number(ev.args.expiry) };
    case "Swept":
      return { ...base, kind: "swept", round: Number(ev.args.round), amount: ev.args.amount.toString() };
    default:
      return { ...base, kind: ev.eventName };
  }
}

/** Async generator: yields new city events every `intervalMs`. */
export async function* watch(client, { address, fromBlock, intervalMs = 4000, signal }) {
  let next = fromBlock;
  while (!signal?.aborted) {
    const head = await client.getBlockNumber({ cacheTime: 0 });
    if (head >= next) {
      for (const ev of await getLogsChunked(client, { address, fromBlock: next, toBlock: head })) yield toCityEvent(ev);
      next = head + 1n;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}
