import { describe, it, expect } from "vitest";
import { adjustWeights, DEFAULT_WEIGHTS } from "../src/risk.js";

const w = (n) => `0x${String(n).padStart(40, "0")}`;
const scored = [1, 2, 3, 4].map((n) => ({
  address: w(n),
  signals: [{ id: "sameTiming" }, { id: "longHistory" }],
}));
const ap = (n, status) => ({ wallet: w(n), status });

describe("adjustWeights", () => {
  it("3 overturned appeals sharing sameTiming lower it 15 -> 11", () => {
    const r = adjustWeights(DEFAULT_WEIGHTS, [ap(1, "overturned"), ap(2, "overturned"), ap(3, "overturned")], scored);
    expect(r.weights.sameTiming).toBe(11);
    expect(r.changes).toEqual([{ id: "sameTiming", from: 15, to: 11, overturnedWithSignal: 3 }]);
    expect(DEFAULT_WEIGHTS.sameTiming).toBe(15);
  });

  it("1 overturned appeal changes nothing", () => {
    const r = adjustWeights(DEFAULT_WEIGHTS, [ap(1, "overturned")], scored);
    expect(r.weights).toEqual({ ...DEFAULT_WEIGHTS });
    expect(r.changes).toEqual([]);
  });

  it("ignores upheld appeals", () => {
    const r = adjustWeights(DEFAULT_WEIGHTS, [ap(1, "upheld"), ap(2, "upheld"), ap(3, "upheld"), ap(4, "overturned")], scored);
    expect(r.changes).toEqual([]);
  });

  it("never changes longHistory", () => {
    const r = adjustWeights(DEFAULT_WEIGHTS, [ap(1, "overturned"), ap(2, "overturned"), ap(3, "overturned")], scored);
    expect(r.weights.longHistory).toBe(-15);
    expect(r.changes.find((c) => c.id === "longHistory")).toBeUndefined();
  });

  it("respects the floor and minShare", () => {
    const three = [ap(1, "overturned"), ap(2, "overturned"), ap(3, "overturned")];
    expect(adjustWeights({ sameTiming: 15 }, three, scored, { floor: 14 }).weights.sameTiming).toBe(14);
    const mixed = [...three, ...[5, 6, 7, 8].map((n) => ap(n, "overturned"))];
    const sc = [...scored, ...[5, 6, 7, 8].map((n) => ({ address: w(n), signals: [{ id: "freshWallet" }] }))];
    // sameTiming is 3 of 7 overturned (< 50%): unchanged. freshWallet is 4 of 7: lowered 10 -> 8.
    const r = adjustWeights(DEFAULT_WEIGHTS, mixed, sc);
    expect(r.weights.sameTiming).toBe(15);
    expect(r.weights.freshWallet).toBe(8);
  });
});
