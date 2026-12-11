// City screen data: GET /city on the Courier server (agents/src/city.js), polled over HTTP.
import { COURIER_URL, short, tusd8 } from "./aevum";

// Plus GET /city/evolution: the durable store's view (stages, stable properties, confirmed deliveries).
export async function fetchCity() {
  const [res, evo] = await Promise.all([
    fetch(`${COURIER_URL}/city`, { cache: "no-store" }),
    fetch(`${COURIER_URL}/city/evolution`, { cache: "no-store" }).catch(() => null),
  ]);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw Object.assign(new Error(body.error ?? `Courier /city ${res.status}`), {status:res.status, code:body.code});
  }
  const city = await res.json();
  city.evolution = evo?.ok ? await evo.json() : null;
  return city;
}

/** Read-only city at the end of a past round (GET /city/replay). */
export async function fetchReplay(round) {
  const res = await fetch(`${COURIER_URL}/city/replay?round=${round}`, { cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? `Courier /city/replay ${res.status}`), { recorded: body.recorded });
  return body;
}

/** Stage names (agents/src/evolution.js) in plain words. */
export const STAGES = [
  { id: "empty", label: "Open land", text: "Nothing is recorded yet." },
  { id: "foundation", label: "Foundation", text: "The vault is funded or a Courier is authorized." },
  { id: "settlement", label: "Homes", text: "Eligible wallets have a home." },
  { id: "delivery", label: "Deliveries", text: "Confirmed claims light homes." },
  { id: "review", label: "Reviews", text: "Some wallets asked for a review." },
  { id: "next-round", label: "Next round", text: "Returning homes stay; new ones are added." },
];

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
 * "Sample data" banner, and its tx hashes are not real. Statuses use the same neutral public words
 * as the live Courier (agents/src/privacy.js); there are no reasons or scores in public.
 */
export function sampleCity() {
  let seed = 20261208;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const hex = (n) => Array.from({ length: n }, () => "0123456789abcdef"[Math.floor(rnd() * 16)]).join("");
  const wallets = [];
  for (let i = 0; i < 64; i++) {
    const address = "0x" + hex(40);
    const status = rnd() < 0.48 ? "claimed" : "eligible";
    wallets.push({ address, status, citizen: rnd() < 0.55, amount: "100000", claimTx: status === "claimed" ? "0x" + hex(64) : null });
  }
  for (let i = 0; i < 8; i++) wallets.push({ address: "0x" + hex(40), status: "not eligible this round", citizen: false, amount: null, claimTx: null });
  for (let i = 0; i < 3; i++) wallets.push({ address: "0x" + hex(40), status: "under review", citizen: false, amount: null, claimTx: null });
  wallets.forEach((w, i) => (w.propertyIndex = i)); // stable homes, in the order they were created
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
  const returning = wallets.filter((w) => w.citizen).length;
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
      wallets: wallets.length, eligible, claimed: claimed.length, underReview: 3,
      citizens: returning, delivered: String(claimed.length * 100000), refilled: String(eligible * 100000), roundTotal: String(eligible * 100000),
    },
    wallets,
    feed,
    evolution: {
      mode: "simulation", simulated: true, readOnly: true, round: 2, stage: "next-round",
      stages: ["empty", "foundation", "settlement", "delivery", "review", "next-round"],
      foundation: { vaultFunded: true, courierAuthorized: true, courierRevoked: false, rootApproved: true, paused: false },
      deliveries: feed.filter((e) => e.kind === "courier-delivery").map((e) => ({ eventId: e.tx, wallet: e.account, tx: e.tx, block: e.block, gasless: true })),
      totals: { properties: wallets.length, returning, newThisRound: wallets.length - returning, claimedThisRound: claimed.length },
    },
  };
}