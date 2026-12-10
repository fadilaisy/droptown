import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { createCourier, matchesRound } from "../src/courier-core.js";
import { createCourierApp } from "../src/courier-app.js";
import { createCityStore } from "../src/city-store.js";
import { createAppealStore, appealTypedData } from "../src/appeals.js";
import { createReviewStore } from "../src/review.js";
import { campaignOf, caseViewTypedData, mayorViewTypedData } from "../src/privacy.js";
import { claimsFromEntries } from "../src/claims-publish.js";

const now = () => Math.floor(Date.now() / 1000);
const KEY = (n) => "0x" + n.toString(16).padStart(64, "0");
const courierAccount = privateKeyToAccount(KEY(0xc0));
const flagged = privateKeyToAccount(KEY(0xf1));
const stranger = privateKeyToAccount(KEY(0x57));
const mayor = privateKeyToAccount(KEY(0x3a));
const vault = "0x" + "ab".repeat(20);
const campaign = campaignOf({ chainId: 44005, vault });
const nonce = (n) => "0x" + n.toString(16).padStart(64, "0");
const ROOT1 = "0x" + "11".repeat(32);
const ROOT2 = "0x" + "22".repeat(32);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "courier-http-"));
const claimsFile = path.join(dir, "claims.json");
const reportFile = path.join(dir, "scout-report.json");
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const claimsFor = (root, address) => ({ root, total: "100000", claims: { [address.toLowerCase()]: { amount: "100000", proof: [] } } });
const reportFor = (round, extra = {}) => ({ round, publishedAt: now() - 60, sybil: [], review: [], clean: [], ...extra });

let server, base, chain, app;
const chainState = () => ({
  round: 1n, root: ROOT1, paused: false, cap: 1_000_000n, spent: 0n, perClaimCap: 100_000n,
  expiry: BigInt(now() + 10_000), claimed: false,
});
const publicClient = {
  async getChainId() { return 44005; },
  async readContract({ functionName }) {
    if (functionName === "currentRound") return chain.round;
    if (functionName === "couriers") return [chain.cap, chain.spent, chain.perClaimCap, chain.expiry];
    if (functionName === "paused") return chain.paused;
    if (functionName === "rounds") return [chain.root, 100_000n, 0n, 0n];
    if (functionName === "hasClaimed") return chain.claimed;
    throw new Error(`unexpected read ${functionName}`);
  },
};
const walletClient = { account: courierAccount, async writeContract() { throw new Error("relay must not write in these tests"); } };

