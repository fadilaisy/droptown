import { describe, it, expect } from "vitest";
import { getAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createReviewStore, recordReviewDecision, applyReviewDecisions, reviewTypedData, reportRound } from "../src/review.js";

const mayor = privateKeyToAccount("0x" + "a0".repeat(32));
const otherMayor = privateKeyToAccount("0x" + "a1".repeat(32));
const notMayor = privateKeyToAccount("0x" + "b0".repeat(32));
const mayors = [mayor.address, otherMayor.address];

const W1 = "0x" + "1".repeat(40);
const W2 = "0x" + "2".repeat(40);
const W3 = "0x" + "3".repeat(40);
const OUTSIDER = "0x" + "9".repeat(40);

const makeReport = () => ({
  round: 1,
  clean: [{ address: "0x" + "c".repeat(40), amount: "100000" }],
  sybil: [{ address: "0x" + "d".repeat(40), amount: "100000", reason: "Flagged (score 80): farm" }],
  review: [W1, W2, W3].map((address) => ({ address, amount: "100000", score: 45, signals: [{ id: "sharedFunder", points: 40, evidence: {} }], reason: `Needs review (score 45): ${address}` })),
});

async function decide(store, report, { wallet = W1, decision = "approve", note = "looks like a real builder", by = mayor, round = 1 } = {}) {
  const signature = await by.signTypedData(reviewTypedData({ wallet: getAddress(wallet), round, decision, note }));
  return recordReviewDecision(store, { wallet, round, decision, note, mayor: by.address, signature }, { mayors, review: report.review, round: reportRound(report) });
}

describe("review decisions", () => {
  it("a Mayor's signed decision is stored", async () => {
    const store = createReviewStore();
    const d = await decide(store, makeReport());
    expect(d).toMatchObject({ wallet: W1, round: 1, decision: "approve", decidedBy: mayor.address.toLowerCase() });
    expect(store.find(W1, 1)).toBe(d);
  });

  it("refuses a non-Mayor", async () => {
    const store = createReviewStore();
    await expect(decide(store, makeReport(), { by: notMayor })).rejects.toMatchObject({ status: 403 });
    expect(store.all()).toEqual([]);
  });

  it("refuses a second decision for the same wallet and round, even from another Mayor", async () => {
    const store = createReviewStore();
    const report = makeReport();
    await decide(store, report);
    await expect(decide(store, report, { decision: "reject", note: "changed my mind" })).rejects.toMatchObject({ status: 409 });
    await expect(decide(store, report, { by: otherMayor })).rejects.toMatchObject({ status: 409 });
    expect(store.all()).toHaveLength(1);
  });

  it("refuses a wallet that is not in the review list", async () => {
    const store = createReviewStore();
    await expect(decide(store, makeReport(), { wallet: OUTSIDER })).rejects.toMatchObject({ status: 404 });
    // clean and flagged wallets cannot be decided here either
    await expect(decide(store, makeReport(), { wallet: "0x" + "c".repeat(40) })).rejects.toMatchObject({ status: 404 });
  });

  it("refuses bad input: unknown decision, other round, empty reject note, forged signature", async () => {
    const store = createReviewStore();
    const report = makeReport();
    await expect(decide(store, report, { decision: "maybe" })).rejects.toMatchObject({ status: 400 });
    await expect(decide(store, report, { round: 2 })).rejects.toMatchObject({ status: 400 });
    await expect(decide(store, report, { decision: "reject", note: "  " })).rejects.toMatchObject({ status: 400 });
    const forged = await notMayor.signTypedData(reviewTypedData({ wallet: getAddress(W1), round: 1, decision: "approve", note: "x" }));
    await expect(
      recordReviewDecision(store, { wallet: W1, round: 1, decision: "approve", note: "x", mayor: mayor.address, signature: forged }, { mayors, review: report.review, round: 1 }),
    ).rejects.toMatchObject({ status: 401 });
  });
});

describe("applyReviewDecisions", () => {
  it("approve moves the wallet into clean (without scoring fields)", async () => {
    const store = createReviewStore();
    const report = makeReport();
    await decide(store, report, { wallet: W1, decision: "approve" });
    const next = applyReviewDecisions(report, store.all());
    expect(next.clean.map((c) => c.address)).toEqual(["0x" + "c".repeat(40), W1]);
    expect(next.clean.at(-1)).toMatchObject({ address: W1, amount: "100000" });
    expect(next.clean.at(-1).signals).toBeUndefined();
    expect(next.review.map((r) => r.address)).toEqual([W2, W3]);
    expect(next.sybil).toHaveLength(1);
  });

  it("reject moves the wallet into sybil with the Mayor's reason, so it can appeal", async () => {
    const store = createReviewStore();
    const report = makeReport();
    const d = await decide(store, report, { wallet: W2, decision: "reject", note: "funded by a known farm" });
    const next = applyReviewDecisions(report, store.all());
    const entry = next.sybil.find((s) => s.address === W2);
    expect(entry.reason).toBe("Mayor rejected after review: funded by a known farm");
    expect(entry.scoutReason).toBe(`Needs review (score 45): ${W2}`);
    expect(entry.flaggedAt).toBe(Math.floor(Date.parse(d.decidedAt) / 1000));
    expect(next.clean.map((c) => c.address)).not.toContain(W2);
    expect(next.review.map((r) => r.address)).toEqual([W1, W3]);
  });

  it("undecided wallets stay in review and off the list", async () => {
    const report = makeReport();
    const next = applyReviewDecisions(report, []);
    expect(next.review).toEqual(report.review);
    expect(next.clean).toEqual(report.clean);
    expect(next.sybil).toEqual(report.sybil);
  });

  it("does not mutate the report, ignores other rounds, and is idempotent", async () => {
    const store = createReviewStore();
    const report = makeReport();
    const before = JSON.stringify(report);
    await decide(store, report, { wallet: W1, decision: "approve" });
    const once = applyReviewDecisions(report, store.all());
    expect(JSON.stringify(report)).toBe(before);
    expect(applyReviewDecisions(once, store.all())).toEqual(once);
    const otherRound = store.all().map((d) => ({ ...d, round: 2 }));
    expect(applyReviewDecisions(report, otherRound).review).toEqual(report.review);
  });
});
