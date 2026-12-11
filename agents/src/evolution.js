// City evolution reducer (P0: T4). Pure and deterministic.
// Input: the store's recorded facts (normalized events, properties, round eligibility, appeal cases).
// Output: what the city draws. The same function serves live, replay and simulation; the
// caller says which, and the result carries that mode so the UI can label it.
// Rules it keeps:
//   - a property is never moved or removed once created (plots come from the store)
//   - a claim, once confirmed on chain, stays in the property's history forever
//   - statuses are neutral words; Scout reasons are not part of the public city
//   - size and lights show activity, not trust
//   - replay of round N sees only what was recorded before round N+1 opened
const lc = (a) => String(a).toLowerCase();
export const MODES = Object.freeze(["live", "replay", "simulation"]);
const CLAIM_TYPES = new Set(["claim", "courier-delivery"]);

/** Public, neutral status words. Never "sybil", "fraud" or "flagged" in the public city. */
export const STATUS = Object.freeze({
  CLAIMED: "claimed",
  ELIGIBLE: "eligible",
  UNDER_REVIEW: "under review",
  NOT_THIS_ROUND: "not eligible this round",
  REINSTATED: "reinstated",
});

function byChain(a, b) {
  return (a.block ?? Infinity) - (b.block ?? Infinity) || (a.log ?? Infinity) - (b.log ?? Infinity);
}

/**
 * Where round N's history ends: the first round-open of a later round. Chain position is block + log
 * index, because a round can open in the same block as a claim for the old round.
 */
export function roundCut(events, round) {
  const next = events.filter((e) => e.type === "round-open" && e.roundId > round).sort(byChain)[0];
  return next ? { block: next.block ?? null, log: next.log ?? null, timestamp: next.timestamp ?? null } : null;
}

/**
 * Was this event recorded before the cut? Events we cannot place are left out of history.
 * Same-block events are ordered by log index: a claim logged before RoundActivated is round N's.
 */
function beforeCut(e, round, cut) {
  if (e.roundId != null) return e.roundId <= round;
  if (!cut) return true;
  if (e.block != null && cut.block != null) {
    if (e.block !== cut.block) return e.block < cut.block;
    if (e.log != null && cut.log != null) return e.log < cut.log;
    // Same block but no log index on one side: use time only when both events are placed.
    if (e.timestamp != null && cut.timestamp != null) return e.timestamp < cut.timestamp;
    return false;
  }
  if (e.timestamp != null && cut.timestamp != null) return e.timestamp < cut.timestamp;
  return false;
}

/**
 * Appeal records (appeals.js) to case states. Only status and timing, never the
 * Scout reason or the wallet's own text: those stay in the private case view.
 * appeals.js words: "overturned" = the flag was overturned (wallet wins), "upheld" = the flag stays.
 * A won appeal takes effect from the next round; it never pays the round it was flagged in.
 */
export function appealCases(appeals) {
  const secs = (iso) => (iso ? Math.floor(Date.parse(iso) / 1000) : null);
  return appeals.map((a) => ({
    wallet: lc(a.wallet),
    round: a.round,
    state: a.status,
    submittedAt: secs(a.submittedAt),
    ruledAt: secs(a.ruledAt),
    effectiveRound: a.status === "overturned" ? a.round + 1 : null,
  }));
}

/**
 * Case states as they stood when round N's history ended.
 * Without a recorded cut time a ruling cannot be placed, so its outcome is "not recorded".
 */
export function casesAt(cases, round, cut) {
  return cases
    .filter((c) => c.round == null || c.round <= round)
    .flatMap((c) => {
      if (!cut) return [c];
      if (cut.timestamp == null) return [c.state === "open" ? c : { ...c, state: "unknown", effectiveRound: null }];
      if (c.submittedAt != null && c.submittedAt >= cut.timestamp) return [];
      if (c.state !== "open" && (c.ruledAt == null || c.ruledAt >= cut.timestamp)) return [{ ...c, state: "open", effectiveRound: null }];
      return [c];
    });
}

/**
 * @param {object} p
 * @param {"live"|"replay"|"simulation"} p.mode
 * @param {object[]} p.events       normalized events (city-store), any order
 * @param {object[]} p.properties   store properties
 * @param {Record<string,{round:number,rows:{wallet:string,status:string}[]}>} [p.eligibility]
 * @param {object[]} [p.cases]      appeal cases (appealCases)
 * @param {number} [p.uptoRound]    replay: the city as it stood at the end of this round
 * @param {number} [p.uptoBlock]    replay: ignore events after this block
 */
