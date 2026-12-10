import { describe, it, expect } from "vitest";
import { buildSnapshot, createCityFeed } from "../src/city.js";

const A = "0x" + "a".repeat(40), B = "0x" + "b".repeat(40), C = "0x" + "c".repeat(40), F = "0x" + "f".repeat(40), R = "0x" + "e".repeat(40);
const COURIER = "0x" + "1".repeat(40);
const state = { round: 2n, cap: 5_000_000n, spent: 100_000n, perClaimCap: 100_000n, expiry: 1_800_000_000n, paused: false };
const claims = { claims: { [A]: { amount: "100000" }, [B]: { amount: "100000" } } };
const scout = {
  scored: [{ address: A, score: 0, band: "clean", reason: "Clean (score 0): wallet has no sybil signals." }],
  sybil: [{ address: F, score: 80, band: "flagged", reason: "Flagged (score 80): wallet was funded by the same address as 7 other claimants." }],
  review: [{ address: R, score: 40, band: "review", reason: "Needs review (score 40)" }],
  summary: "One farm of 8 wallets.",
};
const events = [
  { kind: "courier-delivery", round: 1, account: C, amount: "100000", relayer: COURIER, block: 5, tx: "0x01" },
  { kind: "factory-refill", from: A, amount: "200000", block: 6, tx: "0x02" },
  { kind: "courier-delivery", round: 2, account: A, amount: "100000", relayer: COURIER, block: 9, tx: "0x03" },
];

describe("city snapshot", () => {
  const snap = buildSnapshot({ events, claims, scout, state, courier: COURIER, vault: "0xv", explorer: "https://x", head: 10n });

  it("gives every wallet one status the city can draw", () => {
    const by = Object.fromEntries(snap.wallets.map((w) => [w.address, w]));
    expect(by[A]).toMatchObject({ status: "claimed", claimTx: "0x03" });
    expect(by[B].status).toBe("waiting");
    expect(by[F]).toMatchObject({ status: "flagged", score: 80 });
    expect(by[F].reason).toMatch(/same address/);
    expect(by[R].status).toBe("review");
    expect(by[C]).toMatchObject({ citizen: true, status: "off-list" });
  });

  it("counts totals for the stats row", () => {
    expect(snap.totals).toMatchObject({ roundTotal: "0", eligible: 2, claimed: 1, flagged: 1, review: 1, citizens: 1, delivered: "100000", refilled: "200000" });
    expect(snap.round).toBe(2);
    expect(snap.courier).toMatchObject({ cap: "5000000", spent: "100000", revoked: false });
  });

  it("shows the newest event first in the feed", () => {
    expect(snap.feed.map((e) => e.tx)).toEqual(["0x03", "0x02", "0x01"]);
  });

  it("marks the Courier revoked after a CourierRevoked event", () => {
    const s = buildSnapshot({ events: [...events, { kind: "courier-revoked", courier: COURIER, block: 11, tx: "0x04" }], claims, state, courier: COURIER });
    expect(s.courier.revoked).toBe(true);
  });
});

describe("city feed", () => {
  it("only asks for new blocks on each refresh", async () => {
    let head = 1500n;
    const calls = [];
    const pc = {
      getBlockNumber: async () => head,
      getLogs: async ({ fromBlock, toBlock }) => (calls.push([fromBlock, toBlock]), []),
      getBlock: async ({ blockNumber }) => ({ number: blockNumber, timestamp: 1n }),
    };
    const feed = createCityFeed({ publicClient: pc, vault: "0xv", fromBlock: 100n, minIntervalMs: 0 });
    await feed.refresh();
    head = 1600n;
    await feed.refresh();
    expect(calls).toEqual([[100n, 1099n], [1100n, 1500n], [1501n, 1600n]]);
  });
});
