// Public vs private views of Scout, appeal and review data (code review finding 4).
// Public: neutral words, aggregate counts, chain facts. No reasons, scores, signals, signatures.
// Private: a wallet sees its own case after signing a free EIP-712 CaseView;
//          a Mayor sees review and appeal details after signing a MayorView. Mayors are read from the vault.
import { getAddress, verifyTypedData } from "viem";

// Private views are bound to ONE vault and campaign (EIP-712 domain verifyingContract + campaign string),
// to the open round, and carry a random nonce the server accepts once (review: cross-campaign replay).
export const MAX_VIEW_SECONDS = 600;
export const VIEW_VERSION = "2";
const NONCE_RE = /^0x[0-9a-fA-F]{64}$/;
export const caseViewTypes = {
  CaseView: [{ name: "wallet", type: "address" }, { name: "campaign", type: "string" }, { name: "round", type: "uint256" }, { name: "nonce", type: "bytes32" }, { name: "deadline", type: "uint256" }],
};
export const mayorViewTypes = {
  MayorView: [{ name: "mayor", type: "address" }, { name: "campaign", type: "string" }, { name: "round", type: "uint256" }, { name: "nonce", type: "bytes32" }, { name: "deadline", type: "uint256" }],
};
/** ctx = { chainId, vault, campaign }, published by the Courier at GET /view-context. */
export const viewDomain = ({ chainId, vault }) => ({ name: "DropCity Scout", version: VIEW_VERSION, chainId: Number(chainId), verifyingContract: getAddress(vault) });
export const campaignOf = ({ chainId, vault }) => `aevum-${Number(chainId)}:${String(vault).toLowerCase()}`;
export const caseViewTypedData = ({ ctx, wallet, round, nonce, deadline }) => ({
  domain: viewDomain(ctx), types: caseViewTypes, primaryType: "CaseView",
  message: { wallet: getAddress(wallet), campaign: ctx.campaign, round: BigInt(round), nonce, deadline: BigInt(deadline) },
});
export const mayorViewTypedData = ({ ctx, mayor, round, nonce, deadline }) => ({
  domain: viewDomain(ctx), types: mayorViewTypes, primaryType: "MayorView",
  message: { mayor: getAddress(mayor), campaign: ctx.campaign, round: BigInt(round), nonce, deadline: BigInt(deadline) },
});

const err = (status, message) => Object.assign(new Error(message), { status });
const lc = (a) => String(a).toLowerCase();
const nowS = () => Math.floor(Date.now() / 1000);

/** Remembers each (signer, nonce) until its deadline passes, so one signature opens one view once. */
export function createNonceStore({ max = 5000, initial = [] } = {}) {
  const seen = new Map(initial);
  return {
    use(key, deadline, now = nowS()) {
      for (const [k, d] of seen) if (d < now) seen.delete(k);
      if (seen.has(key)) throw err(409, "this signature was already used; sign again");
      if (seen.size >= max) throw err(429, "too many open views; try again shortly");
      seen.set(key, Number(deadline));
    },
    size: () => seen.size,
    entries: () => [...seen],
  };
}

function checkEnvelope({ deadline, round, nonce, campaign }, { ctx, round: open, now }) {
  const d = Number(deadline);
  if (!Number.isFinite(d) || d < now) throw err(401, "view signature expired");
  if (d > now + MAX_VIEW_SECONDS) throw err(400, `deadline must be within ${MAX_VIEW_SECONDS} s`);
  if (campaign !== undefined && campaign !== ctx.campaign) throw err(400, "signature is for another campaign");
  if (Number(round) !== Number(open)) throw err(409, "signature is for another round");
  if (!NONCE_RE.test(String(nonce ?? ""))) throw err(400, "nonce must be 32 random bytes (0x + 64 hex)");
}

