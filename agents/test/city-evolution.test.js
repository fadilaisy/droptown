import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCityStore, normalizeEvent, plotFor } from "../src/city-store.js";
import { evolve, STATUS, appealCases } from "../src/evolution.js";

const W = (c) => "0x" + c.repeat(40);
const A = W("a"), B = W("b"), C = W("c"), D = W("d");
const COURIER = W("1");
const CAMPAIGN = "aevum-44005:0xvault";
const claim = (account, round, tx, log = 0, block = 10 + round * 10) =>
  ({ kind: "courier-delivery", round, account, amount: "100000", relayer: COURIER, block, log, tx });

/** Two complete rounds: A,B,C eligible in round 1; C under review, D new in round 2. */
function twoRounds(store) {
  store.appendEvents([
    { kind: "factory-refill", from: A, amount: "500000", block: 1, log: 0, tx: "0xf1" },
    { kind: "courier-set", courier: COURIER, cap: "5000000", perClaimCap: "100000", expiry: 9e9, block: 2, log: 0, tx: "0xc1" },
    { kind: "round-open", round: 1, root: "0xr1", total: "300000", block: 3, log: 0, tx: "0xo1" },
  ]);
  store.recordEligibility(1, [{ address: A }, { address: B }, { address: C }]);
  store.appendEvents([claim(A, 1, "0xa1"), claim(C, 1, "0xc1d")]);
  store.recordEligibility(2, [{ address: A }, { address: B }, { address: D }]);
  store.appendEvents([{ kind: "round-open", round: 2, root: "0xr2", total: "300000", block: 25, log: 0, tx: "0xo2" }, claim(A, 2, "0xa2"), claim(D, 2, "0xd2", 1)]);
}

describe("plots", () => {
  it("never repeat and never use the town square", () => {
    const seen = new Set();
    for (let n = 0; n < 500; n++) {
      const { x, y } = plotFor(n);
      expect(x === 0 && y === 0).toBe(false);
      seen.add(`${x},${y}`);
    }
    expect(seen.size).toBe(500);
  });
});

