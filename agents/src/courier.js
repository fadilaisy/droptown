#!/usr/bin/env node
// HTTP Courier. Env: COURIER_KEY, VAULT, CLAIMS_FILE (default out/claims.json), PORT (default 8787)
//   GET  /quote/:address  -> typed data to sign
//   POST /relay           -> { account, deadline, signature } -> { hash }
//   GET  /health          -> courier caps + expiry
// Public (neutral words, no reasons, scores, signals or signatures):
//   GET  /scout/:address  -> status, canAppeal, appeal window     GET /scout/stats -> false-positive counter
//   GET  /appeals         -> aggregate appeal counts
//   GET  /review          -> how many wallets wait for review, how many are decided
//   GET  /city            -> city screen snapshot (stable propertyIndex per wallet)
//   GET  /city/evolution  -> live city from the durable store (CITY_STORE): stages, properties, deliveries
//   GET  /city/replay?round=N -> the city as it stood at the end of round N; read-only, from a copy
// Private (signed, free, EIP-712 in the "DropCity Scout" domain):
//   POST /case            -> { wallet, deadline, signature } CaseView -> that wallet's own reason and appeal
//   POST /mayor/cases     -> { mayor, deadline, signature } MayorView -> review list + appeals with details
// Writes:
//   POST /appeal          -> flagged wallet's signed appeal    POST /appeal/ruling -> a Mayor's signed ruling
//   POST /review/decision -> one Mayor's signed approve/reject for a review-band wallet
// Env VAULT_FROM_BLOCK: vault deploy block, so the feed does not scan the whole chain.
import http from "node:http";
import fs from "node:fs";
import { createWalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum, transport, publicClient as makePublic, requireChain, EXPLORER } from "./config.js";
import { createCourier } from "./courier-core.js";
import { vaultAbi } from "./vault.js";
import { createAppealStore, submitAppeal, resolveAppeal, scoutStats } from "./appeals.js";
import { createReviewStore, recordReviewDecision, reportRound, reviewFilePath } from "./review.js";
import { buildSnapshot, createCityFeed } from "./city.js";
import { createCityStore } from "./city-store.js";
import { evolve, appealCases } from "./evolution.js";
import { syncEligibility } from "./city-sync.js";
import { scoutIndex } from "./scout-state.js";
import { verifyCaseView, verifyMayorView, publicCitySnapshot, publicScoutView, privateCaseView, stripSignatures } from "./privacy.js";

const claimsFile = process.env.CLAIMS_FILE ?? "out/claims.json";
const loadClaims = () => JSON.parse(fs.readFileSync(claimsFile, "utf8"));
const claims = loadClaims(); // the Courier relays against the list it started with
const publicClient = makePublic();
requireChain(await publicClient.getChainId());
const walletClient = createWalletClient({ account: privateKeyToAccount(process.env.COURIER_KEY), chain: aevum, transport: transport() });
const c = createCourier({ publicClient, walletClient, vault: process.env.VAULT, claims });

// Scout accountability: the flag list is re-derived from the report on every use (SCOUT_REPORT).
const scoutFile = process.env.SCOUT_REPORT ?? "out/scout-report.json";
const loadReport = () => (fs.existsSync(scoutFile) ? JSON.parse(fs.readFileSync(scoutFile, "utf8")) : { sybil: [], review: [] });
const scoutNow = () => scoutIndex(loadReport());
const appeals = createAppealStore(process.env.APPEALS_FILE ?? "out/appeals.json");
const reviews = createReviewStore(reviewFilePath());
const mayors = () => Promise.all([0, 1, 2].map((i) => publicClient.readContract({ address: process.env.VAULT, abi: vaultAbi, functionName: "mayors", args: [BigInt(i)] })));
const currentRound = async () => Number((await c.state()).round);
const cityFeed = createCityFeed({ publicClient, vault: process.env.VAULT, fromBlock: BigInt(process.env.VAULT_FROM_BLOCK ?? 0) });
const cityStore = createCityStore({ campaignId: `aevum-44005:${String(process.env.VAULT).toLowerCase()}`, file: process.env.CITY_STORE ?? "out/city-store.json" });
let eligibilityNote = null;
async function syncCity() {
  await cityFeed.refresh();
  cityStore.appendEvents(cityFeed.events());
  const r = syncEligibility(cityStore, { round: await currentRound(), claims: loadClaims() });
  eligibilityNote = r.recorded ? null : r.reason;
}
const cityFacts = (s) => ({ events: s.events, properties: s.properties, eligibility: s.eligibility, cases: appealCases(appeals.all()) });

// Per-IP rate limit: writes (relay, appeal, signed views) 10 / minute, reads 120 / minute.
const hits = new Map();
function limited(ip, method) {
  const key = `${ip}:${method === "POST" ? "w" : "r"}`;
  const t = Date.now();
  const arr = (hits.get(key) ?? []).filter((x) => t - x < 60_000);
  arr.push(t);
  hits.set(key, arr);
  return arr.length > (method === "POST" ? 10 : 120);
}

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" });
  res.end(JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
};