/** The wallet itself, proven by signature. Returns the lower-case wallet. */
export async function verifyCaseView({ wallet, campaign, round, nonce, deadline, signature }, { ctx, round: open, nonces, now = nowS() }) {
  if (!wallet || !signature) throw err(401, "signature required");
  checkEnvelope({ deadline, round, nonce, campaign }, { ctx, round: open, now });
  let ok = false;
  try { ok = await verifyTypedData({ address: getAddress(wallet), ...caseViewTypedData({ ctx, wallet, round, nonce, deadline }), signature }); } catch { ok = false; }
  if (!ok) throw err(401, "bad signature");
  nonces.use(`case:${lc(wallet)}:${lc(nonce)}`, deadline, now);
  return lc(wallet);
}

/** One of the vault's Mayors, proven by signature. */
export async function verifyMayorView({ mayor, campaign, round, nonce, deadline, signature }, { ctx, round: open, nonces, mayors, now = nowS() }) {
  if (!mayor || !signature) throw err(401, "signature required");
  checkEnvelope({ deadline, round, nonce, campaign }, { ctx, round: open, now });
  if (!mayors.map(lc).includes(lc(mayor))) throw err(403, "only a Mayor can see case details");
  let ok = false;
  try { ok = await verifyTypedData({ address: getAddress(mayor), ...mayorViewTypedData({ ctx, mayor, round, nonce, deadline }), signature }); } catch { ok = false; }
  if (!ok) throw err(401, "bad Mayor signature");
  nonces.use(`mayor:${lc(mayor)}:${lc(nonce)}`, deadline, now);
  return lc(mayor);
}
/** Neutral public word for a city.js wallet status. */
export function publicStatus(status) {
  return { claimed: "claimed", waiting: "eligible", flagged: "not eligible this round", "off-list": "not eligible this round", review: "under review" }[status] ?? "not eligible this round";
}

/**
 * city.js snapshot without reasons, scores, bands or Scout's free-text summary.
 * Wallets that are not eligible are not listed at all: appearing in the list with
 * "not eligible" would itself tell an observer that Scout looked at that wallet.
 */
export function publicCitySnapshot(snap) {
  const { scoutSummary, ...rest } = snap;
  const t = snap.totals ?? {};
  return {
    ...rest,
    totals: { eligible: t.eligible, claimed: t.claimed, underReview: t.review, citizens: t.citizens, delivered: t.delivered, refilled: t.refilled, roundTotal: t.roundTotal },
    wallets: snap.wallets
      .filter((w) => w.status === "claimed" || w.status === "waiting" || w.status === "review")
      .map((w) => ({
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

/**
 * What anyone may learn about a wallet: eligible, or "not eligible this round". Nothing else.
 * canAppeal, appeal status and the window used to be here; each one is true only for a flagged
 * wallet, so they told a stranger who was flagged. They moved to the signed private view.
 */
export function publicScoutView({ address, round, scout, onList }) {
  const restricted = scout.flagged.has(lc(address));
  return { round, status: onList && !restricted ? "eligible" : "not eligible this round" };
}

/**
 * The wallet's own case after its signature. `reportCurrent` is false when the Scout report is for
 * another round than the open one: then no flag, reason or appeal right is shown from it.
 */
export function privateCaseView({ address, round, scout, appeal, reportCurrent = true, reportRound }) {
  const a = lc(address);
  const restricted = reportCurrent && scout.flagged.has(a);
  return {
    round,
    wallet: a,
    restricted,
    reason: restricted ? scout.flagged.get(a) : null,
    canAppeal: restricted && !appeal && scout.windowOpen(a),
    appealStatus: appeal ? appeal.status : null,
    appealWindowClosesAt: restricted ? scout.windowClosesAtFor(a) : null,
    appeal: appeal ? stripSignatures(appeal) : null,
    ...(reportCurrent ? {} : { reportRound: reportRound ?? null, pending: "Scout's report for this round is not published yet." }),
    note: "Scout's finding is a risk signal, not proof of wrongdoing. A won appeal applies from the next round.",
  };
}

export function stripSignatures({ signature, rulingSignature, ...rest }) {
  return rest;
}