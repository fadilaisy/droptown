// Scout accountability: flagged wallets can appeal (free signature), a Mayor rules on it,
// and every overturned flag counts as a Scout false positive, shown publicly.
import fs from "node:fs";
import { getAddress, verifyTypedData } from "viem";

const domain = { name: "DropCity Scout", version: "1", chainId: 44005 };
/** EIP-712 domain shared by appeals, rulings and review decisions. */
export const scoutDomain = domain;
export const appealTypes = {
  Appeal: [
    { name: "wallet", type: "address" },
    { name: "round", type: "uint256" },
    { name: "reason", type: "string" },
    { name: "deadline", type: "uint256" },
  ],
};
export const rulingTypes = {
  Ruling: [
    { name: "wallet", type: "address" },
    { name: "round", type: "uint256" },
    { name: "decision", type: "string" },
    { name: "note", type: "string" },
  ],
};
export const appealTypedData = (m) => ({ domain, types: appealTypes, primaryType: "Appeal", message: { ...m, round: BigInt(m.round), deadline: BigInt(m.deadline) } });
export const rulingTypedData = (m) => ({ domain, types: rulingTypes, primaryType: "Ruling", message: { ...m, round: BigInt(m.round) } });

export const APPEAL_WINDOW_SECONDS = 10 * 24 * 3600;

const err = (status, message) => Object.assign(new Error(message), { status });

export function createAppealStore(file, initial) {
  const load = () => (file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { appeals: [] });
  let data = initial ? { appeals: structuredClone(initial) } : load();
  const save = () => file && fs.writeFileSync(file, JSON.stringify(data, null, 2));
  return {
    all: () => data.appeals,
    find: (wallet, round) => data.appeals.find((a) => a.wallet === wallet.toLowerCase() && a.round === Number(round)),
    add(a) { data.appeals.push(a); save(); },
    update(a, patch) { Object.assign(a, patch); save(); },
    reload() { data = load(); },
  };
}

/**
 * @param {Map<string,string>} flagged  wallet -> Scout reason, for this round
 */
export async function submitAppeal(store, { wallet, round, reason, deadline, signature }, { flagged, flaggedAt, windowSeconds = APPEAL_WINDOW_SECONDS, now = () => Math.floor(Date.now() / 1000) }) {
  const w = wallet.toLowerCase();
  if (!Number.isFinite(Number(flaggedAt)) || flaggedAt === null || flaggedAt === undefined) throw err(500, "flag publish time unknown");
  const closesAt = Number(flaggedAt) + windowSeconds;
  if (now() > closesAt) throw err(410, "appeal window closed (10 days after the flag was published)");
  if (!flagged.has(w)) throw err(400, "this wallet is not flagged by Scout");
  if (typeof reason !== "string" || reason.trim().length < 10 || reason.length > 500) throw err(400, "reason must be 10-500 characters");
  if (Number(deadline) < now()) throw err(400, "appeal signature expired");
  if (store.find(w, round)) throw err(409, "an appeal for this round already exists");
  const ok = await verifyTypedData({ address: getAddress(w), ...appealTypedData({ wallet: getAddress(w), round, reason, deadline }), signature });
  if (!ok) throw err(401, "bad signature");
  const appeal = { wallet: w, round: Number(round), reason: reason.trim(), scoutReason: flagged.get(w), status: "open", submittedAt: new Date(now() * 1000).toISOString(), windowClosesAt: new Date(closesAt * 1000).toISOString(), signature };
  store.add(appeal);
  return appeal;
}

/** A Mayor rules on an appeal. `mayors` comes from the vault (vault.mayors(0..2)). */
export async function resolveAppeal(store, { wallet, round, decision, note = "", mayor, signature }, { mayors }) {
  if (!["overturned", "upheld"].includes(decision)) throw err(400, "decision must be overturned or upheld");
  const a = store.find(wallet, round);
  if (!a) throw err(404, "no appeal for this wallet and round");
  if (a.status !== "open") throw err(409, `already ${a.status}`);
  if (!mayors.map((m) => m.toLowerCase()).includes(mayor.toLowerCase())) throw err(403, "only a Mayor can rule");
  const ok = await verifyTypedData({ address: getAddress(mayor), ...rulingTypedData({ wallet: getAddress(wallet), round, decision, note }), signature });
  if (!ok) throw err(401, "bad Mayor signature");
  store.update(a, { status: decision, note, ruledBy: mayor.toLowerCase(), ruledAt: new Date().toISOString(), rulingSignature: signature });
  return a;
}

/** Public accountability counter. */
export function scoutStats(appeals, flaggedCount, round) {
  const rs = appeals.filter((a) => round === undefined || a.round === Number(round));
  const overturned = rs.filter((a) => a.status === "overturned").length;
  return {
    flagged: flaggedCount,
    appealed: rs.length,
    open: rs.filter((a) => a.status === "open").length,
    upheld: rs.filter((a) => a.status === "upheld").length,
    overturned,
    falsePositiveRate: flaggedCount ? overturned / flaggedCount : 0,
  };
}
