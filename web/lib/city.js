// City screen data: GET /city on the Courier server (agents/src/city.js), polled over HTTP.
import { COURIER_URL, short, tusd8 } from "./aevum";

export async function fetchCity() {
  const res = await fetch(`${COURIER_URL}/city`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Courier /city ${res.status}`);
  return res.json();
}

export const POLL_MS = 4000;

const amt = (u) => `${Number(tusd8(u))} tUSD8`;

/** One feed row per vault event: which agent, what happened, in plain words. */
export function describe(e, courier) {
  switch (e.kind) {
    case "courier-delivery":
      return { agent: "Courier", glyph: "→", text: `Delivered ${amt(e.amount)} → ${short(e.account)}` };
    case "claim":
      return { agent: "Courier", glyph: "→", text: `${short(e.account)} claimed ${amt(e.amount)} (paid own gas)` };
    case "mayor-proposal":
      return { agent: "Mayor", glyph: "✓", text: `${short(e.by)} proposed ${["a new round", "a Courier role", "unpause"][e.action] ?? `action ${e.action}`} (#${e.id})` };
    case "mayor-approval":
      return { agent: "Mayor", glyph: "✓", text: `Proposal #${e.id} approved, ${e.approvals} of 3 signed` };
    case "round-open":
      return { agent: "Mayor", glyph: "✓", text: `Gate open: round ${e.round} list is live (${amt(e.total)})` };
    case "courier-set":
      return { agent: "Mayor", glyph: "✓", text: `Courier ${short(e.courier)} allowed up to ${amt(e.cap)}, max ${amt(e.perClaimCap)} per claim` };
    case "courier-revoked":
      return { agent: "Mayor", glyph: "✕", text: `Courier ${short(e.courier)} revoked by ${short(e.by)}` };
    case "paused":
      return { agent: "Mayor", glyph: "⏸", text: `Vault paused by ${short(e.by)}` };
    case "unpaused":
      return { agent: "Mayor", glyph: "▶", text: "Vault unpaused (2 of 3)" };
    case "factory-refill":
      return { agent: "Factory", glyph: "▮", text: `Vault refilled with ${amt(e.amount)}` };
    case "swept":
      return { agent: "Factory", glyph: "↺", text: `Round ${e.round} closed, ${amt(e.amount)} back to treasury` };
    default:
      return { agent: "Vault", glyph: "•", text: e.kind };
  }
}

export const AGENT_COLOR = { Courier: "var(--route)", Mayor: "var(--success)", Factory: "var(--lit)", Scout: "var(--sybil)", Vault: "var(--ink-3)" };

/**
 * Sample town for `/city?sample=1` (rehearsal without a chain). Every screen that uses it shows a
 * "Sample data" banner, and its tx hashes are not real.
 */
export function sampleCity() {
  let seed = 20261208;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const hex = (n) => Array.from({ length: n }, () => "0123456789abcdef"[Math.floor(rnd() * 16)]).join("");
  const wallets = [];
  const farm = "0xbb02" + hex(32) + "19fe";
  for (let i = 0; i < 64; i++) {
    const address = "0x" + hex(40);
    const r = rnd();
    const status = r < 0.48 ? "claimed" : "waiting";
    wallets.push({ address, status, citizen: rnd() < 0.55, amount: "100000", score: Math.floor(rnd() * 20), band: "clean", reason: null, claimTx: status === "claimed" ? "0x" + hex(64) : null });
  }
  for (let i = 0; i < 8; i++) {
    wallets.push({ address: "0x" + hex(40), status: "flagged", citizen: false, amount: null, score: 80, band: "flagged",
      reason: `Flagged (score 80): wallet was funded by the same address as 7 other claimants and became active within 10 minutes of other wallets in its group.`, claimTx: null, funder: farm });
  }
  for (let i = 0; i < 3; i++) {
    wallets.push({ address: "0x" + hex(40), status: "review", citizen: false, amount: null, score: 40, band: "review", reason: "Needs review (score 40): wallet was funded by the same address as 2 other claimants.", claimTx: null });
  }
  wallets.sort((a, b) => (a.address < b.address ? -1 : 1));
  const claimed = wallets.filter((w) => w.status === "claimed");
  const eligible = wallets.filter((w) => w.amount).length;
  const courier = "0xc0c0" + hex(32) + "a11e";
  const now = Math.floor(Date.now() / 1000);
  const feed = claimed.slice(0, 6).map((w, i) => ({ kind: "courier-delivery", round: 2, account: w.address, amount: "100000", relayer: courier, tx: w.claimTx, block: 900 - i * 7, time: now - 40 - i * 75 }));
  feed.push(
    { kind: "round-open", round: 2, root: "0x" + hex(64), total: String(eligible * 100000), tx: "0x" + hex(64), block: 820, time: now - 900 },
    { kind: "mayor-approval", id: 3, approvals: 2, by: "0x" + hex(40), tx: "0x" + hex(64), block: 818, time: now - 960 },
    { kind: "factory-refill", from: "0x" + hex(40), amount: String(eligible * 100000), tx: "0x" + hex(64), block: 810, time: now - 1100 },
  );
  return {
    sample: true,
    chainId: 44005,
    vault: "0x" + hex(40),
    explorer: "https://explorer-test.qday.info",
    head: 905,
    round: 2,
    paused: false,
    courier: { address: courier, cap: "5000000", spent: String(claimed.length * 100000), perClaimCap: "100000", expiry: now + 7 * 86400, revoked: false },
    totals: {
      wallets: wallets.length, eligible, claimed: claimed.length, flagged: 8, review: 3,
      citizens: wallets.filter((w) => w.citizen).length, delivered: String(claimed.length * 100000), refilled: String(eligible * 100000), roundTotal: String(eligible * 100000),
    },
    scoutSummary: "Scout found one farm of 8 wallets funded by 0xbb02…19fe within 10 minutes. 3 wallets go to a Mayor for review.",
    wallets,
    feed,
  };
}