http
  .createServer(async (req, res) => {
    if (req.method === "OPTIONS") return json(res, 204, {});
    if (limited(req.socket.remoteAddress, req.method)) return json(res, 429, { error: "slow down" });
    try {
      const url = new URL(req.url, "http://x");
      if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { courier: c.courier, ...(await c.state()) });
      if (req.method === "GET" && url.pathname.startsWith("/quote/")) return json(res, 200, await c.quote(url.pathname.split("/")[2]));
      const readBody = async () => {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 10_000) throw Object.assign(new Error("too large"), { status: 413 });
        }
        return JSON.parse(body);
      };
      if (req.method === "POST" && url.pathname === "/relay") return json(res, 200, await c.relay(await readBody()));
      if (req.method === "GET" && url.pathname === "/scout/stats") {
        const round = await currentRound();
        return json(res, 200, { round, ...scoutStats(appeals.all(), scoutNow().flagged.size, round) });
      }
      if (req.method === "GET" && url.pathname.startsWith("/scout/")) {
        const a = url.pathname.split("/")[2].toLowerCase();
        const round = await currentRound();
        return json(res, 200, publicScoutView({ address: a, round, scout: scoutNow(), appeal: appeals.find(a, round), onList: Boolean(loadClaims().claims?.[a]) }));
      }
      if (req.method === "POST" && url.pathname === "/case") {
        const wallet = await verifyCaseView(await readBody());
        const round = await currentRound();
        return json(res, 200, privateCaseView({ address: wallet, round, scout: scoutNow(), appeal: appeals.find(wallet, round) }));
      }
      if (req.method === "GET" && url.pathname === "/city") {
        await syncCity();
        const snap = buildSnapshot({
          events: cityFeed.events(), claims: loadClaims(), scout: loadReport(), state: await c.state(), courier: c.courier,
          vault: process.env.VAULT, explorer: EXPLORER, head: cityFeed.head(),
        });
        // Stable home per wallet: the property number from the durable store (0-based).
        const index = new Map(cityStore.properties().map((p, i) => [p.wallet, i]));
        snap.wallets = snap.wallets.map((w) => (index.has(w.address) ? { ...w, propertyIndex: index.get(w.address) } : w));
        return json(res, 200, publicCitySnapshot(snap));
      }
      if (req.method === "GET" && url.pathname === "/city/evolution") {
        await syncCity();
        const city = evolve({ mode: "live", ...cityFacts(cityStore.snapshot()) });
        return json(res, 200, { chainId: 44005, vault: process.env.VAULT, explorer: EXPLORER, eligibilityPending: eligibilityNote, ...city });
      }
      if (req.method === "GET" && url.pathname === "/city/replay") {
        const round = Number(url.searchParams.get("round"));
        if (!Number.isInteger(round) || round < 1) return json(res, 400, { error: "round must be a positive integer" });
        const recorded = cityStore.rounds();
        if (!recorded.includes(round)) return json(res, 404, { error: "no recorded history for this round", recorded });
        return json(res, 200, { chainId: 44005, explorer: EXPLORER, recorded, ...evolve({ mode: "replay", ...cityFacts(cityStore.snapshot()), uptoRound: round }) });
      }
      if (req.method === "GET" && url.pathname === "/appeals") {
        const round = await currentRound();
        return json(res, 200, { round, ...scoutStats(appeals.all(), scoutNow().flagged.size, round) });
      }
      if (req.method === "POST" && url.pathname === "/mayor/cases") {
        await verifyMayorView(await readBody(), { mayors: await mayors() });
        const report = loadReport();
        const round = reportRound(report);
        return json(res, 200, {
          round,
          review: (report.review ?? []).map((r) => ({ address: r.address, score: r.score, reason: r.reason, signals: r.signals, decision: reviews.find(r.address, round) ?? null })),
          appeals: appeals.all().map(stripSignatures),
        });
      }
      if (req.method === "POST" && url.pathname === "/appeal") {
        const body = await readBody();
        const scout = scoutNow();
        const a = await submitAppeal(appeals, body, { flagged: scout.flagged, flaggedAt: scout.flaggedAtFor(body.wallet) });
        return json(res, 200, stripSignatures(a));
      }
      if (req.method === "POST" && url.pathname === "/appeal/ruling") return json(res, 200, stripSignatures(await resolveAppeal(appeals, await readBody(), { mayors: await mayors() })));
      if (req.method === "GET" && url.pathname === "/review") {
        const report = loadReport(); // re-read so `review-cli apply` shows up without a restart
        const round = reportRound(report);
        const decided = (report.review ?? []).filter((r) => reviews.find(r.address, round)).length;
        return json(res, 200, { round, waiting: (report.review ?? []).length - decided, decided });
      }
      if (req.method === "POST" && url.pathname === "/review/decision") {
        const report = loadReport();
        return json(res, 200, await recordReviewDecision(reviews, await readBody(), { mayors: await mayors(), review: report.review ?? [], round: reportRound(report) }));
      }
      json(res, 404, { error: "not found" });
    } catch (e) {
      json(res, e.status ?? 500, { error: e.message });
    }
  })
  .listen(Number(process.env.PORT ?? 8787), () => console.log(`Courier ${c.courier} listening on :${process.env.PORT ?? 8787}`));