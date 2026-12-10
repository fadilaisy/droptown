// Durable city store (P0: T2 event/storage contract + T3 persistent property registry).
// The chain stays authoritative for money. This store only remembers what the city
// needs to stay stable across refreshes, restarts and rounds:
//   - normalized events, deduplicated by a stable eventId
//   - one property per (campaign, wallet), never reassigned or reshuffled
//   - one immutable eligibility snapshot per round
// Persistence is one JSON file written atomically (tmp file + rename). No secrets are stored.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const SCHEMA_VERSION = 1;
const lc = (a) => String(a).toLowerCase();

/**
 * Turn a city event (events.js toCityEvent) into the shared event contract.
 * Chain events are keyed by tx hash + log index, so a re-fetch never doubles them.
 */
export function normalizeEvent(e, { campaignId }) {
  if (!campaignId) throw new Error("campaignId required");
  const source = e.source ?? (e.tx ? "chain" : "offchain");
  let eventId = e.eventId;
  if (!eventId) {
    if (source === "chain") {
      if (e.tx == null || e.log == null) throw new Error("chain event needs tx and log index");
      eventId = `chain:${lc(e.tx)}:${e.log}`;
    } else {
      throw new Error("off-chain event needs a durable eventId");
    }
  }
  const { kind, block, tx, log, round, account, time, ...rest } = e;
  delete rest.source;
  delete rest.eventId;
  return {
    schemaVersion: SCHEMA_VERSION,
    campaignId,
    eventId,
    type: kind,
    roundId: round ?? null,
    wallet: account ? lc(account) : null,
    block: block ?? null,
    log: log ?? null,
    timestamp: time ?? null,
    source,
    evidenceRef: tx ? lc(tx) : (e.evidenceRef ?? null),
    payload: rest,
  };
}

/** Order: chain position first (block, log), then off-chain by timestamp, then id. */
export function compareEvents(a, b) {
  const ab = a.block ?? Infinity, bb = b.block ?? Infinity;
  if (ab !== bb) return ab - bb;
  const al = a.log ?? Infinity, bl = b.log ?? Infinity;
  if (al !== bl) return al - bl;
  const at = a.timestamp ?? 0, bt = b.timestamp ?? 0;
  if (at !== bt) return at - bt;
  return a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0;
}

/**
 * Plot for the n-th property (0-based): a square spiral around the town square,
 * so existing plots never move when new ones are added.
 */
export function plotFor(n) {
  // Walk a square spiral out from (0,0); the square itself holds the Vault and agents.
  let x = 0, y = 0, dx = 1, dy = 0, leg = 1, step = 0, turns = 0;
  for (let i = 0; ; i++) {
    x += dx; y += dy; step++;
    if (i === n) return { x, y };
    if (step === leg) {
      step = 0;
      [dx, dy] = [-dy, dx];
      turns++;
      if (turns % 2 === 0) leg++;
    }
  }
}

function emptyState(campaignId) {
  return { schemaVersion: SCHEMA_VERSION, campaignId, events: [], properties: [], eligibility: {} };
}

/**
 * @param {{campaignId:string, file?:string}} p  file omitted = in-memory only (tests, simulation)
 */
export function createCityStore({ campaignId, file, initial } = {}) {
  if (!campaignId) throw new Error("campaignId required");
  let state = emptyState(campaignId);
  if (initial || (file && existsSync(file))) {
    const loaded = initial ? structuredClone(initial) : JSON.parse(readFileSync(file, "utf8"));
    if (loaded.campaignId !== campaignId) throw new Error(`store ${file} belongs to campaign ${loaded.campaignId}`);
    if (loaded.schemaVersion !== SCHEMA_VERSION) throw new Error(`unsupported store schema ${loaded.schemaVersion}`);
    state = loaded;
  }
  const ids = new Map(state.events.map((e) => [e.eventId, e]));
  const byWallet = new Map(state.properties.map((p) => [p.wallet, p]));

  function save() {
    if (!file) return;
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 1));
    renameSync(tmp, file);
  }

  /** Give a wallet its property, or return the one it already has. */
  function ensureProperty(wallet, round) {
    const w = lc(wallet);
    let p = byWallet.get(w);
    if (p) return p;
    const n = state.properties.length;
    p = { campaignId, wallet: w, propertyId: `${campaignId}:p${n + 1}`, plot: plotFor(n), createdRound: Number(round) };
    state.properties.push(p);
    byWallet.set(w, p);
    return p;
  }

  return {
    campaignId,
    /**
     * Append events; duplicates (same eventId) are ignored, except that a block time the
     * first copy lacked is filled in (replay needs it to place appeal rulings). Returns how many were new.
     */
    appendEvents(events) {
      let added = 0;
      let patched = 0;
      for (const raw of events) {
        const e = raw.schemaVersion ? raw : normalizeEvent(raw, { campaignId });
        if (e.campaignId !== campaignId) continue;
        const known = ids.get(e.eventId);
        if (known) {
          if (known.timestamp == null && e.timestamp != null) { known.timestamp = e.timestamp; patched++; }
          continue;
        }
        ids.set(e.eventId, e);
        state.events.push(e);
        if (e.wallet && (e.type === "claim" || e.type === "courier-delivery")) ensureProperty(e.wallet, e.roundId ?? 0);
        added++;
      }
      if (added) state.events.sort(compareEvents);
      if (added || patched) save();
      return added;
    },
    /**
     * Freeze who was eligible in a round. Each wallet listed gets (or keeps) its property.
     * A round snapshot is written once: a second, different write is refused so history cannot be rewritten.
     * @param {number} round
     * @param {{address:string, amount?:string, status?:string}[]} list
     */
    recordEligibility(round, list) {
      const key = String(round);
      const rows = list.map((r) => ({ wallet: lc(r.address), amount: r.amount ?? null, status: r.status ?? "eligible" }))
        .sort((a, b) => (a.wallet < b.wallet ? -1 : 1));
      const prev = state.eligibility[key];
      if (prev) {
        if (JSON.stringify(prev.rows) !== JSON.stringify(rows)) throw new Error(`eligibility for round ${round} is already recorded`);
        return prev;
      }
      for (const r of rows) ensureProperty(r.wallet, round);
      state.eligibility[key] = { round: Number(round), rows };
      save();
      return state.eligibility[key];
    },
    property: (wallet) => byWallet.get(lc(wallet)) ?? null,
    properties: () => state.properties.slice(),
    events: () => state.events.slice(),
    eligibility: (round) => state.eligibility[String(round)] ?? null,
    rounds: () => Object.keys(state.eligibility).map(Number).sort((a, b) => a - b),
    /** Read-only copy for replay and snapshots. */
    snapshot: () => structuredClone(state),
  };
}