export function evolve({ mode, events, properties, eligibility = {}, cases = [], uptoRound, uptoBlock }) {
  if (!MODES.includes(mode)) throw new Error(`unknown mode ${mode}`);
  const cut = uptoRound != null ? roundCut(events, uptoRound) : null;
  const evs = events
    .filter((e) => uptoBlock == null || e.block == null || e.block <= uptoBlock)
    .filter((e) => uptoRound == null || beforeCut(e, uptoRound, cut));
  const caseList = uptoRound != null ? casesAt(cases, uptoRound, cut) : cases;

  const rounds = Object.values(eligibility).map((s) => s.round).filter((r) => uptoRound == null || r <= uptoRound);
  const openedRounds = evs.filter((e) => e.type === "round-open").map((e) => e.roundId);
  const round = Math.max(0, ...rounds, ...openedRounds);

  const foundation = {
    vaultFunded: evs.some((e) => e.type === "factory-refill"),
    courierAuthorized: false,
    courierRevoked: false,
    rootApproved: openedRounds.length > 0,
    paused: false,
  };
  for (const e of [...evs].sort(byChain)) {
    if (e.type === "courier-set") { foundation.courierAuthorized = true; foundation.courierRevoked = false; }
    if (e.type === "courier-revoked") { foundation.courierAuthorized = false; foundation.courierRevoked = true; }
    if (e.type === "paused") foundation.paused = true;
    if (e.type === "unpaused") foundation.paused = false;
  }

  const claims = new Map(); // wallet -> [{round, tx, amount, relayer, block}]
  for (const e of evs) {
    if (!CLAIM_TYPES.has(e.type) || !e.wallet || e.source !== "chain" || !e.evidenceRef) continue;
    if (!claims.has(e.wallet)) claims.set(e.wallet, []);
    claims.get(e.wallet).push({ round: e.roundId, tx: e.evidenceRef, amount: e.payload?.amount ?? null, relayer: e.payload?.relayer ?? null, block: e.block, gasless: e.type === "courier-delivery" });
  }

  const eligibleIn = new Map(); // wallet -> Map(round -> status)
  for (const snap of Object.values(eligibility)) {
    if (uptoRound != null && snap.round > uptoRound) continue;
    for (const r of snap.rows) {
      if (!eligibleIn.has(r.wallet)) eligibleIn.set(r.wallet, new Map());
      eligibleIn.get(r.wallet).set(snap.round, r.status);
    }
  }
  // Latest appeal per wallet.
  const caseOf = new Map([...caseList].sort((a, b) => (a.round ?? 0) - (b.round ?? 0)).map((c) => [lc(c.wallet), c]));

  const props = properties
    .filter((p) => uptoRound == null || p.createdRound <= uptoRound)
    .map((p) => {
      const history = (claims.get(p.wallet) ?? []).sort((a, b) => a.round - b.round);
      const inRound = eligibleIn.get(p.wallet) ?? new Map();
      const claimedNow = history.some((h) => h.round === round);
      const c = caseOf.get(p.wallet);
      let status;
      if (claimedNow) status = STATUS.CLAIMED;
      else if (c?.state === "open") status = STATUS.UNDER_REVIEW;
      else if (inRound.get(round) === "reinstated") status = STATUS.REINSTATED;
      else if (inRound.has(round)) status = STATUS.ELIGIBLE;
      else status = STATUS.NOT_THIS_ROUND;
      const appeal = !c ? null
        : c.state === "overturned" ? { outcome: "reinstated", effectiveRound: c.effectiveRound ?? (c.round ?? round) + 1, retroactive: false }
        : c.state === "upheld" ? { outcome: "not reinstated", effectiveRound: null, retroactive: false }
        : c.state === "unknown" ? { outcome: "not recorded", effectiveRound: null, retroactive: false }
        : { outcome: "under review", effectiveRound: null, retroactive: false };
      return {
        propertyId: p.propertyId,
        plot: p.plot,
        wallet: p.wallet,
        createdRound: p.createdRound,
        returning: p.createdRound < round,
        lit: claimedNow,
        status,
        claims: history,
        eligibleRounds: [...inRound.keys()].sort((a, b) => a - b),
        appeal,
      };
    });

  const deliveries = evs
    .filter((e) => CLAIM_TYPES.has(e.type) && e.roundId === round && e.source === "chain" && e.evidenceRef)
    .sort(byChain)
    .map((e) => ({ eventId: e.eventId, wallet: e.wallet, tx: e.evidenceRef, block: e.block, gasless: e.type === "courier-delivery" }));

  const stages = ["empty"];
  if (foundation.vaultFunded || evs.some((e) => e.type === "courier-set")) stages.push("foundation");
  if (props.length) stages.push("settlement");
  if (props.some((p) => p.claims.length)) stages.push("delivery");
  if (caseList.length) stages.push("review");
  if (round > 1 && props.some((p) => p.returning)) stages.push("next-round");

  return {
    mode,
    simulated: mode === "simulation",
    readOnly: mode !== "live",
    round,
    historyComplete: uptoRound == null || !cut || cut.timestamp != null || caseList.every((c) => c.state !== "unknown"),
    stage: stages.at(-1),
    stages,
    foundation,
    properties: props,
    deliveries,
    totals: {
      properties: props.length,
      returning: props.filter((p) => p.returning).length,
      newThisRound: props.filter((p) => p.createdRound === round).length,
      claimedThisRound: props.filter((p) => p.lit).length,
    },
  };
}