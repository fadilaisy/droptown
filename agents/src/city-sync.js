// Record a round's eligibility only when the claim list on disk is the one the chain opened
// (code review finding 3). The Courier used to freeze whatever claims.json it loaded at start
// as the list for the current on-chain round, so after the Mayors opened round N+1 with a new
// root, round N's list could be frozen as round N+1 for good.
const lc = (a) => String(a).toLowerCase();

/**
 * @param {ReturnType<import("./city-store.js").createCityStore>} store
 * @param {{round:number, claims:{root?:string, claims?:Record<string,{amount:string,status?:string}>}}} p
 */
export function syncEligibility(store, { round, claims }) {
  if (!(round > 0)) return { recorded: false, reason: "no round is open" };
  if (store.eligibility(round)) return { recorded: true, already: true };
  const open = store.events().filter((e) => e.type === "round-open" && e.roundId === round).at(-1);
  if (!open) return { recorded: false, reason: "round-open event not seen yet" };
  const root = open.payload?.root;
  if (!claims?.root || !root || lc(claims.root) !== lc(root)) return { recorded: false, reason: "claim list root does not match the round's on-chain root" };
  store.recordEligibility(round, Object.entries(claims.claims ?? {}).map(([address, v]) => ({ address, amount: v.amount, status: v.status })));
  return { recorded: true };
}