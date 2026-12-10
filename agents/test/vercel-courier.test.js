import { describe, expect, it } from "vitest";
import { callCourier, courierPath } from "../src/web-http.js";
import { createCourierApp } from "../src/courier-app.js";
import { createAppealStore } from "../src/appeals.js";
import { createReviewStore } from "../src/review.js";
import { createCityStore } from "../src/city-store.js";
import { createNonceStore } from "../src/privacy.js";
import { createCityFeed } from "../src/city.js";
import { withCampaign } from "../src/vercel-db.js";

const get = (path) => new Request("https://courier.example" + path);
describe("Courier Vercel adapter", () => {
  it("routes public health and serializes bigint without caching", async () => {
    const handler = createCourierApp({ courier: { courier: "courier-public-address", async state() { return { round: 1n }; } } });
    const result = await callCourier(handler, get("/health"), "local");
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({ courier: "courier-public-address", round: "1" });
  });
  it("rejects unrelated paths and streams bodies through the existing limit", async () => {
    expect(courierPath("/city/evolution")).toBe(true);
    expect(courierPath("/quote/someone")).toBe(false);
    expect(courierPath("/api/index")).toBe(false);
    const handler = createCourierApp({ courier: { relay: () => { throw Error("must not relay"); } } });
    const result = await callCourier(handler, new Request("https://courier.example/relay", { method: "POST", body: JSON.stringify({ signature: "x".repeat(11000) }) }), "local");
    expect(result.status).toBe(413);
  });
  it("keeps private nonce, appeal, review, and city state on another invocation", () => {
    const wallet = "0x1111111111111111111111111111111111111111";
    const appeals = createAppealStore();
    appeals.add({ wallet, round: 1, status: "open" });
    const reviews = createReviewStore();
    reviews.add({ wallet, round: 1, decision: "approve" });
    const city = createCityStore({ campaignId: "c" });
    city.recordEligibility(1, [{ address: wallet, amount: "100000" }]);
    const nonces = createNonceStore();
    nonces.use("a", 2, 1);
    const stored = JSON.parse(JSON.stringify({ appeals: appeals.all(), reviews: reviews.all(), city: city.snapshot(), nonces: nonces.entries() }));
    expect(createAppealStore(undefined, stored.appeals).find(wallet, 1).status).toBe("open");
    expect(createReviewStore(undefined, stored.reviews).find(wallet, 1).decision).toBe("approve");
    expect(createCityStore({ campaignId: "c", initial: stored.city }).property(wallet)).toEqual(city.property(wallet));
    expect(() => createNonceStore({ initial: stored.nonces }).use("a", 2, 1)).toThrow(/already used/);
  });
  it("preserves the log cursor across cold starts", async () => {
    const reads = [];
    const pc = { getBlockNumber: async () => 100n, getLogs: async (args) => { reads.push(args.fromBlock); return []; } };
    const first = createCityFeed({ publicClient: pc, vault: "x", fromBlock: 90n, minIntervalMs: 0 });
    await first.refresh();
    const second = createCityFeed({ publicClient: { ...pc, getBlockNumber: async () => 101n }, vault: "x", fromBlock: 90n, minIntervalMs: 0, checkpoint: first.checkpoint() });
    await second.refresh();
    expect(reads).toEqual([90n, 101n]);
  });
  it("locks the campaign row before handling and persists before returning", async () => {
    const statements = [];
    const tx = Object.assign(async (q, ...values) => {
      const text = q.join("?");
      statements.push(text);
      if (text.includes("SELECT")) return [{ bundle: { claims: {} }, state: {} }];
      if (text.includes("UPDATE")) expect(values[0]).toEqual({ state: "new" });
    }, { json: (v) => v });
    const sql = { begin: (fn) => fn(tx) };
    const result = await withCampaign(sql, "campaign", ({ state }) => {
      expect(statements.at(-1)).toMatch(/FOR UPDATE/);
      expect(state).toEqual({});
      return { result: "done", state: { state: "new" } };
    });
    expect(result).toBe("done");
    expect(statements.at(-1)).toMatch(/UPDATE/);
  });
});

describe("organizer claim list on the Vercel Courier", () => {
  it("routes POST /claims and stores the checked list in the campaign bundle", async () => {
    expect(courierPath("/claims")).toBe(true);
    const statements = [];
    const tx = Object.assign(async (q, ...values) => {
      const text = q.join("?");
      statements.push([text, values[0]]);
      if (text.includes("SELECT")) return [{ bundle: { claims: { root: "0xold" }, scoutReport: { round: 1 } }, state: {} }];
    }, { json: (v) => v });
    await withCampaign({ begin: (fn) => fn(tx) }, "campaign", ({ bundle }) => ({ result: "ok", state: {}, bundle: { ...bundle, claims: { root: "0xnew" } } }));
    const saved = statements.find(([t]) => t.includes("SET bundle"));
    expect(saved[1]).toEqual({ claims: { root: "0xnew" }, scoutReport: { round: 1 } });
  });
});
