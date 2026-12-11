// P0 browser check (runs in CI): the city and claim screens against a stub Courier.
// The stub serves output of the REAL backend code (agents/src: city-store, evolution, city,
// privacy) over fixture events. No chain, no keys, no real transactions: the fixture tx hashes
// are made up, and this test says nothing about the testnet.
//   (web) NEXT_PUBLIC_COURIER_URL=http://localhost:8799 next build && next start -p 3000 &
//   node e2e/p0.e2e.mjs
import http from "node:http";
import { createRequire } from "node:module";
import { createCityStore } from "../../agents/src/city-store.js";
import { evolve, appealCases } from "../../agents/src/evolution.js";
import { buildSnapshot } from "../../agents/src/city.js";
import { publicCitySnapshot, publicScoutView, privateCaseView } from "../../agents/src/privacy.js";
import { scoutIndex } from "../../agents/src/scout-state.js";

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH)); }

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const PORT = Number(process.env.STUB_PORT ?? 8799);
const SHOTS = process.env.SHOTS ?? "e2e/shots";
const ok = (cond, msg) => { if (!cond) throw new Error("FAIL: " + msg); console.log("ok -", msg); };

const W = (ch) => "0x" + ch.repeat(40);
const A = W("a"), B = W("b"), C = W("c"), D = W("d");
const COURIER = W("1");
const tx = (n) => "0x" + String(n).padStart(64, "0");
const now = Math.floor(Date.now() / 1000);
const REASON = "Funded by the same address as 7 other claimants";

// Two recorded rounds. A claims in both; B only in round 1; C is restricted in round 2; D is new in round 2.
const store = createCityStore({ campaignId: "e2e" });
const round1 = () => {
  store.appendEvents([
    { kind: "factory-refill", from: W("f"), amount: "400000", block: 1, log: 0, tx: tx(1), time: now - 9000 },
    { kind: "courier-set", courier: COURIER, cap: "5000000", perClaimCap: "100000", expiry: now + 86400, block: 2, log: 0, tx: tx(2), time: now - 8900 },
    { kind: "round-open", round: 1, root: "0xr1", total: "300000", block: 3, log: 0, tx: tx(3), time: now - 8800 },
  ]);
  store.recordEligibility(1, [{ address: A }, { address: B }, { address: C }]);
  store.appendEvents([
    { kind: "courier-delivery", round: 1, account: A, amount: "100000", relayer: COURIER, block: 4, log: 0, tx: tx(4), time: now - 8000 },
    { kind: "courier-delivery", round: 1, account: B, amount: "100000", relayer: COURIER, block: 5, log: 0, tx: tx(5), time: now - 7900 },
  ]);
};
const round2 = () => {
  store.appendEvents([{ kind: "round-open", round: 2, root: "0xr2", total: "300000", block: 10, log: 0, tx: tx(10), time: now - 3000 }]);
  store.recordEligibility(2, [{ address: A }, { address: B }, { address: D }]);
  store.appendEvents([{ kind: "courier-delivery", round: 2, account: A, amount: "100000", relayer: COURIER, block: 11, log: 0, tx: tx(11), time: now - 100 }]);
};
round1();
let round = 1;
const report = () => ({ sybil: round === 2 ? [{ address: C, reason: REASON, flaggedAt: now - 2000 }] : [], review: [] });

function cityNow() {
  const s = store.snapshot();
  const events = s.events.map((e) => ({ kind: e.type, round: e.roundId ?? undefined, account: e.wallet ?? undefined, tx: e.evidenceRef, block: e.block, time: e.timestamp, ...e.payload }));
  const elig = store.eligibility(round);
  const claims = { claims: Object.fromEntries(elig.rows.map((r) => [r.wallet, { amount: "100000" }])) };
  const state = { round: BigInt(round), cap: 5_000_000n, spent: 300_000n, perClaimCap: 100_000n, expiry: BigInt(now + 86400), roundDeadline: BigInt(now + 86400), paused: false };
  const snap = buildSnapshot({ events, claims, scout: { sybil: report().sybil, summary: "farm of 8" }, state, courier: COURIER, vault: W("e"), explorer: "https://explorer-test.qday.info", head: 12n });
  const index = new Map(store.properties().map((p, i) => [p.wallet, i]));
  snap.wallets = snap.wallets.map((w) => (index.has(w.address) ? { ...w, propertyIndex: index.get(w.address) } : w));
  return publicCitySnapshot(snap);
}

