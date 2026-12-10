// Scout risk score (pure functions, no network).
// Builds on clusterByFunder (scout.js) and consolidationClusters (rounds.js): the clusters are
// computed elsewhere and passed in. Rules decide the score; the LLM only explains the review band.

import fs from "node:fs";
import path from "node:path";

export const DEFAULT_WEIGHTS = Object.freeze({
  sharedFunder: 40,
  sharedDestination: 40,
  sameTiming: 15,
  sameBehaviour: 20,
  freshWallet: 10,
  longHistory: -15,
});

export const TIMING_WINDOW_SECONDS = 10 * 60;
export const FRESH_WALLET_SECONDS = 7 * 24 * 3600;
export const LONG_HISTORY_SECONDS = 90 * 24 * 3600;
export const LONG_HISTORY_MIN_CONTRACTS = 10;
export const REVIEW_MIN = 30;
export const FLAGGED_MIN = 60;

export const clamp = (n, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, n));

/** 0-29 clean, 30-59 review, 60-100 flagged. */
export function bandFor(score) {
  if (score >= FLAGGED_MIN) return "flagged";
  if (score >= REVIEW_MIN) return "review";
  return "clean";
}

const BAND_LABEL = { clean: "Clean", review: "Needs review", flagged: "Flagged" };

/** One plain-English line a non-developer can read. */
export function buildReason(band, score, signals) {
  const phrases = signals
    .filter((s) => s.points > 0)
    .map((s) => {
      const e = s.evidence;
      switch (s.id) {
        case "sharedFunder":
          return `was funded by the same address as ${e.clusterSize - 1} other claimants`;
        case "sharedDestination":
          return `sent its tUSD8 to the same address as ${e.clusterSize - 1} other claimants`;
        case "sameTiming":
          return "became active within 10 minutes of other wallets in its group";
        case "sameBehaviour":
          return `made the same first transactions, in the same order, as ${e.matches} other claimants`;
        case "freshWallet":
          return "is less than 7 days old";
        default:
          return s.id;
      }
    });
  const parts = phrases.length ? phrases : ["has no sybil signals"];
  if (signals.some((s) => s.id === "longHistory")) parts.push("has a long, varied history, which counts in its favour");
  const text = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  return `${BAND_LABEL[band]} (score ${score}): wallet ${text}.`;
}

/**
 * Score every wallet.
 * @param {{address:string, firstTxAt?:number|null, funder?:string|null, fundedAt?:number|null, fundingTx?:string|null,
 *          callSequence?:string[], distinctContracts?:number, transferTxs?:string[]}[]} wallets  walletHistory() results
 * @param {object} ctx
 * @param {{funder:string, members:string[]}[]} [ctx.funderClusters]  from clusterByFunder
 * @param {{sink:string, members:string[]}[]} [ctx.destClusters]      from consolidationClusters
 * @param {number} ctx.snapshotAt  unix seconds
 * @param {Record<string,number>} [ctx.weights]
 * @param {number} [ctx.minSequence]  shortest call sequence that can count as "same behaviour"
 * @returns {{address:string, score:number, band:string, signals:{id:string, points:number, evidence:object}[], reason:string}[]}
 */
