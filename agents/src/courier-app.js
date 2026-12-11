// The Courier's HTTP surface as a factory, so the real routes can be tested over real HTTP with a fake chain.
// courier.js wires it to the chain and starts it. Every route reads ONE round view (roundConsistency) per request.
import { submitAppeal, resolveAppeal, scoutStats } from "./appeals.js";
import { recordReviewDecision, reportRound } from "./review.js";
import { buildSnapshot } from "./city.js";
import { evolve, appealCases } from "./evolution.js";
import { syncEligibility } from "./city-sync.js";
import { matchesRound } from "./courier-core.js";
import { scoutIndex } from "./scout-state.js";
import { roundConsistency } from "./round-guard.js";
import { publishClaims, MAX_ENTRIES } from "./claims-publish.js";
import { verifyCaseView, verifyMayorView, publicCitySnapshot, publicScoutView, privateCaseView, stripSignatures, createNonceStore } from "./privacy.js";

const EMPTY_REPORT = { sybil: [], review: [] };
const err = (status, message) => Object.assign(new Error(message), { status });

/**
 * @param {object} d
 * @param {ReturnType<import("./courier-core.js").createCourier>} d.courier   state(), quote(), relay(), courier
 * @param {() => any} d.loadClaims        reads the claim list from disk each call
 * @param {() => any} d.loadReport        reads the Scout report from disk each call
 * @param {ReturnType<typeof createAppealStore>} d.appeals
 * @param {any} d.reviews
 * @param {() => Promise<string[]>} d.mayors
 * @param {{chainId:number, vault:string, campaign:string}} d.ctx   what private views are signed for
 * @param {any} d.cityFeed @param {any} d.cityStore
 * @param {(file: any) => void} [d.saveClaims]  writes the claim list; without it POST /claims is off
 */
