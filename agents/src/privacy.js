// Public vs private views of Scout, appeal and review data (code review finding 4).
// Public: neutral words, aggregate counts, chain facts. No reasons, scores, signals, signatures.
// Private: a wallet sees its own case after signing a free EIP-712 CaseView;
//          a Mayor sees review and appeal details after signing a MayorView. Mayors are read from the vault.
import { getAddress, verifyTypedData } from "viem";
import { scoutDomain } from "./appeals.js";

export const MAX_VIEW_SECONDS = 600;
export const caseViewTypes = { CaseView: [{ name: "wallet", type: "address" }, { name: "deadline", type: "uint256" }] };
export const mayorViewTypes = { MayorView: [{ name: "mayor", type: "address" }, { name: "deadline", type: "uint256" }] };
export const caseViewTypedData = ({ wallet, deadline }) => ({ domain: scoutDomain, types: caseViewTypes, primaryType: "CaseView", message: { wallet: getAddress(wallet), deadline: BigInt(deadline) } });
export const mayorViewTypedData = ({ mayor, deadline }) => ({ domain: scoutDomain, types: mayorViewTypes, primaryType: "MayorView", message: { mayor: getAddress(mayor), deadline: BigInt(deadline) } });

const err = (status, message) => Object.assign(new Error(message), { status });
const lc = (a) => String(a).toLowerCase();
const nowS = () => Math.floor(Date.now() / 1000);

function checkDeadline(deadline, now) {
  const d = Number(deadline);
  if (!Number.isFinite(d) || d < now) throw err(401, "view signature expired");
  if (d > now + MAX_VIEW_SECONDS) throw err(400, `deadline must be within ${MAX_VIEW_SECONDS} s`);
}

/** The wallet itself, proven by signature. Returns the lower-case wallet. */
export async function verifyCaseView({ wallet, deadline, signature }, { now = nowS() } = {}) {
  if (!wallet || !signature) throw err(401, "signature required");
  checkDeadline(deadline, now);
  const ok = await verifyTypedData({ address: getAddress(wallet), ...caseViewTypedData({ wallet, deadline }), signature });
  if (!ok) throw err(401, "bad signature");
  return lc(wallet);
}

/** One of the vault's Mayors, proven by signature. */
export async function verifyMayorView({ mayor, deadline, signature }, { mayors, now = nowS() }) {
  if (!mayor || !signature) throw err(401, "signature required");
  checkDeadline(deadline, now);
  if (!mayors.map(lc).includes(lc(mayor))) throw err(403, "only a Mayor can see case details");
  const ok = await verifyTypedData({ address: getAddress(mayor), ...mayorViewTypedData({ mayor, deadline }), signature });
  if (!ok) throw err(401, "bad Mayor signature");
  return lc(mayor);
}

/** Neutral public word for a city.js wallet status. */
export function publicStatus(status) {
  return { claimed: "claimed", waiting: "eligible", flagged: "not eligible this round", "off-list": "not eligible this round", review: "under review" }[status] ?? "not eligible this round";
}

/** city.js snapshot without reasons, scores, bands or Scout's free-text summary. */
export function publicCitySnapshot(snap) {
  const { scoutSummary, ...rest } = snap;
  const t = snap.totals ?? {};
  return {
    ...rest,
    totals: { wallets: t.wallets, eligible: t.eligible, claimed: t.claimed, underReview: t.review, citizens: t.citizens, delivered: t.delivered, refilled: t.refilled, roundTotal: t.roundTotal },
    wallets: snap.wallets.map((w) => ({
      address: w.address,
      status: publicStatus(w.status),
      citizen: w.citizen,
      amount: w.amount,
      claimTx: w.claimTx,
      relayer: w.relayer,
      ...(w.propertyIndex != null ? { propertyIndex: w.propertyIndex } : {}),
    })),
  };
}

/** What anyone may learn about a wallet: a neutral status and whether it can appeal, never why. */
export function publicScoutView({ address, round, scout, appeal, onList }) {
  const a = lc(address);
  const restricted = scout.flagged.has(a);
  return {
    round,
    status: restricted ? "not eligible this round" : onList ? "eligible" : "not eligible this round",
    canAppeal: restricted && !appeal && scout.windowOpen(a),
    appealStatus: appeal ? appeal.status : null,
    appealWindowClosesAt: restricted ? scout.windowClosesAtFor(a) : null,
  };
}

/** The wallet's own case: Scout's reason and its own appeal (without signatures). */
export function privateCaseView({ address, round, scout, appeal }) {
  const a = lc(address);
  return {
    round,
    wallet: a,
    restricted: scout.flagged.has(a),
    reason: scout.flagged.get(a) ?? null,
    appealWindowClosesAt: scout.flagged.has(a) ? scout.windowClosesAtFor(a) : null,
    appeal: appeal ? stripSignatures(appeal) : null,
    note: "Scout's finding is a risk signal, not proof of wrongdoing. A won appeal applies from the next round.",
  };
}

export function stripSignatures({ signature, rulingSignature, ...rest }) {
  return rest;
}