const stub = http.createServer(async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" }); res.end(JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v))); };
  if (req.method === "OPTIONS") return send(204, {});
  const url = new URL(req.url, "http://x");
  const scout = scoutIndex(report(), { now: () => now });
  if (url.pathname === "/view-context") return send(200, { chainId: 44005, vault: W("e"), campaign: `aevum-44005:${W("e")}`, round });
  if (url.pathname === "/city") return send(200, cityNow());
  if (url.pathname === "/city/evolution") return send(200, { chainId: 44005, vault: W("e"), ...evolve({ mode: "live", events: store.events(), properties: store.properties(), eligibility: store.snapshot().eligibility, cases: appealCases([]) }) });
  if (url.pathname.startsWith("/scout/")) {
    const a = url.pathname.split("/")[2].toLowerCase();
    return send(200, publicScoutView({ address: a, round, scout, appeal: null, onList: Boolean(store.eligibility(round).rows.find((r) => r.wallet === a)) }));
  }
  if (url.pathname.startsWith("/quote/")) return send(200, { eligible: false });
  if (url.pathname === "/case" && req.method === "POST") {
    let body = ""; for await (const ch of req) body += ch;
    const { wallet, signature } = JSON.parse(body);
    if (!signature) return send(401, { error: "signature required" }); // real check: agents/test/review-findings.test.js
    return send(200, privateCaseView({ address: wallet, round, scout, appeal: null }));
  }
  send(404, { error: "not found" });
});
await new Promise((r) => stub.listen(PORT, r));

const wallet = (address) => `
  window.__signed = 0;
  window.ethereum = {
    request: async ({ method }) => {
      if (method === "eth_requestAccounts" || method === "eth_accounts") return ["${address}"];
      if (method === "eth_chainId") return "0xabe5";
      if (method === "eth_signTypedData_v4") { window.__signed++; return "0x" + "11".repeat(65); }
      throw new Error("unsupported " + method);
    },
    on() {}, removeListener() {},
  };`;

