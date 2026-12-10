// Scout: flags sybil clusters by shared first funder.
// Signal: many claimant wallets whose first incoming native transfer came from the same
// (non-faucet) address, close together in time. Deterministic rules decide; the LLM only explains.

/**
 * @typedef {{ address: string, funder: string|null, fundedAt: number|null }} FundingRecord
 * @typedef {{ funder: string, members: string[], spanSeconds: number }} Cluster
 */

/** Pure clustering. Easy to unit test and to explain to judges. */
export function clusterByFunder(records, { minCluster = 3, maxSpanSeconds = 24 * 3600, ignore = [] } = {}) {
  const ignoreSet = new Set(ignore.map((a) => a.toLowerCase()));
  const groups = new Map();
  for (const r of records) {
    if (!r.funder) continue;
    const f = r.funder.toLowerCase();
    if (ignoreSet.has(f)) continue;
    if (!groups.has(f)) groups.set(f, []);
    groups.get(f).push(r);
  }
  /** @type {Cluster[]} */
  const clusters = [];
  for (const [funder, rs] of groups) {
    if (rs.length < minCluster) continue;
    const times = rs.map((r) => r.fundedAt ?? 0).sort((a, b) => a - b);
    const span = times.at(-1) - times[0];
    if (span > maxSpanSeconds) continue;
    clusters.push({ funder, members: rs.map((r) => r.address.toLowerCase()).sort(), spanSeconds: span });
  }
  clusters.sort((a, b) => b.members.length - a.members.length);
  return clusters;
}

/** Split candidates into clean and flagged, with a reason per flagged wallet. */
export function verdicts(candidates, clusters) {
  const flagged = new Map();
  for (const c of clusters) {
    for (const m of c.members) {
      flagged.set(m, `Funded by ${c.funder} together with ${c.members.length - 1} other claimants within ${Math.round(c.spanSeconds / 60)} min`);
    }
  }
  const clean = [];
  const sybil = [];
  for (const c of candidates) {
    const a = c.address.toLowerCase();
    if (flagged.has(a)) sybil.push({ ...c, address: a, reason: flagged.get(a) });
    else clean.push({ ...c, address: a });
  }
  return { clean, sybil };
}

/**
 * First funder via the Blockscout Etherscan-compatible API (no 1,000-block getLogs cap).
 * @param {string} address
 * @param {{ explorer: string, fetchImpl?: typeof fetch }} opts
 * @returns {Promise<FundingRecord>}
 */
export async function firstFunder(address, { explorer, fetchImpl = fetch }) {
  const url = `${explorer}/api?module=account&action=txlist&address=${address}&sort=asc&page=1&offset=25`;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`explorer ${res.status} for ${address}`);
  const body = await res.json();
  const txs = Array.isArray(body.result) ? body.result : [];
  const inbound = txs.find((t) => t.to?.toLowerCase() === address.toLowerCase() && BigInt(t.value ?? "0") > 0n);
  return {
    address,
    funder: inbound ? inbound.from.toLowerCase() : null,
    fundedAt: inbound ? Number(inbound.timeStamp) : null,
  };
}

/**
 * Everything the risk score needs from one Blockscout txlist call (sort asc, up to 100 txs).
 * `callSequence` is the first 5 outbound tx `to` addresses; `distinctContracts` counts distinct
 * outbound `to` addresses in the fetched page.
 * @returns {Promise<{address:string, firstTxAt:number|null, funder:string|null, fundedAt:number|null, fundingTx:string|null, callSequence:string[], distinctContracts:number}>}
 */
export async function walletHistory(address, { explorer, fetchImpl = fetch }) {
  const url = `${explorer}/api?module=account&action=txlist&address=${address}&sort=asc&page=1&offset=100`;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`explorer ${res.status} for ${address}`);
  const body = await res.json();
  const txs = Array.isArray(body.result) ? body.result : [];
  const me = address.toLowerCase();
  const inbound = txs.find((t) => t.to?.toLowerCase() === me && BigInt(t.value ?? "0") > 0n);
  const outbound = txs.filter((t) => t.from?.toLowerCase() === me && t.to);
  return {
    address,
    firstTxAt: txs.length ? Number(txs[0].timeStamp) : null,
    funder: inbound ? inbound.from.toLowerCase() : null,
    fundedAt: inbound ? Number(inbound.timeStamp) : null,
    fundingTx: inbound?.hash ?? null,
    callSequence: outbound.slice(0, 5).map((t) => t.to.toLowerCase()),
    distinctContracts: new Set(outbound.map((t) => t.to.toLowerCase())).size,
  };
}

/** Look up wallet histories with small concurrency so we stay polite to the explorer. */
export async function lookupAll(addresses, opts, concurrency = 4) {
  const out = new Array(addresses.length);
  let i = 0;
  async function worker() {
    while (i < addresses.length) {
      const k = i++;
      try {
        out[k] = await walletHistory(addresses[k], opts);
      } catch (e) {
        out[k] = { address: addresses[k], firstTxAt: null, funder: null, fundedAt: null, fundingTx: null, callSequence: [], distinctContracts: 0, error: String(e.message ?? e) };
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return out;
}

/**
 * Optional plain-English report for the Mayors. Rules already decided; Claude only explains.
 * Skipped when no Anthropic credentials are configured.
 */
export async function explain({ clusters, cleanCount, sybilCount, review = [] }, { client, model = "claude-opus-5-5" } = {}) {
  if (!client) return null;
  const response = await client.beta.messages.create({
    model,
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    system:
      "You are Scout, the sybil analyst for an airdrop on a testnet. Write a short report (max 150 words) for the 3 Mayors who must approve the claim list. Only describe the evidence given. Do not invent addresses or numbers. If `review` wallets are listed, they are borderline: summarise their evidence in one or two sentences so the Mayors can decide. End with one line: what the Mayors should check before approving.",
    messages: [
      {
        role: "user",
        content: JSON.stringify(
          {
            cleanCount,
            sybilCount,
            reviewCount: review.length,
            clusters,
            review: review.map((r) => ({ address: r.address, score: r.score, reason: r.reason, signals: r.signals })),
          },
          null,
          2,
        ),
      },
    ],
  });
  if (response.stop_reason === "refusal") return null;
  return response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim() || null;
}

/**
 * tUSD8 transfers out of `address` since `sinceTs` (Blockscout tokentx, no getLogs cap).
 * @returns {Promise<{from:string,to:string,value:string,timestamp:number}[]>}
 */
export async function tokenTransfersOut(address, { explorer, token, sinceTs = 0, fetchImpl = fetch }) {
  const url = `${explorer}/api?module=account&action=tokentx&address=${address}&contractaddress=${token}&sort=asc&page=1&offset=100`;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`explorer ${res.status} for ${address}`);
  const body = await res.json();
  const txs = Array.isArray(body.result) ? body.result : [];
  return txs
    .filter((t) => t.from?.toLowerCase() === address.toLowerCase() && Number(t.timeStamp) >= sinceTs)
    .map((t) => ({ from: t.from.toLowerCase(), to: t.to.toLowerCase(), value: t.value, timestamp: Number(t.timeStamp) }));
}
