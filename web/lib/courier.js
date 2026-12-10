// Talks to the Courier relayer (agents/src/courier.js).
import { COURIER_URL } from "./aevum";

async function call(path, init) {
  const res = await fetch(`${COURIER_URL}${path}`, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(body.error ?? `Courier error ${res.status}`);
    e.status = res.status;
    throw e;
  }
  return body;
}

export const quote = (address) => call(`/quote/${address}`);

export const relay = (payload) =>
  call("/relay", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });

/** JSON turns bigints into strings; viem wants bigints back for uint256 fields. */
export function reviveTypedData(td) {
  const m = td.message;
  return {
    ...td,
    message: { ...m, round: BigInt(m.round), amount: BigInt(m.amount), deadline: BigInt(m.deadline) },
  };
}

// "Courier paused" state: keep the signature so it can be sent when the Courier is back.
const KEY = "dropcity:pending-claim";
export const savePending = (p) => localStorage.setItem(KEY, JSON.stringify(p));
export const loadPending = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "null");
  } catch {
    return null;
  }
};
export const clearPending = () => localStorage.removeItem(KEY);

// Scout accountability
// Public: "eligible" or "not eligible this round". Nothing else: appeal rights are private.
export const scoutInfo = (address) => call(`/scout/${address}`);
/** Private: the wallet's own case (Scout's reason, its appeal) after a free CaseView signature. */
export const caseView = (payload) =>
  call("/case", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
/** Which vault, campaign and round a private view is signed for. Read it fresh before every signature. */
export const viewContext = () => call("/view-context");
/** Same typed data as agents/src/privacy.js. Bound to one vault + campaign + round, with a one-time nonce. Signing is free. */
export const caseViewTypedData = ({ ctx, wallet, nonce, deadline }) => ({
  domain: { name: "DropCity Scout", version: "2", chainId: ctx.chainId, verifyingContract: ctx.vault },
  types: {
    CaseView: [
      { name: "wallet", type: "address" },
      { name: "campaign", type: "string" },
      { name: "round", type: "uint256" },
      { name: "nonce", type: "bytes32" },
      { name: "deadline", type: "uint256" },
    ],
  },
  primaryType: "CaseView",
  message: { wallet, campaign: ctx.campaign, round: BigInt(ctx.round), nonce, deadline: BigInt(deadline) },
});
export const newNonce = () => `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
export const scoutStats = () => call("/scout/stats");
export const sendAppeal = (payload) =>
  call("/appeal", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });

/** Same typed data as agents/src/appeals.js. Signing is free. */
export const appealTypedData = ({ wallet, round, reason, deadline }) => ({
  domain: { name: "DropCity Scout", version: "1", chainId: 44005 },
  types: {
    Appeal: [
      { name: "wallet", type: "address" },
      { name: "round", type: "uint256" },
      { name: "reason", type: "string" },
      { name: "deadline", type: "uint256" },
    ],
  },
  primaryType: "Appeal",
  message: { wallet, round: BigInt(round), reason, deadline: BigInt(deadline) },
});
