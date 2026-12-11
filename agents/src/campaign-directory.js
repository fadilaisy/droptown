// Public campaign cards are derived only from the configured vault and current
// on-chain round. No roster, risk data, credentials, or invented future dates.
export function campaignDirectory({ctx, state, claimsCurrent, now = Math.floor(Date.now()/1000)}) {
  if (!ctx?.vault || Number(state.round) < 1) return {chainId:44005,campaigns:[]};
  const roundDeadline = Number(state.roundDeadline ?? 0) || null;
  const closed = roundDeadline !== null && now > roundDeadline;
  const exhausted = BigInt(state.cap ?? 0) <= BigInt(state.spent ?? 0);
  const status = closed ? "closed" : state.paused || !claimsCurrent || Number(state.expiry ?? 0) <= now || exhausted ? "unavailable" : "open";
  return {chainId:44005,campaigns:[{vault:ctx.vault,round:Number(state.round),roundDeadline,status,token:"tUSD8",gasless:status==="open"}]};
}
