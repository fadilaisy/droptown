// One regression test per code review finding on PR #4 (fix/p0-acceptance).
import { describe, it, expect } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { getAddress } from "viem";
import { createCityStore } from "../src/city-store.js";
import { evolve, appealCases } from "../src/evolution.js";
import { syncEligibility } from "../src/city-sync.js";
import { scoutIndex } from "../src/scout-state.js";
import { buildSnapshot } from "../src/city.js";
import { createAppealStore, submitAppeal, appealTypedData } from "../src/appeals.js";
import { verifyCaseView, verifyMayorView, caseViewTypedData, mayorViewTypedData, createNonceStore, campaignOf, publicCitySnapshot, publicScoutView, privateCaseView } from "../src/privacy.js";

const W = (ch) => "0x" + ch.repeat(40);
const A = W("a"), B = W("b");
const COURIER = W("1");
const CAMPAIGN = "aevum-44005:0xvault";
const T0 = 1_800_000_000; // round 1 opens
const T2 = T0 + 7 * 86400; // round 2 opens

function store() {
  const s = createCityStore({ campaignId: CAMPAIGN });
  s.appendEvents([
    { kind: "courier-set", courier: COURIER, cap: "1", perClaimCap: "1", expiry: 9e9, block: 1, log: 0, tx: "0xc1" },
    { kind: "round-open", round: 1, root: "0xr1", total: "1", block: 2, log: 0, tx: "0xo1", time: T0 },
  ]);
  s.recordEligibility(1, [{ address: A }, { address: B }]);
  s.appendEvents([
    { kind: "courier-delivery", round: 1, account: A, amount: "1", relayer: COURIER, block: 3, log: 0, tx: "0xa1", time: T0 + 60 },
    { kind: "round-open", round: 2, root: "0xr2", total: "1", block: 10, log: 0, tx: "0xo2", time: T2 },
    { kind: "courier-revoked", courier: COURIER, by: W("9"), block: 11, log: 0, tx: "0xrv", time: T2 + 60 },
    { kind: "paused", by: W("9"), block: 12, log: 0, tx: "0xp", time: T2 + 120 },
  ]);
  return s;
}
const facts = (s, cases = []) => ({ events: s.events(), properties: s.properties(), eligibility: s.snapshot().eligibility, cases });

describe("finding 1: replay leaves out round-less events from later rounds", () => {
  it("does not show a revoke or pause that happened after round 2 opened in a round 1 replay", () => {
    const s = store();
    const live = evolve({ mode: "live", ...facts(s) });
    expect(live.foundation).toMatchObject({ courierRevoked: true, paused: true });
    const r1 = evolve({ mode: "replay", ...facts(s), uptoRound: 1 });
    expect(r1.foundation).toMatchObject({ courierRevoked: false, paused: false, courierAuthorized: true });
    expect(r1.round).toBe(1);
  });
});

describe("finding 2: replay uses the appeal state of that time", () => {
  const appeal = (status, ruledAt) => ({ wallet: B, round: 1, status, submittedAt: new Date((T0 + 3600) * 1000).toISOString(), ruledAt: ruledAt ? new Date(ruledAt * 1000).toISOString() : undefined });
  it("shows an appeal ruled after round 2 opened as still under review in round 1", () => {
    const s = store();
    const cases = appealCases([appeal("overturned", T2 + 3600)]);
    const b1 = evolve({ mode: "replay", ...facts(s, cases), uptoRound: 1 }).properties.find((p) => p.wallet === B);
    expect(b1.appeal.outcome).toBe("under review");
    const bLive = evolve({ mode: "live", ...facts(s, cases) }).properties.find((p) => p.wallet === B);
    expect(bLive.appeal).toEqual({ outcome: "reinstated", effectiveRound: 2, retroactive: false });
  });
  it("keeps a ruling made before round 2 opened", () => {
    const s = store();
    const b1 = evolve({ mode: "replay", ...facts(s, appealCases([appeal("upheld", T0 + 7200)])), uptoRound: 1 }).properties.find((p) => p.wallet === B);
    expect(b1.appeal.outcome).toBe("not reinstated");
  });
  it("hides an appeal filed after the round ended and says when history is missing", () => {
    const s = store();
    const late = appealCases([{ wallet: B, round: 1, status: "open", submittedAt: new Date((T2 + 10) * 1000).toISOString() }]);
    expect(evolve({ mode: "replay", ...facts(s, late), uptoRound: 1 }).properties.find((p) => p.wallet === B).appeal).toBeNull();
    // Same history but round 2's open time was never recorded: the ruling cannot be placed.
    const s2 = createCityStore({ campaignId: CAMPAIGN });
    s2.appendEvents([{ kind: "round-open", round: 1, root: "0xr1", total: "1", block: 2, log: 0, tx: "0xo1" }, { kind: "round-open", round: 2, root: "0xr2", total: "1", block: 10, log: 0, tx: "0xo2" }]);
    s2.recordEligibility(1, [{ address: B }]);
    const r = evolve({ mode: "replay", ...facts(s2, appealCases([appeal("overturned", T2 + 3600)])), uptoRound: 1 });
    expect(r.properties[0].appeal.outcome).toBe("not recorded");
    expect(r.historyComplete).toBe(false);
  });
  it("fills in a block time the first copy of an event lacked", () => {
    const s = createCityStore({ campaignId: CAMPAIGN });
    s.appendEvents([{ kind: "round-open", round: 2, root: "0xr2", total: "1", block: 10, log: 0, tx: "0xo2" }]);
    s.appendEvents([{ kind: "round-open", round: 2, root: "0xr2", total: "1", block: 10, log: 0, tx: "0xo2", time: T2 }]);
    expect(s.events()[0].timestamp).toBe(T2);
  });
});

