// Scout's flag list, derived from the report each time it is needed (code review finding 5).
// courier.js used to read the report once at start, while /review and /city re-read it, so a
// wallet rejected after review could not appeal until a restart. One function now feeds all.
import { APPEAL_WINDOW_SECONDS } from "./appeals.js";

const lc = (a) => String(a).toLowerCase();

/**
 * @param {{sybil?:{address:string,reason:string,flaggedAt?:number}[], publishedAt?:number, generatedAt?:string, round?:number}} report
 */
export function scoutIndex(report, { now = () => Math.floor(Date.now() / 1000), windowSeconds = APPEAL_WINDOW_SECONDS } = {}) {
  const sybil = report?.sybil ?? [];
  const publishedAt = report?.publishedAt ?? (report?.generatedAt ? Math.floor(Date.parse(report.generatedAt) / 1000) : undefined);
  const flagged = new Map(sybil.map((s) => [lc(s.address), s.reason]));
  const flaggedAtOf = new Map(sybil.filter((s) => s.flaggedAt != null).map((s) => [lc(s.address), Number(s.flaggedAt)]));
  const flaggedAtFor = (address) => flaggedAtOf.get(lc(address)) ?? publishedAt;
  const closesAt = (address) => {
    const t = flaggedAtFor(address);
    return t != null && Number.isFinite(Number(t)) ? Number(t) + windowSeconds : null;
  };
  return {
    flagged,
    flaggedAtFor,
    windowClosesAtFor: (address) => (closesAt(address) != null ? new Date(closesAt(address) * 1000).toISOString() : null),
    windowOpen: (address) => closesAt(address) != null && now() <= closesAt(address),
  };
}