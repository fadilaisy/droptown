import { describe, it, expect } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { createAppealStore, submitAppeal, resolveAppeal, scoutStats, appealTypedData, rulingTypedData, APPEAL_WINDOW_SECONDS } from "../src/appeals.js";

const flaggedWallet = privateKeyToAccount("0x" + "f1".repeat(32));
const stranger = privateKeyToAccount("0x" + "e1".repeat(32));
const mayor = privateKeyToAccount("0x" + "a0".repeat(32));
const notMayor = privateKeyToAccount("0x" + "b0".repeat(32));
const flagged = new Map([[flaggedWallet.address.toLowerCase(), "Funded by 0xfarm with 7 others"]]);
const NOW = 1_800_000_000;
const deadline = NOW + 600;
const reason = "I funded this wallet from my own exchange account, here is my builder profile";

const DAY = 24 * 3600;
const FLAGGED_AT = NOW - 1000;

async function appeal(store, acct = flaggedWallet, r = reason, opts = {}) {
  const signature = await acct.signTypedData(appealTypedData({ wallet: acct.address, round: 1, reason: r, deadline }));
  return submitAppeal(store, { wallet: acct.address, round: 1, reason: r, deadline, signature }, { flagged, flaggedAt: FLAGGED_AT, now: () => NOW, ...opts });
}
const rule = async (store, decision, by = mayor) => {
  const signature = await by.signTypedData(rulingTypedData({ wallet: flaggedWallet.address, round: 1, decision, note: "checked" }));
  return resolveAppeal(store, { wallet: flaggedWallet.address, round: 1, decision, note: "checked", mayor: by.address, signature }, { mayors: [mayor.address] });
};

describe("Scout appeals", () => {
  it("a flagged wallet appeals with a free signature", async () => {
    const store = createAppealStore();
    const a = await appeal(store);
    expect(a).toMatchObject({ status: "open", round: 1, scoutReason: "Funded by 0xfarm with 7 others" });
  });

  it("rejects wallets that are not flagged, bad signatures, duplicates and short reasons", async () => {
    const store = createAppealStore();
    await expect(appeal(store, stranger)).rejects.toMatchObject({ status: 400 });
    await expect(appeal(store, flaggedWallet, "too short")).rejects.toMatchObject({ status: 400 });
    const sig = await stranger.signTypedData(appealTypedData({ wallet: flaggedWallet.address, round: 1, reason, deadline }));
    await expect(submitAppeal(store, { wallet: flaggedWallet.address, round: 1, reason, deadline, signature: sig }, { flagged, flaggedAt: FLAGGED_AT, now: () => NOW })).rejects.toMatchObject({ status: 401 });
    await appeal(store);
    await expect(appeal(store)).rejects.toMatchObject({ status: 409 });
  });

  it("only a Mayor can rule, once", async () => {
    const store = createAppealStore();
    await appeal(store);
    await expect(rule(store, "overturned", notMayor)).rejects.toMatchObject({ status: 403 });
    const a = await rule(store, "overturned");
    expect(a).toMatchObject({ status: "overturned", ruledBy: mayor.address.toLowerCase() });
    await expect(rule(store, "upheld")).rejects.toMatchObject({ status: 409 });
  });

  it("enforces the 10-day appeal window", async () => {
    const flaggedAt = 1_700_000_000;
    // `opts` is an object so an explicit `{ flaggedAt: undefined }` is not replaced by a default.
    const at = async (offset, opts = { flaggedAt }) => {
      const now = flaggedAt + offset;
      const dl = now + 600;
      const signature = await flaggedWallet.signTypedData(appealTypedData({ wallet: flaggedWallet.address, round: 1, reason, deadline: dl }));
      return submitAppeal(createAppealStore(), { wallet: flaggedWallet.address, round: 1, reason, deadline: dl, signature }, { flagged, ...opts, now: () => now });
    };
    expect(APPEAL_WINDOW_SECONDS).toBe(10 * DAY);
    const day9 = await at(9 * DAY);
    expect(day9.status).toBe("open");
    expect(day9.windowClosesAt).toBe(new Date((flaggedAt + 10 * DAY) * 1000).toISOString());
    await expect(at(10 * DAY)).resolves.toMatchObject({ status: "open" });
    await expect(at(10 * DAY + 1)).rejects.toMatchObject({ status: 410, message: "appeal window closed (10 days after the flag was published)" });
    await expect(at(0, {})).rejects.toMatchObject({ status: 500, message: "flag publish time unknown" });
    await expect(at(0, { flaggedAt: undefined })).rejects.toMatchObject({ status: 500, message: "flag publish time unknown" });
    await expect(at(0, { flaggedAt: null })).rejects.toMatchObject({ status: 500, message: "flag publish time unknown" });
  });

  it("counts false positives", async () => {
    const store = createAppealStore();
    await appeal(store);
    await rule(store, "overturned");
    expect(scoutStats(store.all(), 10, 1)).toEqual({ flagged: 10, appealed: 1, open: 0, upheld: 0, overturned: 1, falsePositiveRate: 0.1 });
    expect(scoutStats([], 0).falsePositiveRate).toBe(0);
  });
});