describe("city store", () => {
  it("keys chain events by tx and log index", () => {
    const e = normalizeEvent(claim(A, 1, "0xAA", 3), { campaignId: CAMPAIGN });
    expect(e).toMatchObject({ eventId: "chain:0xaa:3", type: "courier-delivery", roundId: 1, wallet: A, source: "chain", evidenceRef: "0xaa", schemaVersion: 1 });
    expect(() => normalizeEvent({ kind: "claim", account: A }, { campaignId: CAMPAIGN })).toThrow(/durable eventId/);
  });

  it("ignores duplicate events", () => {
    const s = createCityStore({ campaignId: CAMPAIGN });
    expect(s.appendEvents([claim(A, 1, "0xa1")])).toBe(1);
    expect(s.appendEvents([claim(A, 1, "0xa1")])).toBe(0);
    expect(s.events()).toHaveLength(1);
    expect(s.properties()).toHaveLength(1);
  });

  it("keeps the same property for a returning wallet and adds new ones", () => {
    const s = createCityStore({ campaignId: CAMPAIGN });
    twoRounds(s);
    const ids = Object.fromEntries(s.properties().map((p) => [p.wallet, p]));
    expect(Object.keys(ids).sort()).toEqual([A, B, C, D]);
    expect(ids[A].createdRound).toBe(1);
    expect(ids[D].createdRound).toBe(2);
    expect(new Set(s.properties().map((p) => p.propertyId)).size).toBe(4);
  });

  it("survives a restart with the same ids and plots", () => {
    const dir = mkdtempSync(join(tmpdir(), "city-store-"));
    try {
      const file = join(dir, "city.json");
      const s1 = createCityStore({ campaignId: CAMPAIGN, file });
      twoRounds(s1);
      const s2 = createCityStore({ campaignId: CAMPAIGN, file });
      expect(s2.properties()).toEqual(s1.properties());
      expect(s2.events()).toEqual(s1.events());
      expect(s2.appendEvents([claim(A, 2, "0xa2")])).toBe(0);
      expect(() => createCityStore({ campaignId: "other", file })).toThrow(/belongs to campaign/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses to rewrite a recorded round", () => {
    const s = createCityStore({ campaignId: CAMPAIGN });
    s.recordEligibility(1, [{ address: A }]);
    expect(() => s.recordEligibility(1, [{ address: B }])).toThrow(/already recorded/);
    expect(s.recordEligibility(1, [{ address: A }]).rows).toHaveLength(1);
  });
});

describe("city evolution", () => {
  const s = createCityStore({ campaignId: CAMPAIGN });
  twoRounds(s);
  const facts = () => ({ events: s.events(), properties: s.properties(), eligibility: s.snapshot().eligibility });

  it("starts as empty land", () => {
    const empty = evolve({ mode: "live", events: [], properties: [] });
    expect(empty.stage).toBe("empty");
    expect(empty.properties).toEqual([]);
  });

  it("shows the foundation from funding and courier events", () => {
    const city = evolve({ mode: "live", ...facts() });
    expect(city.foundation).toMatchObject({ vaultFunded: true, courierAuthorized: true, rootApproved: true, courierRevoked: false });
    expect(city.stages).toEqual(["empty", "foundation", "settlement", "delivery", "next-round"]);
  });

  it("lights only properties with a confirmed claim this round", () => {
    const city = evolve({ mode: "live", ...facts() });
    const by = Object.fromEntries(city.properties.map((p) => [p.wallet, p]));
    expect(city.round).toBe(2);
    expect(by[A]).toMatchObject({ lit: true, status: STATUS.CLAIMED, returning: true });
    expect(by[D]).toMatchObject({ lit: true, returning: false, createdRound: 2 });
    expect(by[B]).toMatchObject({ lit: false, status: STATUS.ELIGIBLE });
    expect(city.deliveries.map((d) => d.tx)).toEqual(["0xa2", "0xd2"]);
  });

  it("keeps a claim when the wallet is not eligible later", () => {
    const by = Object.fromEntries(evolve({ mode: "live", ...facts() }).properties.map((p) => [p.wallet, p]));
    expect(by[C].status).toBe(STATUS.NOT_THIS_ROUND);
    expect(by[C].claims).toEqual([expect.objectContaining({ round: 1, tx: "0xc1d" })]);
    expect(by[C].plot).toEqual(s.property(C).plot);
  });

  it("uses neutral words and says when an appeal takes effect", () => {
    const cases = [{ wallet: C, state: "open" }];
    const open = evolve({ mode: "live", ...facts(), cases }).properties.find((p) => p.wallet === C);
    expect(open.status).toBe(STATUS.UNDER_REVIEW);
    const won = evolve({ mode: "live", ...facts(), cases: appealCases([{ wallet: C, round: 2, status: "overturned", reason: "my own text", scoutReason: "private" }]) }).properties.find((p) => p.wallet === C);
    expect(won.appeal).toEqual({ outcome: "reinstated", effectiveRound: 3, retroactive: false });
    expect(JSON.stringify(won)).not.toMatch(/my own text|private/);
    const lost = evolve({ mode: "live", ...facts(), cases: appealCases([{ wallet: C, round: 2, status: "upheld" }]) }).properties.find((p) => p.wallet === C);
    expect(lost.appeal.outcome).toBe("not reinstated");
    const words = JSON.stringify(evolve({ mode: "live", ...facts(), cases }));
    expect(words).not.toMatch(/sybil|fraud|flagged/i);
  });

  it("replays round 1 without touching live state", () => {
    const before = JSON.stringify(s.snapshot());
    const r1 = evolve({ mode: "replay", ...facts(), uptoRound: 1 });
    expect(r1).toMatchObject({ readOnly: true, round: 1 });
    expect(r1.properties.map((p) => p.wallet).sort()).toEqual([A, B, C]);
    expect(r1.properties.find((p) => p.wallet === A).claims).toHaveLength(1);
    expect(JSON.stringify(s.snapshot())).toBe(before);
  });

  it("keeps same-block events that were logged before the next round opened", () => {
    const events = [
      { type: "round-open", roundId: 1, block: 3, log: 0, timestamp: 10, source: "chain", payload: {} },
      { type: "courier-set", roundId: null, block: 25, log: 0, timestamp: 100, source: "chain", payload: {} },
      { type: "round-open", roundId: 2, block: 25, log: 1, timestamp: 100, source: "chain", payload: {} },
      { type: "courier-revoked", roundId: null, block: 25, log: 2, timestamp: 100, source: "chain", payload: {} },
    ];
    const r1 = evolve({ mode: "replay", events, properties: [], uptoRound: 1 });
    expect(r1.foundation).toMatchObject({ courierAuthorized: true, courierRevoked: false });
    const live = evolve({ mode: "live", events, properties: [] });
    expect(live.foundation).toMatchObject({ courierAuthorized: false, courierRevoked: true });
  });

  it("keeps round-1 appeal outcomes in replay from the campaign-wide case list", () => {
    const events = [
      { type: "round-open", roundId: 1, block: 1, log: 0, timestamp: 100, source: "chain", payload: {} },
      { type: "round-open", roundId: 2, block: 2, log: 0, timestamp: 200, source: "chain", payload: {} },
    ];
    const cases = appealCases([
      { wallet: A, round: 1, status: "overturned", submittedAt: new Date(150_000).toISOString(), ruledAt: new Date(160_000).toISOString() },
      { wallet: A, round: 2, status: "open", submittedAt: new Date(250_000).toISOString() },
    ]);
    const properties = [{ wallet: A, propertyId: "p1", plot: { x: 1, y: 0 }, createdRound: 1 }];
    const eligibility = { 1: { round: 1, rows: [{ wallet: A }] }, 2: { round: 2, rows: [{ wallet: A }] } };
    const r1 = evolve({ mode: "replay", events, properties, eligibility, cases, uptoRound: 1 });
    expect(r1.properties[0].appeal).toEqual({ outcome: "reinstated", effectiveRound: 2, retroactive: false });
  });

  it("marks simulation output as simulated", () => {
    const sim = evolve({ mode: "simulation", events: [], properties: [] });
    expect(sim).toMatchObject({ simulated: true, readOnly: true });
    expect(() => evolve({ mode: "whatever", events: [], properties: [] })).toThrow(/unknown mode/);
  });
});