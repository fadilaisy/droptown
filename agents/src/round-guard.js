// One question, asked in one place: do the claim list and the Scout report belong to the round the
// vault has open? The Courier, the city, appeals and Mayor review all use this answer, so they cannot
// disagree during a round change (review: claim list / eligibility / report drift across rounds).
const lc = (a) => String(a ?? "").toLowerCase();

/**
 * @param {{round:number, chainRoot?:string, claims?:{root?:string}, report?:{round?:number}, reportRound:(r:any)=>number}} p
 */
export function roundConsistency({ round, chainRoot, claims, report, reportRound }) {
  const claimsMatch = Boolean(chainRoot && claims?.root && lc(chainRoot) === lc(claims.root));
  const rr = report ? reportRound(report) : null;
  const reportMatch = rr !== null && Number(rr) === Number(round);
  const issues = [];
  if (!claimsMatch) issues.push("claim list root does not match the open round's on-chain root");
  if (!reportMatch) issues.push(`Scout report is for round ${rr ?? "none"}, the open round is ${round}`);
  return { round: Number(round), claimsMatch, reportMatch, reportRound: rr, issues };
}
