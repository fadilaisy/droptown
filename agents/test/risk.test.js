import { describe, it, expect, vi } from "vitest";
import { clusterByFunder, walletHistory, lookupAll, explain } from "../src/scout.js";
import { consolidationClusters } from "../src/rounds.js";
import { DEFAULT_WEIGHTS, bandFor, clamp, scoreWallets, partitionByBand } from "../src/risk.js";

const A = (n) => "0x" + n.toString(16).padStart(40, "0");
const DAY = 86400;
const SNAP = 1_800_000_000;
const FARM = A(0xfa);
const SINK = A(0x51);
const [C1, C2, C3, C4, C5] = [A(0xc1), A(0xc2), A(0xc3), A(0xc4), A(0xc5)];

/** A quiet, old wallet with no signals unless the overrides add some. */
const wallet = (n, o = {}) => ({
  address: A(n),
  firstTxAt: SNAP - 200 * DAY,
  funder: null,
  fundedAt: null,
  fundingTx: null,
  callSequence: [],
  distinctContracts: 0,
  ...o,
});
const ids = (r) => r.signals.map((s) => s.id);
const sig = (r, id) => r.signals.find((s) => s.id === id);

/** Three wallets in one funder cluster, funded `gap` seconds apart. */
function funderGroup(gap, extra = {}) {
  const ws = [1, 2, 3].map((i) => wallet(i, { funder: FARM, fundedAt: SNAP - 200 * DAY + i * gap, firstTxAt: SNAP - 200 * DAY + i * gap, fundingTx: `0xtx${i}`, ...extra }));
  return { ws, funderClusters: clusterByFunder(ws) };
}

function seeded() {
  const farm = [1, 2, 3, 4, 5, 6, 7, 8].map((i) =>
    wallet(i, {
      funder: FARM,
      fundedAt: SNAP - 200 * DAY + i * 60,
      firstTxAt: SNAP - 200 * DAY + i * 60,
      fundingTx: `0xtx${i}`,
      callSequence: [C1, C2, C3],
      distinctContracts: 3,
    }),
  );
  const honest = [1, 2, 3, 4, 5].map((i) =>
    wallet(0x100 + i, {
      funder: A(0x200 + i),
      fundedAt: SNAP - (100 + i * 30) * DAY,
      firstTxAt: SNAP - (100 + i * 30) * DAY,
      callSequence: [A(0x300 + i), A(0x400 + i)],
      distinctContracts: i % 2 ? 12 : 4,
    }),
  );
  honest[4] = { ...honest[4], firstTxAt: SNAP - 2 * DAY, fundedAt: SNAP - 2 * DAY }; // one brand-new honest wallet
  return { farm, honest };
}

describe("Scout accuracy on a seeded farm (design doc §4)", () => {
  const { farm, honest } = seeded();
  const all = [...farm, ...honest];
  const scored = scoreWallets(all, { funderClusters: clusterByFunder(all), snapshotAt: SNAP });
  const farmSet = new Set(farm.map((f) => f.address));

  it("scores all 8 farm wallets at 60 or more (recall 8/8)", () => {
    const hit = scored.filter((s) => farmSet.has(s.address) && s.score >= 60 && s.band === "flagged");
    expect(hit).toHaveLength(8);
  });

  it("scores no honest wallet at 30 or more (precision 100%)", () => {
    const honestScores = scored.filter((s) => !farmSet.has(s.address));
    expect(honestScores).toHaveLength(5);
    for (const s of honestScores) expect(s.score).toBeLessThan(30);
    expect(scored.filter((s) => s.band === "flagged").every((s) => farmSet.has(s.address))).toBe(true);
  });

  it("partitions into clean, review and sybil (flagged only)", () => {
    const cands = all.map((w) => ({ address: w.address.toUpperCase().replace("0X", "0x"), amount: "100000" }));
    const p = partitionByBand(cands, scored);
    expect(p.sybil).toHaveLength(8);
    expect(p.clean).toHaveLength(5);
    expect(p.review).toHaveLength(0);
    expect(p.sybil[0]).toMatchObject({ amount: "100000", score: 75 });
    expect(p.sybil[0].address).toBe(p.sybil[0].address.toLowerCase());
    expect(p.sybil[0].reason).toMatch(/^Flagged/);
  });

  it("puts a borderline wallet in review, off the clean list", () => {
    const { ws, funderClusters } = funderGroup(3600); // shared funder only = 40
    const scoredWs = scoreWallets(ws, { funderClusters, snapshotAt: SNAP });
    const p = partitionByBand(ws.map((w) => ({ address: w.address })), scoredWs);
    expect(p.review).toHaveLength(3);
    expect(p.clean).toHaveLength(0);
    expect(p.sybil).toHaveLength(0);
    expect(p.review[0].signals[0].id).toBe("sharedFunder");
  });
});

