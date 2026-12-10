import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adjustWeights, learnFromAppeals, loadWeights, readWeightsFile, DEFAULT_WEIGHTS } from "../src/risk.js";

const w = (n) => `0x${String(n).padStart(40, "0")}`;
const scored = [1, 2, 3, 4].map((n) => ({ address: w(n), signals: [{ id: "sameTiming" }] }));
const ap = (n, status, round) => ({ wallet: w(n), status, round });
const round1 = [1, 2, 3].map((n) => ap(n, "overturned", 1));

let dir;
let file;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "weights-"));
  file = path.join(dir, "nested", "scout-weights.json");
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("loadWeights", () => {
  it("returns the defaults when the file is missing", () => {
    expect(loadWeights(file)).toEqual({ ...DEFAULT_WEIGHTS });
  });

  it("merges saved weights over the defaults (new format)", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ weights: { sameTiming: 11 }, appliedRounds: [1] }));
    expect(loadWeights(file)).toEqual({ ...DEFAULT_WEIGHTS, sameTiming: 11 });
  });

  it("still reads the old plain-object format", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ ...DEFAULT_WEIGHTS, sameTiming: 11 }));
    expect(loadWeights(file).sameTiming).toBe(11);
    expect(readWeightsFile(file).appliedRounds).toEqual([]);
  });

  it("uses WEIGHTS_FILE when no file is passed", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ weights: { freshWallet: 7 }, appliedRounds: [] }));
    const old = process.env.WEIGHTS_FILE;
    process.env.WEIGHTS_FILE = file;
    try {
      expect(loadWeights().freshWallet).toBe(7);
    } finally {
      if (old === undefined) delete process.env.WEIGHTS_FILE;
      else process.env.WEIGHTS_FILE = old;
    }
  });
});

describe("adjustWeights round filter", () => {
  it("ignores appeals from other rounds when `round` is given", () => {
    const mixed = [ap(1, "overturned", 1), ap(2, "overturned", 1), ap(3, "overturned", 2)];
    expect(adjustWeights(DEFAULT_WEIGHTS, mixed, scored, { round: 2 }).changes).toEqual([]);
    expect(adjustWeights(DEFAULT_WEIGHTS, mixed, scored, { round: 1 }).weights.sameTiming).toBe(11);
  });
});

describe("learnFromAppeals", () => {
  it("running the same round twice lowers a weight only once", () => {
    const first = learnFromAppeals({ file, round: 1, appeals: round1, scored });
    expect(first.weights.sameTiming).toBe(11);
    expect(first.changes).toEqual([{ id: "sameTiming", from: 15, to: 11, overturnedWithSignal: 3 }]);

    const second = learnFromAppeals({ file, round: 1, appeals: round1, scored });
    expect(second.skipped).toBe(true);
    expect(second.changes).toEqual([]);
    expect(second.weights.sameTiming).toBe(11);

    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ weights: { ...DEFAULT_WEIGHTS, sameTiming: 11 }, appliedRounds: [1] });
    expect(loadWeights(file).sameTiming).toBe(11);
  });

  it("ignores appeals from an earlier round when closing a later one", () => {
    learnFromAppeals({ file, round: 1, appeals: round1, scored });
    const later = learnFromAppeals({ file, round: 2, appeals: round1, scored }); // all appeals are round 1
    expect(later.skipped).toBe(false);
    expect(later.changes).toEqual([]);
    expect(later.weights.sameTiming).toBe(11);
    expect(readWeightsFile(file).appliedRounds).toEqual([1, 2]);
  });

  it("upgrades an old plain-object file and keeps its weights", () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ ...DEFAULT_WEIGHTS, sameTiming: 11 }));
    const r = learnFromAppeals({ file, round: 1, appeals: [], scored });
    expect(r.weights.sameTiming).toBe(11);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).appliedRounds).toEqual([1]);
  });
});