async function req(method, p, body) {
  const res = await fetch(base + p, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}
const get = (p) => req("GET", p);
const post = (p, body) => req("POST", p, body);

beforeAll(async () => {
  chain = chainState();
  writeJson(claimsFile, claimsFor(ROOT1, flagged.address));
  writeJson(reportFile, reportFor(1));
  const courier = createCourier({ publicClient, walletClient, vault, claims: () => JSON.parse(fs.readFileSync(claimsFile, "utf8")) });
  app = createCourierApp({
    courier,
    loadClaims: () => JSON.parse(fs.readFileSync(claimsFile, "utf8")),
    loadReport: () => JSON.parse(fs.readFileSync(reportFile, "utf8")),
    appeals: createAppealStore(null),
    reviews: createReviewStore(null),
    mayors: async () => [mayor.address],
    ctx: { chainId: 44005, vault, campaign },
    cityFeed: { refresh: async () => {}, events: () => [], head: () => 0n },
    cityStore: createCityStore({ campaignId: campaign }),
    saveClaims: (file) => writeJson(claimsFile, file),
    limits: { read: 10000, write: 10000 },
  });
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("claim list, quote, relay and city use the same on-chain root", () => {
  it("matches the file root against the open round's root", () => {
    expect(matchesRound({ root: ROOT1 }, { root: ROOT1 })).toBe(true);
    expect(matchesRound({ root: ROOT1 }, { root: ROOT2 })).toBe(false);
    expect(matchesRound({ root: ROOT1 }, { root: null })).toBe(false);
    expect(matchesRound(null, { root: ROOT1 })).toBe(false);
  });

  it("quotes and shows 'eligible' only when the file is the open round's list", async () => {
    writeJson(claimsFile, claimsFor(ROOT1, flagged.address));
    chain = { ...chainState() };
    expect(await get(`/quote/${flagged.address}`)).toMatchObject({ status: 200, body: { eligible: true, round: "1" } });
    const city = await get("/city");
    expect(city.status).toBe(200);
    expect(city.body.claimListCurrent).toBe(true);
    expect(city.body.wallets.find((w) => w.address === flagged.address.toLowerCase())?.status).toBe("eligible");
  });

  it("refuses to quote or relay and stops saying 'Can claim' when the file is stale", async () => {
    chain = { ...chainState(), root: ROOT2, round: 2n }; // round 2 opened with a new root; file still says round 1
    const quote = await get(`/quote/${flagged.address}`);
    expect(quote.status).toBe(503);
    const relay = await post("/relay", { account: flagged.address, deadline: now() + 300, signature: "0x00" });
    expect(relay.status).toBe(503);
    const city = await get("/city");
    expect(city.body.claimListCurrent).toBe(false);
    expect(city.body.totals.eligible).toBe(0);
    expect(city.body.wallets.some((w) => w.status === "eligible")).toBe(false);
    expect(city.body.wallets.find((w) => w.address === flagged.address.toLowerCase())).toBeUndefined();
  });

  it("follows a replaced file without a restart", async () => {
    writeJson(claimsFile, claimsFor(ROOT2, flagged.address));
    expect(await get(`/quote/${flagged.address}`)).toMatchObject({ status: 200, body: { eligible: true, round: "2" } });
    expect((await get("/city")).body.claimListCurrent).toBe(true);
    writeJson(claimsFile, claimsFor(ROOT1, flagged.address));
    chain = chainState();
  });
});

describe("public endpoints do not reveal Scout flags", () => {
  it("returns the same body for a flagged wallet and a stranger", async () => {
    chain = chainState();
    writeJson(reportFile, reportFor(1, { sybil: [{ address: flagged.address, reason: "Funded by 0xbb with 7 others", flaggedAt: now() - 60 }] }));
    const a = await get(`/scout/${flagged.address}`);
    const b = await get(`/scout/${stranger.address}`);
    expect(a.body).toEqual(b.body);
    expect(a.body).toEqual({ round: 1, status: "not eligible this round" });
    expect(JSON.stringify(a.body)).not.toMatch(/appeal|window|reason|flag|score|sybil/i);
  });

  it("keeps a flagged wallet out of the public city even when it has appealed", async () => {
    const deadline = now() + 300;
    const reason = "This is my only wallet, please check again.";
    const signature = await flagged.signTypedData(appealTypedData({ wallet: flagged.address, round: 1, reason, deadline }));
    const sent = await post("/appeal", { wallet: flagged.address, round: 1, reason, deadline, signature });
    expect(sent.status).toBe(200);
    const public1 = await get(`/scout/${flagged.address}`);
    expect(public1.body).toEqual({ round: 1, status: "not eligible this round" });
    const city = await get("/city");
    expect(JSON.stringify(city.body)).not.toContain(flagged.address.toLowerCase());
    expect(JSON.stringify(city.body)).not.toMatch(/Funded by|appealStatus|canAppeal/);
  });
});

describe("private case view: bound to vault, campaign and round, usable once", () => {
  const ctx = { chainId: 44005, vault, campaign };
  const signed = async (account, n, over = {}) => {
    const round = chain.round === 1n ? 1 : Number(chain.round);
    const deadline = over.deadline ?? now() + 300;
    const msg = { ctx, wallet: account.address, round: over.round ?? round, nonce: nonce(n), deadline };
    const signature = await account.signTypedData(caseViewTypedData(msg));
    return { wallet: account.address, campaign, round: msg.round, nonce: nonce(n), deadline, signature };
  };

  it("shows the reason, appeal right and appeal only to the signed wallet", async () => {
    chain = chainState();
    const body = await signed(flagged, 100);
    const view = await post("/case", body);
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({ wallet: flagged.address.toLowerCase(), restricted: true, reason: /Funded by/, canAppeal: false, appealStatus: "open" });
    const again = await post("/case", body);
    expect(again.status).toBe(409); // one signature, one view
  });

  it("rejects another wallet's signature, another round, another campaign and another vault", async () => {
    const good = await signed(flagged, 101);
    const forged = { ...good, signature: await stranger.signTypedData(caseViewTypedData({ ctx, wallet: flagged.address, round: 1, nonce: nonce(102), deadline: good.deadline })) };
    expect((await post("/case", forged)).status).toBe(401);
    expect((await post("/case", await signed(flagged, 103, { round: 2 }))).status).toBe(409);
    expect((await post("/case", { ...(await signed(flagged, 104)), campaign: "aevum-44005:0x" + "cd".repeat(20) })).status).toBe(400);
    const otherCtx = { chainId: 44005, vault: "0x" + "cd".repeat(20), campaign: campaignOf({ chainId: 44005, vault: "0x" + "cd".repeat(20) }) };
    const otherSig = await flagged.signTypedData(caseViewTypedData({ ctx: otherCtx, wallet: flagged.address, round: 1, nonce: nonce(105), deadline: now() + 300 }));
    expect((await post("/case", { wallet: flagged.address, campaign, round: 1, nonce: nonce(105), deadline: now() + 300, signature: otherSig })).status).toBe(401);
  });

  it("shows Mayor cases only to a Mayor, signed for this vault and round", async () => {
    const deadline = now() + 300;
    const bodyFor = async (account, n, c = ctx) => {
      const signature = await account.signTypedData(mayorViewTypedData({ ctx: c, mayor: account.address, round: 1, nonce: nonce(n), deadline }));
      return { mayor: account.address, campaign: c.campaign, round: 1, nonce: nonce(n), deadline, signature };
    };
    expect((await post("/mayor/cases", await bodyFor(mayor, 110))).status).toBe(200);
    expect((await post("/mayor/cases", await bodyFor(stranger, 111))).status).toBe(403);
    const otherCtx = { chainId: 44005, vault: "0x" + "cd".repeat(20), campaign: campaignOf({ chainId: 44005, vault: "0x" + "cd".repeat(20) }) };
    expect((await post("/mayor/cases", await bodyFor(mayor, 112, otherCtx))).status).toBe(400);
  });
});

describe("Scout report must belong to the open round", () => {
  it("does not use an old report to restrict or grant an appeal", async () => {
    chain = chainState();
    writeJson(reportFile, reportFor(2, { sybil: [{ address: flagged.address, reason: "old report", flaggedAt: now() - 60 }] }));
    // The report is for another round, so it neither restricts this wallet nor grants an appeal.
    const publicView = await get(`/scout/${flagged.address}`);
    expect(publicView.body).toEqual({ round: 1, status: "eligible" });
    const deadline = now() + 300;
    const signature = await flagged.signTypedData(caseViewTypedData({ ctx: { chainId: 44005, vault, campaign }, wallet: flagged.address, round: 1, nonce: nonce(120), deadline }));
    const view = await post("/case", { wallet: flagged.address, campaign, round: 1, nonce: nonce(120), deadline, signature });
    expect(view.body).toMatchObject({ restricted: false, reason: null, canAppeal: false, pending: /not published/ });
    const reason = "Please review this wallet again.";
    const appealSig = await flagged.signTypedData(appealTypedData({ wallet: flagged.address, round: 1, reason, deadline }));
    expect((await post("/appeal", { wallet: flagged.address, round: 1, reason, deadline, signature: appealSig })).status).toBe(409);
    expect((await get("/review")).body.waiting).toBe(0);
  });

  it("re-reads a newly published report without a restart", async () => {
    writeJson(reportFile, reportFor(1, { sybil: [{ address: stranger.address, reason: "new report", flaggedAt: now() - 10 }] }));
    const deadline = now() + 300;
    const signature = await stranger.signTypedData(caseViewTypedData({ ctx: { chainId: 44005, vault, campaign }, wallet: stranger.address, round: 1, nonce: nonce(121), deadline }));
    const view = await post("/case", { wallet: stranger.address, campaign, round: 1, nonce: nonce(121), deadline, signature });
    expect(view.body).toMatchObject({ restricted: true, reason: "new report", canAppeal: true });
  });
});

describe("organizer publishes the claim list from the browser (POST /claims)", () => {
  const a = privateKeyToAccount(KEY(0xa1)).address;
  const b = privateKeyToAccount(KEY(0xb2)).address;
  const entries = [{ address: a, amount: "100000" }, { address: b, amount: "250000" }];
  const root = claimsFromEntries(entries).root;

  it("refuses a list whose root is not the open round's on-chain root, and keeps the old file", async () => {
    writeJson(claimsFile, claimsFor(ROOT1, flagged.address));
    chain = { ...chainState(), root: ROOT1 };
    const r = await post("/claims", { entries });
    expect(r.status).toBe(409);
    expect(JSON.parse(fs.readFileSync(claimsFile, "utf8")).root).toBe(ROOT1);
  });

  it("keeps a list that rebuilds to the on-chain root, then quote works for it with no restart", async () => {
    chain = { ...chainState(), round: 2n, root };
    const r = await post("/claims", { entries });
    expect(r).toMatchObject({ status: 200, body: { root, total: "350000", wallets: 2 } });
    const saved = JSON.parse(fs.readFileSync(claimsFile, "utf8"));
    expect(saved.claims[b.toLowerCase()].proof.length).toBeGreaterThan(0); // proofs built by the Courier
    expect(await get("/quote/" + b)).toMatchObject({ status: 200, body: { eligible: true, amount: "250000", round: "2" } });
  });

  it("ignores proofs or roots sent by the browser and rejects bad entries", async () => {
    chain = { ...chainState(), round: 2n, root };
    expect((await post("/claims", { entries: [] })).status).toBe(400);
    expect((await post("/claims", { entries: [{ address: "0x12", amount: "1" }] })).status).toBe(400);
    expect((await post("/claims", { entries: [{ address: a, amount: "-5" }] })).status).toBe(400);
    expect((await post("/claims", { entries: [entries[0], entries[0]] })).status).toBe(400);
    const forged = await post("/claims", { entries: [{ address: a, amount: "999999999" }], root });
    expect(forged.status).toBe(409);
  });
});