describe("risk signals", () => {
  it("exports the default weights", () => {
    expect(DEFAULT_WEIGHTS).toEqual({ sharedFunder: 40, sharedDestination: 40, sameTiming: 15, sameBehaviour: 20, freshWallet: 10, longHistory: -15 });
  });

  it("sharedFunder +40 with funder and funding tx as evidence", () => {
    const { ws, funderClusters } = funderGroup(3600);
    const [r] = scoreWallets(ws, { funderClusters, snapshotAt: SNAP });
    expect(ids(r)).toEqual(["sharedFunder"]);
    expect(r.score).toBe(40);
    expect(sig(r, "sharedFunder")).toMatchObject({ points: 40, evidence: { funder: FARM, fundingTx: "0xtx1" } });
  });

  it("sharedDestination +40 with sink and transfer txs as evidence", () => {
    const claimers = [1, 2, 3].map(A);
    const transfers = claimers.map((from, i) => ({ from, to: SINK, timestamp: 5000 + i * 3600 }));
    const destClusters = consolidationClusters(transfers, claimers);
    const ws = claimers.map((_, i) => wallet(i + 1, { firstTxAt: SNAP - 200 * DAY + i * 3600, transferTxs: [`0xt${i + 1}`] }));
    const [r] = scoreWallets(ws, { destClusters, snapshotAt: SNAP });
    expect(ids(r)).toEqual(["sharedDestination"]);
    expect(r.score).toBe(40);
    expect(sig(r, "sharedDestination").evidence).toMatchObject({ sink: SINK, txs: ["0xt1"] });
  });

  it("sameTiming +15 when 2 other cluster wallets start within 10 minutes", () => {
    const { ws, funderClusters } = funderGroup(100);
    const [r] = scoreWallets(ws, { funderClusters, snapshotAt: SNAP });
    expect(ids(r)).toEqual(["sharedFunder", "sameTiming"]);
    expect(r.score).toBe(55);
    expect(sig(r, "sameTiming").evidence.timestamps).toHaveLength(3);
  });

  it("sameTiming needs 2 other wallets inside the window", () => {
    const ws = [0, 100, 5000].map((dt, i) => wallet(i + 1, { funder: FARM, fundedAt: SNAP - 200 * DAY + dt, firstTxAt: SNAP - 200 * DAY + dt }));
    const out = scoreWallets(ws, { funderClusters: clusterByFunder(ws), snapshotAt: SNAP });
    for (const r of out) expect(ids(r)).not.toContain("sameTiming");
  });

  it("sameTiming also applies to destination clusters", () => {
    const claimers = [1, 2, 3].map(A);
    const destClusters = consolidationClusters(claimers.map((from) => ({ from, to: SINK, timestamp: 10 })), claimers);
    const ws = claimers.map((_, i) => wallet(i + 1, { firstTxAt: SNAP - 200 * DAY + i * 60 }));
    const [r] = scoreWallets(ws, { destClusters, snapshotAt: SNAP });
    expect(ids(r)).toEqual(["sharedDestination", "sameTiming"]);
  });

  it("sameBehaviour +20 when 2 other candidates made the same ordered calls", () => {
    const ws = [1, 2, 3].map((i) => wallet(i, { callSequence: [C1, C2, C3, C4, C5] }));
    const [r] = scoreWallets(ws, { snapshotAt: SNAP });
    expect(ids(r)).toEqual(["sameBehaviour"]);
    expect(r.score).toBe(20);
    expect(sig(r, "sameBehaviour").evidence.callSequence).toEqual([C1, C2, C3, C4, C5]);
  });

  it("sameBehaviour needs 2 others and the same order", () => {
    const two = [1, 2].map((i) => wallet(i, { callSequence: [C1, C2] }));
    expect(scoreWallets(two, { snapshotAt: SNAP }).every((r) => r.score === 0)).toBe(true);
    const reordered = [wallet(1, { callSequence: [C1, C2] }), wallet(2, { callSequence: [C2, C1] }), wallet(3, { callSequence: [C1, C2] })];
    expect(scoreWallets(reordered, { snapshotAt: SNAP }).every((r) => !ids(r).includes("sameBehaviour"))).toBe(true);
  });

  it("sameBehaviour ignores wallets with no calls", () => {
    const ws = [1, 2, 3].map((i) => wallet(i));
    expect(scoreWallets(ws, { snapshotAt: SNAP }).every((r) => r.signals.length === 0)).toBe(true);
  });

  it("freshWallet +10 under 7 days, not at exactly 7 days", () => {
    const [young, edge] = scoreWallets([wallet(1, { firstTxAt: SNAP - 7 * DAY + 1 }), wallet(2, { firstTxAt: SNAP - 7 * DAY })], { snapshotAt: SNAP });
    expect(sig(young, "freshWallet")).toMatchObject({ points: 10 });
    expect(sig(young, "freshWallet").evidence.firstTxAt).toBe(new Date((SNAP - 7 * DAY + 1) * 1000).toISOString());
    expect(young.score).toBe(10);
    expect(ids(edge)).not.toContain("freshWallet");
  });

  it("longHistory -15 at 90+ days and 10+ contracts, with age and count as evidence", () => {
    const [ok, young, few] = scoreWallets(
      [wallet(1, { firstTxAt: SNAP - 90 * DAY, distinctContracts: 10 }), wallet(2, { firstTxAt: SNAP - 90 * DAY + 1, distinctContracts: 40 }), wallet(3, { firstTxAt: SNAP - 400 * DAY, distinctContracts: 9 })],
      { snapshotAt: SNAP },
    );
    expect(sig(ok, "longHistory")).toMatchObject({ points: -15, evidence: { ageDays: 90, distinctContracts: 10 } });
    expect(ids(young)).not.toContain("longHistory");
    expect(ids(few)).not.toContain("longHistory");
  });

  it("longHistory pulls a shared-funder wallet below the review line", () => {
    const { ws, funderClusters } = funderGroup(3600, { distinctContracts: 12 });
    const [r] = scoreWallets(ws, { funderClusters, snapshotAt: SNAP });
    expect(r.score).toBe(25);
    expect(r.band).toBe("clean");
  });

  it("accepts custom weights", () => {
    const { ws, funderClusters } = funderGroup(3600);
    const [r] = scoreWallets(ws, { funderClusters, snapshotAt: SNAP, weights: { ...DEFAULT_WEIGHTS, sharedFunder: 11 } });
    expect(r.score).toBe(11);
  });

  it("requires a snapshot time", () => {
    expect(() => scoreWallets([wallet(1)], {})).toThrow(/snapshotAt/);
  });
});