describe("finding 3: a stale claim list is never frozen as a new round", () => {
  it("records only when the list's root matches the round's on-chain root", () => {
    const s = createCityStore({ campaignId: CAMPAIGN });
    const round1List = { root: "0xR1", claims: { [A]: { amount: "1" } } };
    expect(syncEligibility(s, { round: 1, claims: round1List })).toMatchObject({ recorded: false, reason: /not seen/ });
    s.appendEvents([{ kind: "round-open", round: 1, root: "0xr1", total: "1", block: 2, log: 0, tx: "0xo1" }]);
    expect(syncEligibility(s, { round: 1, claims: round1List })).toEqual({ recorded: true });
    s.appendEvents([{ kind: "round-open", round: 2, root: "0xr2", total: "1", block: 10, log: 0, tx: "0xo2" }]);
    // The Courier still has round 1's file on disk: nothing is recorded for round 2.
    expect(syncEligibility(s, { round: 2, claims: round1List })).toMatchObject({ recorded: false, reason: /root does not match/ });
    expect(s.eligibility(2)).toBeNull();
    expect(syncEligibility(s, { round: 2, claims: { root: "0xr2", claims: { [B]: { amount: "1" } } } })).toEqual({ recorded: true });
    expect(s.eligibility(2).rows.map((r) => r.wallet)).toEqual([B]);
  });
});

