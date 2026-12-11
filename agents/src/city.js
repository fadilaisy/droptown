// City snapshot for the web city screen (GET /city on the Courier server).
// Joins three sources the agents already have:
//   1. vault events from the chain (events.js, getLogs in <=1,000-block chunks, HTTP polling)
//   2. the claim list (out/claims.json from merkle-cli)
//   3. Scout's report (out/scout-report.json: scores, bands, plain-English reasons)
// The browser draws one window per wallet: lit = claimed, ✕ = flagged, ★ = citizen (claimed in an earlier round).
import { getLogsChunked, toCityEvent } from "./events.js";

const lc = (a) => String(a).toLowerCase();

/**
 * Pure: build what the city screen draws.
 * @param {object} p
 * @param {object[]} p.events      city events (toCityEvent), oldest first, each may carry `time` (unix s)
 * @param {{claims: Record<string,{amount:string}>}} p.claims
 * @param {{scored?:object[], sybil?:object[], review?:object[], round?:number, summary?:string|null}} [p.scout]
 * @param {{round:bigint|number, cap:bigint, spent:bigint, perClaimCap:bigint, expiry:bigint, paused:boolean}} p.state
 */
export function buildSnapshot({ events, claims, scout = {}, state, courier, vault, explorer, head, feedSize = 40 }) {
  const round = Number(state.round);
  const scoreOf = new Map((scout.scored ?? []).map((s) => [lc(s.address), s]));
  const flagged = new Map((scout.sybil ?? []).map((s) => [lc(s.address), s]));
  const review = new Map((scout.review ?? []).map((s) => [lc(s.address), s]));

  const claimedNow = new Map();
  const citizens = new Set();
  let delivered = 0n;
  let refilled = 0n;
  let roundTotal = "0";
  for (const e of events) {
    if (e.kind === "claim" || e.kind === "courier-delivery") {
      if (e.round === round) claimedNow.set(e.account, e);
      else if (e.round < round) citizens.add(e.account);
      if (e.round === round) delivered += BigInt(e.amount);
    }
    if (e.kind === "factory-refill") refilled += BigInt(e.amount);
    if (e.kind === "round-open" && e.round === round) roundTotal = e.total;
  }

  const onList = new Set(Object.keys(claims.claims ?? {}).map(lc));
  const all = new Set([...onList, ...flagged.keys(), ...review.keys(), ...citizens]);
  const wallets = [...all].sort().map((address) => {
    const s = flagged.get(address) ?? review.get(address) ?? scoreOf.get(address);
    const claim = claimedNow.get(address);
    let status = "waiting";
    if (claim) status = "claimed";
    else if (flagged.has(address)) status = "flagged";
    else if (review.has(address) && !onList.has(address)) status = "review";
    else if (!onList.has(address)) status = "off-list";
    return {
      address,
      status,
      citizen: citizens.has(address),
      amount: claims.claims?.[address]?.amount ?? null,
      score: s?.score ?? null,
      band: s?.band ?? (flagged.has(address) ? "flagged" : null),
      reason: s?.reason ?? null,
      claimTx: claim?.tx ?? null,
      relayer: claim?.relayer ?? null,
    };
  });

  // The latest set/revoke for this Courier decides (code review finding 6): a revoke followed by
  // a new CourierSet means it is authorized again. Chain state (expiry 0) still wins.
  const last = courier ? events.filter((e) => (e.kind === "courier-revoked" || e.kind === "courier-set") && e.courier === lc(courier)).at(-1) : null;
  const revoked = last?.kind === "courier-revoked" || BigInt(state.expiry) === 0n;
  const count = (st) => wallets.filter((w) => w.status === st).length;
  return {
    chainId: 44005,
    vault,
    explorer,
    head: head != null ? Number(head) : null,
    round,
    paused: Boolean(state.paused),
    roundDeadline: state.roundDeadline == null ? null : Number(state.roundDeadline),
    courier: {
      address: courier ?? null,
      cap: String(state.cap),
      spent: String(state.spent),
      perClaimCap: String(state.perClaimCap),
      expiry: Number(state.expiry),
      revoked,
    },
    totals: {
      wallets: wallets.length,
      eligible: onList.size,
      claimed: claimedNow.size,
      flagged: count("flagged"),
      review: count("review"),
      citizens: wallets.filter((w) => w.citizen).length,
      delivered: delivered.toString(),
      refilled: refilled.toString(),
      roundTotal,
    },
    scoutSummary: scout.summary ?? null,
    wallets,
    feed: events.slice(-feedSize).reverse(),
  };
}

/**
 * Keeps vault events in memory and fetches only new blocks on each refresh (no WebSocket on Aevum).
 * fromBlock should be the vault's deploy block on the real testnet (VAULT_FROM_BLOCK).
 */
export function createCityFeed({ publicClient, vault, fromBlock = 0n, minIntervalMs = 3000, maxTimestamps = 60, checkpoint }) {
  const events = structuredClone(checkpoint?.events ?? []);
  const times = new Map(events.filter((e) => e.time != null).map((e) => [e.block, e.time]));
  let next = BigInt(checkpoint?.next ?? fromBlock);
  let last = checkpoint?.last ?? 0;
  let head = checkpoint?.head == null ? null : BigInt(checkpoint.head);
  let running = null;

  async function pull() {
    head = await publicClient.getBlockNumber({ cacheTime: 0 });
    if (head >= next) {
      const fresh = (await getLogsChunked(publicClient, { address: vault, fromBlock: next, toBlock: head })).map(toCityEvent);
      events.push(...fresh);
      next = head + 1n;
    }
    // Timestamps only for the events the feed shows, so a long history costs no extra calls.
    const want = [...new Set(events.slice(-maxTimestamps).map((e) => e.block))].filter((b) => !times.has(b));
    const blocks = await Promise.all(want.map((b) => publicClient.getBlock({ blockNumber: BigInt(b) })));
    blocks.forEach((b) => times.set(Number(b.number), Number(b.timestamp)));
    for (const e of events.slice(-maxTimestamps)) e.time = times.get(e.block) ?? null;
    last = Date.now();
  }

  return {
    async refresh() {
      if (Date.now() - last < minIntervalMs && last) return;
      running ??= pull().finally(() => (running = null));
      await running;
    },
    events: () => events,
    checkpoint: () => ({ events, next: next.toString(), head: head?.toString() ?? null, last }),
    head: () => head,
  };
}