describe("clamp and bands", () => {
  it("clamps the sum to 0..100", () => {
    expect(clamp(-30)).toBe(0);
    expect(clamp(130)).toBe(100);
    const { ws, funderClusters } = funderGroup(100);
    const hot = ws.map((w) => ({ ...w, callSequence: [C1, C2] }));
    const [high] = scoreWallets(hot, { funderClusters, snapshotAt: SNAP, weights: { sharedFunder: 90, sameBehaviour: 90 } });
    expect(high.score).toBe(100);
    const [low] = scoreWallets([wallet(1, { distinctContracts: 12 })], { snapshotAt: SNAP, weights: { longHistory: -500 } });
    expect(low.score).toBe(0);
    expect(sig(low, "longHistory").points).toBe(-500);
  });

  it("bandFor boundaries: 29 clean, 30 review, 59 review, 60 flagged", () => {
    expect(bandFor(0)).toBe("clean");
    expect(bandFor(29)).toBe("clean");
    expect(bandFor(30)).toBe("review");
    expect(bandFor(59)).toBe("review");
    expect(bandFor(60)).toBe("flagged");
    expect(bandFor(100)).toBe("flagged");
  });

  it.each([
    [29, "clean"],
    [30, "review"],
    [59, "review"],
    [60, "flagged"],
  ])("a wallet scoring exactly %i is %s", (points, band) => {
    const { ws, funderClusters } = funderGroup(3600);
    const [r] = scoreWallets(ws, { funderClusters, snapshotAt: SNAP, weights: { ...DEFAULT_WEIGHTS, sharedFunder: points } });
    expect(r.score).toBe(points);
    expect(r.band).toBe(band);
  });
});