export function scoreWallets(wallets, { funderClusters = [], destClusters = [], snapshotAt, weights = DEFAULT_WEIGHTS, minSequence = 1 }) {
  if (!Number.isFinite(snapshotAt)) throw new Error("snapshotAt (unix seconds) is required");
  const w = { ...DEFAULT_WEIGHTS, ...weights };
  const lc = (a) => a.toLowerCase();
  const byAddr = new Map(wallets.map((x) => [lc(x.address), x]));
  const when = (x) => x?.firstTxAt ?? x?.fundedAt ?? null;

  const funderOf = new Map();
  for (const c of funderClusters) for (const m of c.members) if (!funderOf.has(lc(m))) funderOf.set(lc(m), c);
  const destOf = new Map();
  for (const c of destClusters) for (const m of c.members) if (!destOf.has(lc(m))) destOf.set(lc(m), c);
  const groups = [...funderClusters.map((c) => c.members), ...destClusters.map((c) => c.members)].map((g) => g.map(lc));

  const seqKey = (x) => (x.callSequence?.length >= minSequence && x.callSequence.length > 0 ? x.callSequence.map(lc).join(">") : null);
  const seqCount = new Map();
  for (const x of wallets) {
    const k = seqKey(x);
    if (k) seqCount.set(k, (seqCount.get(k) ?? 0) + 1);
  }

  return wallets.map((x) => {
    const a = lc(x.address);
    const signals = [];

    const fc = funderOf.get(a);
    if (fc) {
      signals.push({
        id: "sharedFunder",
        points: w.sharedFunder,
        evidence: { funder: fc.funder, fundingTx: x.fundingTx ?? null, clusterSize: fc.members.length },
      });
    }

    const dc = destOf.get(a);
    if (dc) {
      signals.push({
        id: "sharedDestination",
        points: w.sharedDestination,
        evidence: { sink: dc.sink, txs: x.transferTxs ?? [], clusterSize: dc.members.length },
      });
    }

    const t = when(x);
    if (t != null) {
      for (const g of groups) {
        if (!g.includes(a)) continue;
        const near = g.filter((m) => m !== a).map((m) => when(byAddr.get(m))).filter((tm) => tm != null && Math.abs(tm - t) <= TIMING_WINDOW_SECONDS);
        if (near.length >= 2) {
          signals.push({ id: "sameTiming", points: w.sameTiming, evidence: { timestamps: [t, ...near], windowSeconds: TIMING_WINDOW_SECONDS } });
          break;
        }
      }
    }

    const k = seqKey(x);
    if (k && seqCount.get(k) - 1 >= 2) {
      signals.push({ id: "sameBehaviour", points: w.sameBehaviour, evidence: { callSequence: x.callSequence.map(lc), matches: seqCount.get(k) - 1 } });
    }

    if (x.firstTxAt != null) {
      const age = snapshotAt - x.firstTxAt;
      if (age < FRESH_WALLET_SECONDS) {
        signals.push({ id: "freshWallet", points: w.freshWallet, evidence: { firstTxAt: new Date(x.firstTxAt * 1000).toISOString() } });
      }
      if (age >= LONG_HISTORY_SECONDS && (x.distinctContracts ?? 0) >= LONG_HISTORY_MIN_CONTRACTS) {
        signals.push({ id: "longHistory", points: w.longHistory, evidence: { ageDays: Math.floor(age / 86400), distinctContracts: x.distinctContracts } });
      }
    }

    const score = clamp(signals.reduce((sum, s) => sum + s.points, 0));
    const band = bandFor(score);
    return { address: a, score, band, signals, reason: buildReason(band, score, signals) };
  });
}

/**
 * Split candidates by band. Only `clean` goes on the list; `review` waits for the Mayors;
 * `sybil` (flagged band) is left off and can appeal.
 */
export function partitionByBand(candidates, scored) {
  const byAddr = new Map(scored.map((s) => [s.address.toLowerCase(), s]));
  const out = { clean: [], review: [], sybil: [] };
  for (const c of candidates) {
    const a = c.address.toLowerCase();
    const s = byAddr.get(a);
    if (!s || s.band === "clean") out.clean.push({ ...c, address: a });
    else if (s.band === "review") out.review.push({ ...c, address: a, score: s.score, signals: s.signals, reason: s.reason });
    else out.sybil.push({ ...c, address: a, score: s.score, signals: s.signals, reason: s.reason });
  }
  return out;
}