describe("finding 4: public endpoints stay neutral, details need a signature", () => {
  const wallet = privateKeyToAccount("0x" + "11".repeat(32));
  const other = privateKeyToAccount("0x" + "22".repeat(32));
  const mayor = privateKeyToAccount("0x" + "33".repeat(32));
  const now = 1_900_000_000;
  const scout = scoutIndex({ sybil: [{ address: wallet.address, reason: "Funded by 0xbb with 7 others", flaggedAt: now - 60 }] }, { now: () => now });

  it("strips reasons, scores and Scout's summary from the city snapshot", () => {
    const snap = buildSnapshot({
      events: [], claims: { claims: {} }, state: { round: 1n, cap: 0n, spent: 0n, perClaimCap: 0n, expiry: 1n, paused: false }, courier: COURIER,
      scout: { sybil: [{ address: wallet.address, score: 80, band: "flagged", reason: "Funded by 0xbb with 7 others" }], review: [{ address: B, score: 40, band: "review", reason: "Needs review" }], summary: "farm at 0xbb" },
    });
    const pub = publicCitySnapshot(snap);
    const text = JSON.stringify(pub);
    expect(text).not.toMatch(/Funded by|Needs review|farm|score|band|flagged|sybil/i);
    expect(pub.wallets.find((w) => w.address === B).status).toBe("under review");
    // a flagged wallet is not listed at all: being listed as "not eligible" would reveal that Scout flagged it\n    expect(pub.wallets.find((w) => w.address === wallet.address.toLowerCase())).toBeUndefined();
  });

  it("tells anyone only eligible or not eligible: no appeal right, status or window", () => {
    const flagged = publicScoutView({ address: wallet.address, round: 1, scout, onList: false });
    const stranger = publicScoutView({ address: other.address, round: 1, scout, onList: false });
    expect(flagged).toEqual(stranger); // a flagged wallet looks the same as an unknown one
    expect(flagged).toEqual({ round: 1, status: "not eligible this round" });
  });

  const nonce = (n) => "0x" + n.toString(16).padStart(64, "0");
  const ctx = { chainId: 44005, vault: "0x" + "ab".repeat(20), campaign: campaignOf({ chainId: 44005, vault: "0x" + "ab".repeat(20) }) };

  it("shows the reason, appeal right and appeal only to the wallet that signed", async () => {
    const deadline = now + 300;
    const nonces = createNonceStore();
    const signature = await wallet.signTypedData(caseViewTypedData({ ctx, wallet: wallet.address, round: 1, nonce: nonce(1), deadline }));
    const body = { wallet: wallet.address, round: 1, nonce: nonce(1), deadline, signature };
    const who = await verifyCaseView(body, { ctx, round: 1, nonces, now });
    const view = privateCaseView({ address: who, round: 1, scout, appeal: null });
    expect(view).toMatchObject({ restricted: true, reason: /Funded by/, canAppeal: true, appealStatus: null });
    const withAppeal = privateCaseView({ address: who, round: 1, scout, appeal: { status: "open", signature: "0xsig", reason: "mine" } });
    expect(withAppeal).toMatchObject({ canAppeal: false, appealStatus: "open", appeal: { reason: "mine" } });
    expect(JSON.stringify(withAppeal)).not.toMatch(/0xsig/);
    const forged = await other.signTypedData(caseViewTypedData({ ctx, wallet: wallet.address, round: 1, nonce: nonce(2), deadline }));
    await expect(verifyCaseView({ ...body, nonce: nonce(2), signature: forged }, { ctx, round: 1, nonces, now })).rejects.toMatchObject({ status: 401 });
    await expect(verifyCaseView({ ...body, deadline: now - 1 }, { ctx, round: 1, nonces, now })).rejects.toMatchObject({ status: 401 });
    await expect(verifyCaseView({ ...body, deadline: now + 3600 }, { ctx, round: 1, nonces, now })).rejects.toMatchObject({ status: 400 });
  });

  it("shows review and appeal details only to a Mayor", async () => {
    const deadline = now + 300;
    const nonces = createNonceStore();
    const sig = await mayor.signTypedData(mayorViewTypedData({ ctx, mayor: mayor.address, round: 1, nonce: nonce(3), deadline }));
    await expect(verifyMayorView({ mayor: mayor.address, round: 1, nonce: nonce(3), deadline, signature: sig }, { ctx, round: 1, nonces, mayors: [mayor.address], now })).resolves.toBe(mayor.address.toLowerCase());
    const sig2 = await other.signTypedData(mayorViewTypedData({ ctx, mayor: other.address, round: 1, nonce: nonce(4), deadline }));
    await expect(verifyMayorView({ mayor: other.address, round: 1, nonce: nonce(4), deadline, signature: sig2 }, { ctx, round: 1, nonces, mayors: [mayor.address], now })).rejects.toMatchObject({ status: 403 });
  });
});
describe("finding 5: the appeal list follows the report on disk", () => {
  it("lets a wallet flagged after start appeal, using the report it was flagged in", async () => {
    const acct = privateKeyToAccount("0x" + "44".repeat(32));
    const now = 1_900_000_000;
    const before = scoutIndex({ sybil: [], publishedAt: now - 3600 }, { now: () => now });
    expect(before.flagged.has(acct.address.toLowerCase())).toBe(false);
    // review-cli rejected the wallet: the report now lists it with its own flaggedAt.
    const after = scoutIndex({ sybil: [{ address: acct.address, reason: "Rejected after review", flaggedAt: now - 60 }], publishedAt: now - 3600 }, { now: () => now });
    expect(after.flaggedAtFor(acct.address)).toBe(now - 60);
    const deadline = now + 600;
    const reason = "This is my only wallet, please check again.";
    const signature = await acct.signTypedData(appealTypedData({ wallet: getAddress(acct.address), round: 1, reason, deadline }));
    const store = createAppealStore(null);
    const a = await submitAppeal(store, { wallet: acct.address, round: 1, reason, deadline, signature }, { flagged: after.flagged, flaggedAt: after.flaggedAtFor(acct.address), now: () => now });
    expect(a.status).toBe("open");
    // A wallet the new report no longer flags cannot appeal.
    const cleared = scoutIndex({ sybil: [] }, { now: () => now });
    await expect(submitAppeal(createAppealStore(null), { wallet: acct.address, round: 1, reason, deadline, signature }, { flagged: cleared.flagged, flaggedAt: now - 60, now: () => now })).rejects.toMatchObject({ status: 400 });
  });
});

describe("finding 6: a Courier authorized again is not shown as revoked", () => {
  const state = { round: 1n, cap: 1n, spent: 0n, perClaimCap: 1n, expiry: 9_000_000_000n, paused: false };
  it("uses the latest set/revoke event", () => {
    const ev = [
      { kind: "courier-set", courier: COURIER, block: 1, tx: "0x1" },
      { kind: "courier-revoked", courier: COURIER, block: 2, tx: "0x2" },
    ];
    expect(buildSnapshot({ events: ev, claims: { claims: {} }, state, courier: COURIER }).courier.revoked).toBe(true);
    const again = [...ev, { kind: "courier-set", courier: COURIER, block: 3, tx: "0x3" }];
    expect(buildSnapshot({ events: again, claims: { claims: {} }, state, courier: COURIER }).courier.revoked).toBe(false);
    expect(buildSnapshot({ events: again, claims: { claims: {} }, state: { ...state, expiry: 0n }, courier: COURIER }).courier.revoked).toBe(true);
  });
  it("evolve() agrees", () => {
    const s = store();
    s.appendEvents([{ kind: "courier-set", courier: COURIER, cap: "1", perClaimCap: "1", expiry: 9e9, block: 13, log: 0, tx: "0xc2" }]);
    expect(evolve({ mode: "live", ...facts(s) }).foundation).toMatchObject({ courierAuthorized: true, courierRevoked: false });
  });
});