describe("reason text", () => {
  it("is one plain-English line without addresses or jargon", () => {
    const { farm } = seeded();
    const [r] = scoreWallets(farm, { funderClusters: clusterByFunder(farm), snapshotAt: SNAP });
    expect(r.reason).toBe(
      "Flagged (score 75): wallet was funded by the same address as 7 other claimants, became active within 10 minutes of other wallets in its group and made the same first transactions, in the same order, as 7 other claimants.",
    );
    expect(r.reason).not.toMatch(/0x|\n/);
  });

  it("reads well for clean, review and fresh wallets", () => {
    const [clean, fresh] = scoreWallets([wallet(1), wallet(2, { firstTxAt: SNAP - DAY })], { snapshotAt: SNAP });
    expect(clean.reason).toBe("Clean (score 0): wallet has no sybil signals.");
    expect(fresh.reason).toBe("Clean (score 10): wallet is less than 7 days old.");
    const { ws, funderClusters } = funderGroup(3600);
    const [rev] = scoreWallets(ws, { funderClusters, snapshotAt: SNAP });
    expect(rev.reason).toBe("Needs review (score 40): wallet was funded by the same address as 2 other claimants.");
  });

  it("mentions a long history in the wallet's favour", () => {
    const [r] = scoreWallets([wallet(1, { distinctContracts: 15 })], { snapshotAt: SNAP });
    expect(r.reason).toBe("Clean (score 0): wallet has no sybil signals and has a long, varied history, which counts in its favour.");
  });
});

describe("walletHistory (Blockscout txlist, one request)", () => {
  const me = A(1);
  const txs = [
    { from: FARM, to: me, value: "1000", timeStamp: "100", hash: "0xfund" },
    { from: me, to: C1.toUpperCase().replace("0X", "0x"), value: "0", timeStamp: "110", hash: "0xa" },
    { from: me, to: "", value: "0", timeStamp: "111", hash: "0xcreate" },
    { from: me, to: C2, value: "0", timeStamp: "120", hash: "0xb" },
    { from: me, to: C1, value: "0", timeStamp: "130", hash: "0xc" },
    { from: me, to: C3, value: "0", timeStamp: "140", hash: "0xd" },
    { from: me, to: C4, value: "0", timeStamp: "150", hash: "0xe" },
    { from: me, to: C5, value: "0", timeStamp: "160", hash: "0xf" },
  ];

  it("returns first tx time, funder, call sequence and distinct contracts", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ result: txs }) }));
    const h = await walletHistory(me, { explorer: "https://x", fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toContain("action=txlist");
    expect(fetchImpl.mock.calls[0][0]).toContain("sort=asc");
    expect(fetchImpl.mock.calls[0][0]).toContain("offset=100");
    expect(h).toEqual({
      address: me,
      firstTxAt: 100,
      funder: FARM,
      fundedAt: 100,
      fundingTx: "0xfund",
      callSequence: [C1, C2, C1, C3, C4],
      distinctContracts: 5,
    });
  });

  it("handles a wallet with no transactions", async () => {
    const fetchImpl = async () => ({ ok: true, json: async () => ({ result: "No transactions found" }) });
    expect(await walletHistory(me, { explorer: "x", fetchImpl })).toEqual({
      address: me,
      firstTxAt: null,
      funder: null,
      fundedAt: null,
      fundingTx: null,
      callSequence: [],
      distinctContracts: 0,
    });
  });

  it("lookupAll uses it and survives an explorer error", async () => {
    const fetchImpl = vi.fn(async (url) => (url.includes(A(2)) ? { ok: false, status: 500 } : { ok: true, json: async () => ({ result: txs }) }));
    const out = await lookupAll([me, A(2)], { explorer: "x", fetchImpl });
    expect(out[0]).toMatchObject({ address: me, funder: FARM, fundedAt: 100 });
    expect(out[1]).toMatchObject({ address: A(2), funder: null, callSequence: [], error: expect.stringMatching(/500/) });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe("explain gets review wallets", () => {
  it("passes review evidence to the LLM", async () => {
    const create = vi.fn(async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] }));
    const review = [{ address: A(7), score: 40, reason: "Needs review (score 40): wallet was funded by the same address as 2 other claimants.", signals: [{ id: "sharedFunder", points: 40, evidence: {} }] }];
    await explain({ clusters: [], cleanCount: 1, sybilCount: 0, review }, { client: { beta: { messages: { create } } } });
    const content = create.mock.calls[0][0].messages[0].content;
    expect(content).toContain(A(7));
    expect(content).toContain("Needs review");
    expect(JSON.parse(content).reviewCount).toBe(1);
  });
});