/**
 * Lower a signal's weight when Mayors keep overturning flags that carried it.
 * Never raises a weight; negative weights (longHistory) are never changed.
 * @param {Record<string,number>} weights
 * @param {{wallet:string, status:string}[]} appeals  appeal records (only status "overturned" counts)
 * @param {{address:string, signals:{id:string}[]}[]} scored  the report's scored wallets
 * @param {object} [opts]
 * @param {number} [opts.round]  the round being closed. When set, only appeals with `a.round === round` count,
 *                               so an earlier round's appeals are never counted twice. Omit to count every appeal.
 * @returns {{weights:Record<string,number>, changes:{id:string, from:number, to:number, overturnedWithSignal:number}[]}}
 */
export function adjustWeights(weights, appeals, scored, { minShare = 0.5, minOverturned = 2, step = 0.25, floor = 0, round } = {}) {
  const next = { ...weights };
  const changes = [];
  const byAddr = new Map((scored ?? []).map((s) => [s.address.toLowerCase(), s]));
  const overturned = (appeals ?? []).filter((a) => a.status === "overturned" && (round === undefined || Number(a.round) === Number(round)));
  if (!overturned.length) return { weights: next, changes };

  const counts = new Map();
  for (const a of overturned) {
    const s = byAddr.get(String(a.wallet).toLowerCase());
    if (!s) continue;
    for (const id of new Set(s.signals.map((x) => x.id))) counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  for (const [id, n] of counts) {
    const from = weights[id];
    if (!(from > 0)) continue; // unknown or negative weights stay as they are
    if (n < minOverturned || n / overturned.length < minShare) continue;
    const to = Math.max(floor, Math.min(from, Math.round(from * (1 - step))));
    if (to === from) continue;
    next[id] = to;
    changes.push({ id, from, to, overturnedWithSignal: n });
  }
  return { weights: next, changes };
}


// ---- Learned weights on disk -------------------------------------------------------------------
// File format: { weights, appliedRounds: [1, 2, ..] }. The older format (a plain { signalId: points }
// object) is still read, and is rewritten in the new format on the next save.

/** Where learned weights live. Override with WEIGHTS_FILE. */
export const weightsFilePath = () => process.env.WEIGHTS_FILE ?? "out/scout-weights.json";

/** Read the weights file as `{ weights, appliedRounds }`. A missing file gives empty weights and no rounds. */
export function readWeightsFile(file = weightsFilePath()) {
  if (!fs.existsSync(file)) return { weights: {}, appliedRounds: [] };
  const saved = JSON.parse(fs.readFileSync(file, "utf8")) ?? {};
  if (saved.weights && typeof saved.weights === "object") {
    return { weights: saved.weights, appliedRounds: Array.isArray(saved.appliedRounds) ? saved.appliedRounds.map(Number) : [] };
  }
  return { weights: saved, appliedRounds: [] }; // old plain-object format
}

/** Learned weights, with any missing signal falling back to DEFAULT_WEIGHTS. */
export function loadWeights(file = weightsFilePath()) {
  return { ...DEFAULT_WEIGHTS, ...readWeightsFile(file).weights };
}

/**
 * Close `round`: lower weights from that round's overturned appeals, once. If `round` is already in
 * `appliedRounds` nothing changes and `changes` is []. Saves `{ weights, appliedRounds }` to `file`.
 * @returns {{weights:Record<string,number>, changes:object[], skipped:boolean, appliedRounds:number[]}}
 */
export function learnFromAppeals({ file = weightsFilePath(), round, appeals, scored, options = {} }) {
  const saved = readWeightsFile(file);
  const current = { ...DEFAULT_WEIGHTS, ...saved.weights };
  const r = Number(round);
  if (saved.appliedRounds.includes(r)) return { weights: current, changes: [], skipped: true, appliedRounds: saved.appliedRounds };
  const learned = adjustWeights(current, appeals, scored, { ...options, round: r });
  const appliedRounds = [...saved.appliedRounds, r].sort((a, b) => a - b);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ weights: learned.weights, appliedRounds }, null, 2));
  return { weights: learned.weights, changes: learned.changes, skipped: false, appliedRounds };
}