const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
try {
  // 1. Disconnected, desktop: city visible, growth from recorded events, neutral words, CTA.
  let ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  let p = await ctx.newPage();
  await p.goto(`${BASE}/city`);
  await p.getByTestId("city-progress").waitFor({ timeout: 20000 });
  ok(await p.getByTestId("city-mode").textContent() === "Live", "growth panel says Live");
  for (const s of ["foundation", "settlement", "delivery"]) ok((await p.getByTestId(`stage-${s}`).getAttribute("data-reached")) === "true", `stage ${s} reached from recorded events`);
  ok((await p.getByTestId("stage-next-round").getAttribute("data-reached")) === "false", "next-round not reached in round 1");
  ok(await p.getByTestId("eligibility-bar").getByRole("button", { name: "Check my eligibility" }).isVisible(), "persistent eligibility CTA without a wallet");
  ok((await p.getByTestId("delivery").count()) === 2, "both confirmed round 1 deliveries listed");
  await p.locator('#roads[data-layer="ground-roads"]').waitFor();
  ok(await p.locator("#landmark-labels text").count() === 3, "all physical landmarks named on map");
  ok(await p.locator("[data-flight]").count() === 0, "historical confirmations do not fly on initial load");
  await p.getByRole("button", { name: "Replay flight" }).first().click();
  const replayPath = p.locator("#air-routes [data-flight-path]");
  await replayPath.waitFor({ state: "attached" });
  ok((await replayPath.getAttribute("d")).startsWith("M190 284 C"), "explicit replay uses the elevated vault route");
  ok(await p.locator("#roads [data-pod]").count() === 0, "Courier never animates on ground roads");
  await replayPath.waitFor({ state: "detached", timeout: 6000 });
  await p.screenshot({ path: `${SHOTS}/p0-1-city-round1.png` });
  // If a previously live snapshot becomes stale, keep receipts visible without asking for a wallet.
  const cityRequest = `http://localhost:${PORT}/city`;
  const outage = route => route.fulfill({ status: 503, json: { error: "Courier unavailable" },
    headers: { "access-control-allow-origin": "*" } });
  await p.route(cityRequest, outage);
  await p.getByRole("alert").filter({ hasText: "Showing the last city snapshot" }).waitFor();
  ok(await p.getByTestId("delivery").count() === 2, "an outage keeps confirmed receipts visible");
  ok(await p.getByRole("button", { name: "Connect wallet" }).count() === 0, "an outage hides wallet prompts");
  ok(await p.getByRole("link", { name: "Claim", exact: true }).count() === 0, "an outage hides the claim entry");
  await p.unroute(cityRequest, outage);
  await p.getByRole("button", { name: "Refresh live status" }).click();
  await p.getByRole("button", { name: "Check my eligibility" }).waitFor();
  ok(true, "refresh restores the live claim entry after Courier recovers");
  await ctx.close();

  // 2. Connected as A: note A's window, move to round 2, A keeps the same window; D gets a new home.
  ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(wallet(A));
  p = await ctx.newPage();
  await p.goto(`${BASE}/city`);
  const pin = p.locator('[data-pin="you"]');
  await pin.waitFor({ state: "attached", timeout: 20000 });
  const before = await pin.getAttribute("transform");
  await p.getByTestId("lifetime-rewards").filter({hasText:"0.100000"}).waitFor();
  ok(await p.getByTestId("citizenship-level").textContent() === "Resident", "first confirmed round unlocks cosmetic level");
  await p.getByRole("button", {name:"Watch for new rewards"}).click();
  round2();
  round = 2;
  await p.getByTestId("stage-next-round").and(p.locator('[data-reached="true"]')).waitFor({ timeout: 15000 });
  const after = await pin.getAttribute("transform");
  await p.getByTestId("lifetime-rewards").filter({hasText:"0.200000"}).waitFor();
  await p.getByTestId("watch-notice").filter({hasText:"Round 2"}).waitFor();
  ok(await p.getByTestId("reward-inbox").getByText("Confirmed receipts (2)").count() === 1, "inbox retains confirmed receipts across rounds");
  ok(before === after, `returning wallet keeps its window across rounds (${after})`);
  ok(/1 new in round 2/.test(await p.getByTestId("growth-totals").textContent()), "new eligible wallet gets a new home");
  ok((await p.getByTestId("delivery").count()) === 1, "round 2 confirmed delivery listed");
  const body = await p.locator("body").innerText();
  ok(!/flagged|sybil|Scout's reason|farm of 8|Funded by/i.test(body), "no restriction reasons or labels in the public city");
  await p.screenshot({ path: `${SHOTS}/p0-2-city-round2.png` });
  await ctx.close();

  // 3. Phone: bottom sheet folds, the CTA stays reachable and nothing covers it.
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  p = await ctx.newPage();
  await p.goto(`${BASE}/city`);
  await p.getByTestId("eligibility-bar").waitFor({ timeout: 20000 });
  const cta = p.getByTestId("eligibility-bar").getByRole("button", { name: "Check my eligibility" });
  const box = await cta.boundingBox();
  ok(box && box.y + box.height <= 844, "eligibility CTA inside the phone viewport");
  const top = await p.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest("button")?.textContent, [box.x + box.width / 2, box.y + box.height / 2]);
  ok(top === "Check my eligibility", "nothing covers the eligibility CTA");
  const handle = p.locator(".sheet-handle");
  ok(await handle.isVisible(), "bottom sheet handle on phones");
  await handle.tap();
  ok((await handle.getAttribute("aria-expanded")) === "false", "bottom sheet folds");
  ok(await p.getByTestId("deliveries").isVisible(), "confirmed deliveries shown inline, no blocking overlay");
  await p.screenshot({ path: `${SHOTS}/p0-3-phone.png` });
  await ctx.close();

  // 4. Claim page, restricted wallet C: neutral public card; the reason only after the wallet signs.
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  await ctx.addInitScript(wallet(C));
  p = await ctx.newPage();
  await p.goto(`${BASE}/city`);
  await p.getByTestId("eligibility-bar").waitFor({ timeout: 20000 });
  await p.getByRole("link", { name: "Claim", exact: true }).click();
  const panel = p.getByTestId("claim-drawer");
  await panel.getByTestId("state-not-eligible").waitFor({ timeout: 20000 });
  ok(new URL(p.url()).pathname === "/city", "private claim flow stays in the city");
  ok(await p.getByRole("region", { name: "City map" }).count() === 1, "city remains mounted while claim panel is open");
  ok(!(await panel.innerText()).includes("Funded by"), "in-city panel does not expose case evidence before signing");
  await panel.getByTestId("show-case").click();
  await panel.getByTestId("case-details").waitFor();
  ok((await panel.getByTestId("scout-reason").textContent()).includes("Funded by"), "in-city appeal uses the signed private case");
  await panel.getByRole("button", { name: "Close claim panel" }).click();
  ok(!(await panel.isVisible()), "claim panel closes without navigation");
  await p.goto(`${BASE}/claim`);
  await p.getByTestId("state-not-eligible").waitFor({ timeout: 20000 });
  ok(/Not eligible this round/.test(await p.getByTestId("state-not-eligible").textContent()), "neutral public wording");
  ok(!(await p.locator("body").innerText()).includes("Funded by"), "reason hidden before signing");
  await p.getByTestId("show-case").click();
  await p.getByTestId("case-details").waitFor({ timeout: 10000 });
  ok((await p.getByTestId("scout-reason").textContent()).includes("Funded by"), "reason shown after the wallet's own signature");
  ok(await p.evaluate(() => window.__signed) === 1, "exactly one free signature requested");
  ok(await p.getByRole("button", { name: /Ask for a review/ }).isVisible(), "formal review available");
  await p.screenshot({ path: `${SHOTS}/p0-4-case.png` });
  await ctx.close();
  console.log("P0 browser checks passed");
} finally {
  await browser.close();
  stub.close();
}