export function createCourierApp(d) {
  const { courier: c, loadClaims, loadReport, appeals, reviews, mayors, ctx, cityFeed, cityStore, explorer = "", saveClaims } = d;
  const nonces = d.nonces ?? createNonceStore();
  const limits = { read: 120, write: 10, ...(d.limits ?? {}) }; // per IP per minute
  const hits = d.hits ?? new Map();
  let eligibilityNote = null;

  function limited(ip, method) {
    const key = `${ip}:${method === "POST" ? "w" : "r"}`;
    const t = Date.now();
    const arr = (hits.get(key) ?? []).filter((x) => t - x < 60_000);
    if (arr.length >= (method === "POST" ? limits.write : limits.read)) return true;
    arr.push(t);
    hits.set(key, arr);
    return false;
  }

  /** One consistent view of the open round: chain state, claim list, Scout report. */
  async function openRound() {
    const s = await c.state();
    const round = Number(s.round);
    const claims = loadClaims();
    const report = loadReport();
    const g = roundConsistency({ round, chainRoot: s.root, claims, report, reportRound });
    return { s, round, claims, report, g, scout: scoutIndex(g.reportMatch ? report : EMPTY_REPORT) };
  }

  async function syncCity(o) {
    await cityFeed.refresh();
    cityStore.appendEvents(cityFeed.events());
    const r = syncEligibility(cityStore, { round: o.round, claims: o.claims });
    eligibilityNote = r.recorded ? null : r.reason;
  }
  // The appeal store is campaign-wide, like the city store. Replay filters by round and cut;
  // never point APPEALS_FILE at a different file for each round.
  const cityFacts = (s) => ({ events: s.events, properties: s.properties, eligibility: s.eligibility, cases: appealCases(appeals.all()) });

  const json = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" });
    res.end(JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  };

  async function readBody(req, max = 10_000) {
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > max) throw err(413, "too large");
    }
    try { return JSON.parse(body); } catch { throw err(400, "body must be JSON"); }
  }

  async function route(req, res, url) {
    const m = req.method;
    const p = url.pathname;
    if (m === "GET" && p === "/health") return json(res, 200, { courier: c.courier, ...(await c.state()) });
    if (m === "GET" && p === "/view-context") return json(res, 200, { ...ctx, round: Number((await c.state()).round) });
    if (m === "GET" && p.startsWith("/quote/")) return json(res, 200, await c.quote(p.split("/")[2]));
    if (m === "POST" && p === "/relay") return json(res, 200, await c.relay(await readBody(req)));
    // Organizer hands over the claim list from the browser. Kept only if it rebuilds to the open round's on-chain root.
    if (m === "POST" && p === "/claims") {
      if (!saveClaims) throw err(501, "this Courier does not accept claim lists over HTTP");
      const body = await readBody(req, MAX_ENTRIES * 120);
      const file = publishClaims(body.entries, await c.state());
      saveClaims(file);
      return json(res, 200, { root: file.root, total: file.total, wallets: Object.keys(file.claims).length });
    }

    if (m === "GET" && (p === "/scout/stats" || p === "/appeals")) {
      const o = await openRound();
      return json(res, 200, { round: o.round, ...scoutStats(appeals.all(), o.scout.flagged.size, o.round) });
    }
    if (m === "GET" && p.startsWith("/scout/")) {
      const o = await openRound();
      const a = p.split("/")[2].toLowerCase();
      return json(res, 200, publicScoutView({ address: a, round: o.round, scout: o.scout, onList: o.g.claimsMatch && Boolean(o.claims.claims?.[a]) }));
    }
    if (m === "POST" && p === "/case") {
      const o = await openRound();
      const wallet = await verifyCaseView(await readBody(req), { ctx, round: o.round, nonces });
      return json(res, 200, privateCaseView({ address: wallet, round: o.round, scout: o.scout, appeal: appeals.find(wallet, o.round), reportCurrent: o.g.reportMatch, reportRound: o.g.reportRound }));
    }
    if (m === "GET" && p === "/city") {
      const o = await openRound();
      await syncCity(o);
      // Same list, same on-chain root check as quote and relay: never show "Can claim" from a stale file.
      const claims = matchesRound(o.claims, o.s) ? o.claims : { claims: {} };
      const snap = buildSnapshot({
        events: cityFeed.events(), claims, scout: o.g.reportMatch ? o.report : EMPTY_REPORT,
        state: o.s, courier: c.courier, vault: ctx.vault, explorer, head: cityFeed.head(),
      });
      const index = new Map(cityStore.properties().map((x, i) => [x.wallet, i]));
      snap.wallets = snap.wallets.map((w) => (index.has(w.address) ? { ...w, propertyIndex: index.get(w.address) } : w));
      return json(res, 200, { ...publicCitySnapshot(snap), claimListCurrent: o.g.claimsMatch });
    }
    if (m === "GET" && p === "/city/evolution") {
      const o = await openRound();
      await syncCity(o);
      const city = evolve({ mode: "live", ...cityFacts(cityStore.snapshot()) });
      return json(res, 200, { chainId: ctx.chainId, vault: ctx.vault, explorer, claimListCurrent: o.g.claimsMatch, eligibilityPending: eligibilityNote, ...city });
    }
    if (m === "GET" && p === "/city/replay") {
      const round = Number(url.searchParams.get("round"));
      if (!Number.isInteger(round) || round < 1) return json(res, 400, { error: "round must be a positive integer" });
      const recorded = cityStore.rounds();
      if (!recorded.includes(round)) return json(res, 404, { error: "no recorded history for this round", recorded });
      return json(res, 200, { chainId: ctx.chainId, explorer, recorded, ...evolve({ mode: "replay", ...cityFacts(cityStore.snapshot()), uptoRound: round }) });
    }
    if (m === "POST" && p === "/mayor/cases") {
      const o = await openRound();
      await verifyMayorView(await readBody(req), { ctx, round: o.round, nonces, mayors: await mayors() });
      return json(res, 200, {
        round: o.round,
        reportRound: o.g.reportRound,
        reportCurrent: o.g.reportMatch,
        review: o.g.reportMatch ? (o.report.review ?? []).map((r) => ({ address: r.address, score: r.score, reason: r.reason, signals: r.signals, decision: reviews.find(r.address, o.round) ?? null })) : [],
        appeals: appeals.all().map(stripSignatures),
      });
    }
    if (m === "POST" && p === "/appeal") {
      const body = await readBody(req);
      const o = await openRound();
      if (Number(body.round) !== o.round) throw err(409, `appeals are for the open round (${o.round})`);
      if (!o.g.reportMatch) throw err(409, "Scout's report for the open round is not published yet");
      const a = await submitAppeal(appeals, body, { flagged: o.scout.flagged, flaggedAt: o.scout.flaggedAtFor(body.wallet) });
      return json(res, 200, stripSignatures(a));
    }
    if (m === "POST" && p === "/appeal/ruling") return json(res, 200, stripSignatures(await resolveAppeal(appeals, await readBody(req), { mayors: await mayors() })));
    if (m === "GET" && p === "/review") {
      const o = await openRound();
      const list = o.g.reportMatch ? o.report.review ?? [] : [];
      const decided = list.filter((r) => reviews.find(r.address, o.round)).length;
      return json(res, 200, { round: o.round, waiting: list.length - decided, decided });
    }
    if (m === "POST" && p === "/review/decision") {
      const o = await openRound();
      if (!o.g.reportMatch) throw err(409, "Scout's report for the open round is not published yet");
      return json(res, 200, await recordReviewDecision(reviews, await readBody(req), { mayors: await mayors(), review: o.report.review ?? [], round: o.round }));
    }
    json(res, 404, { error: "not found" });
  }

  return async function handler(req, res) {
    if (req.method === "OPTIONS") return json(res, 204, {});
    if (limited(req.socket.remoteAddress, req.method)) return json(res, 429, { error: "slow down" });
    try {
      await route(req, res, new URL(req.url, "http://x"));
    } catch (e) {
      json(res, e.status ?? 500, { error: e.message });
    }
  };
}
