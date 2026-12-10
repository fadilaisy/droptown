// Review band decisions ("30-59 review: Mayors decide").
// A wallet Scout scored 30-59 is off the list until a Mayor signs a ReviewDecision for it.
// One Mayor's signature is enough here, the same rule as appeal rulings. That is safe because the
// Merkle root still needs 2 of 3 Mayors on-chain before any round opens.
import fs from "node:fs";
import path from "node:path";
import { getAddress, verifyTypedData } from "viem";
import { scoutDomain } from "./appeals.js";

export const reviewTypes = {
  ReviewDecision: [
    { name: "wallet", type: "address" },
    { name: "round", type: "uint256" },
    { name: "decision", type: "string" },
    { name: "note", type: "string" },
  ],
};
export const reviewTypedData = (m) => ({ domain: scoutDomain, types: reviewTypes, primaryType: "ReviewDecision", message: { ...m, round: BigInt(m.round) } });

export const REVIEW_DECISIONS = ["approve", "reject"];
export const MAX_NOTE_LENGTH = 500;

/** Where decisions are stored. Override with REVIEW_FILE. */
export const reviewFilePath = () => process.env.REVIEW_FILE ?? "out/review.json";

const err = (status, message) => Object.assign(new Error(message), { status });
const lc = (a) => String(a).toLowerCase();

/** The round a Scout report is for. Reports from scout-cli and next-round-cli carry `round`; else ROUND, else 1. */
export const reportRound = (report) => Number(report?.round ?? process.env.ROUND ?? 1);

/** Same shape as the appeal store. Pass no file for an in-memory store (tests). */
export function createReviewStore(file, initial) {
  const load = () => (file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { decisions: [] });
  let data = initial ? { decisions: structuredClone(initial) } : load();
  const save = () => {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
  };
  return {
    all: () => data.decisions,
    find: (wallet, round) => data.decisions.find((d) => d.wallet === lc(wallet) && d.round === Number(round)),
    add(d) { data.decisions.push(d); save(); },
    reload() { data = load(); },
  };
}

/**
 * Record one Mayor's signed decision for a wallet in the review band.
 * @param {{wallet:string, round:number, decision:"approve"|"reject", note?:string, mayor:string, signature:`0x${string}`}} body
 * @param {object} ctx
 * @param {string[]} ctx.mayors  the 3 vault Mayors (vault.mayors(0..2))
 * @param {{address:string}[]} ctx.review  the report's `review` list: only these wallets can be decided
 * @param {number} [ctx.round]  the report's round. When set, a decision for another round is refused.
 */
export async function recordReviewDecision(store, { wallet, round, decision, note = "", mayor, signature }, { mayors, review, round: reportRoundNumber }) {
  if (!REVIEW_DECISIONS.includes(decision)) throw err(400, "decision must be approve or reject");
  if (typeof note !== "string" || note.length > MAX_NOTE_LENGTH) throw err(400, `note must be at most ${MAX_NOTE_LENGTH} characters`);
  if (decision === "reject" && note.trim().length === 0) throw err(400, "a rejection needs a note (it becomes the reason the wallet sees)");
  if (reportRoundNumber !== undefined && Number(round) !== Number(reportRoundNumber)) throw err(400, `this report is for round ${reportRoundNumber}`);
  const w = lc(wallet);
  if (!review.some((r) => lc(r.address) === w)) throw err(404, "this wallet is not in the review list");
  if (!mayors.map(lc).includes(lc(mayor))) throw err(403, "only a Mayor can decide a review");
  if (store.find(w, round)) throw err(409, "this wallet already has a decision for this round");
  const ok = await verifyTypedData({ address: getAddress(mayor), ...reviewTypedData({ wallet: getAddress(w), round, decision, note }), signature });
  if (!ok) throw err(401, "bad Mayor signature");
  const record = { wallet: w, round: Number(round), decision, note, decidedBy: lc(mayor), decidedAt: new Date().toISOString(), signature };
  store.add(record);
  return record;
}

/**
 * Apply Mayor decisions to a Scout report. Pure: returns a new report.
 *  - approve: the wallet moves from `review` into `clean` (the list merkle-cli reads).
 *  - reject:  the wallet moves into `sybil` with reason "Mayor rejected after review: <note>", so it can appeal.
 *  - no decision: the wallet stays in `review`, off the list.
 * Only decisions for this report's round and for wallets still in `review` are used, so applying twice changes nothing.
 */
export function applyReviewDecisions(report, decisions) {
  const round = reportRound(report);
  const byWallet = new Map((decisions ?? []).filter((d) => Number(d.round) === round).map((d) => [lc(d.wallet), d]));
  const clean = [...(report.clean ?? [])];
  const sybil = [...(report.sybil ?? [])];
  const review = [];
  const log = [];
  for (const entry of report.review ?? []) {
    const d = byWallet.get(lc(entry.address));
    if (!d) {
      review.push(entry);
    } else if (d.decision === "approve") {
      const { score, signals, reason, ...rest } = entry;
      clean.push({ ...rest, address: lc(entry.address), status: "reviewed" });
      log.push({ wallet: lc(entry.address), decision: "approve", note: d.note, decidedBy: d.decidedBy, decidedAt: d.decidedAt });
    } else {
      sybil.push({
        ...entry,
        address: lc(entry.address),
        reason: `Mayor rejected after review: ${d.note}`,
        scoutReason: entry.reason,
        flaggedAt: Math.floor(Date.parse(d.decidedAt) / 1000), // the appeal window for this flag starts now
        since: "Mayor review",
      });
      log.push({ wallet: lc(entry.address), decision: "reject", note: d.note, decidedBy: d.decidedBy, decidedAt: d.decidedAt });
    }
  }
  return { ...report, clean, sybil, review, reviewLog: [...(report.reviewLog ?? []), ...log] };
}
