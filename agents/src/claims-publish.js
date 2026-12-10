// Lets an organizer hand the Courier a claim list from the browser, with no shell and no key.
// The Courier rebuilds the Merkle tree itself and keeps the list only when its root is the root
// the vault opened the current round with. 2-of-3 Mayors approved that root on-chain, so no
// extra login is needed: a list that does not match is refused, and a match is the real list.
import { getAddress, isAddress } from "viem";
import { buildTree, toClaimsFile } from "./merkle.js";
import { matchesRound, httpError } from "./courier-core.js";

export const MAX_ENTRIES = 5000;

/** Checks the entries and builds the claim file. Proofs come from the Courier, never the browser. */
export function claimsFromEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) throw httpError(400, "entries must be a non-empty list");
  if (entries.length > MAX_ENTRIES) throw httpError(413, `at most ${MAX_ENTRIES} wallets per list`);
  const seen = new Set();
  const clean = entries.map((e, i) => {
    const a = String(e?.address ?? "");
    if (!isAddress(a, { strict: false })) throw httpError(400, `entry ${i + 1}: not a wallet address`);
    const amount = String(e?.amount ?? "");
    if (!/^[1-9][0-9]{0,30}$/.test(amount)) throw httpError(400, `entry ${i + 1}: amount must be a positive whole number of token units`);
    const address = getAddress(a.toLowerCase());
    if (seen.has(address)) throw httpError(400, `entry ${i + 1}: wallet listed twice`);
    seen.add(address);
    return { address, amount };
  });
  return toClaimsFile(buildTree(clean));
}

/** Accepts the list only when it is the open round's on-chain list. Returns the file to save. */
export function publishClaims(entries, state) {
  const file = claimsFromEntries(entries);
  if (!matchesRound(file, state)) {
    throw httpError(409, "this list's root is not the open round's root; open the round on-chain first, with this exact list");
  }
  return file;
}
