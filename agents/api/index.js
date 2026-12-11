import { getAddress, createWalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum, transport, publicClient as makePublic, requireChain, EXPLORER } from "../src/config.js";
import { createCourier } from "../src/courier-core.js";
import { createCourierApp } from "../src/courier-app.js";
import { createAppealStore } from "../src/appeals.js";
import { createReviewStore } from "../src/review.js";
import { createCityFeed } from "../src/city.js";
import { createCityStore } from "../src/city-store.js";
import { campaignOf, createNonceStore } from "../src/privacy.js";
import { vaultAbi } from "../src/vault.js";
import { db, withCampaign } from "../src/vercel-db.js";
import { courierPath, callCourier } from "../src/web-http.js";

let runtime;
async function initialize() {
  const vault = getAddress(process.env.VAULT);
  if (!/^[1-9][0-9]*$/.test(process.env.VAULT_FROM_BLOCK ?? "")) throw Error("VAULT_FROM_BLOCK required");
  const fromBlock = BigInt(process.env.VAULT_FROM_BLOCK);
  const publicClient = makePublic();
  const chainId = await publicClient.getChainId();
  requireChain(chainId);
  const walletClient = createWalletClient({ account: privateKeyToAccount(process.env.COURIER_KEY), chain: aevum, transport: transport() });
  const ctx = { chainId, vault, campaign: campaignOf({ chainId, vault }) };
  return { ctx, publicClient, walletClient, fromBlock };
}
const mayorsFor = (publicClient, vault) => () => Promise.all([0, 1, 2].map((i) => publicClient.readContract({
  address: vault, abi: vaultAbi, functionName: "mayors", args: [BigInt(i)],
})));

const error = (message, status) => Response.json({ error: message }, { status, headers: { "cache-control": "no-store" } });

export default {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (!courierPath(path)) return error("not found", 404);
    if (!["GET", "POST", "OPTIONS"].includes(request.method)) return error("method not allowed", 405);
    if (request.method === "OPTIONS") return new Response(null, {
      status: 204,
      headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type" },
    });
    try {
      runtime ??= initialize().catch((e) => { runtime = undefined; throw e; });
      const { ctx, publicClient, walletClient, fromBlock } = await runtime;
      const { vault, campaign } = ctx;
      const ip = (request.headers.get("x-vercel-forwarded-for") ?? "unknown").split(",")[0].trim();
      return await withCampaign(db(), campaign, async ({ bundle, state = {} }) => {
        let newClaims; // set by POST /claims after the Courier checked it against the on-chain root
        const loadClaims = () => newClaims ?? bundle.claims;
        const saveClaims = (file) => { newClaims = file; };
        const loadReport = () => bundle.scoutReport;
        const courier = createCourier({ publicClient, walletClient, vault, claims: loadClaims, receiptTimeout: 45_000 });
        const appeals = createAppealStore(undefined, state.appeals);
        const reviews = createReviewStore(undefined, state.reviews);
        const cityFeed = createCityFeed({ publicClient, vault, fromBlock, checkpoint: state.feed });
        const cityStore = createCityStore({ campaignId: campaign, initial: state.city });
        const nonces = createNonceStore({ initial: state.nonces });
        const now = Date.now();
        const hits = new Map((state.hits ?? []).map(([k, ts]) => [k, ts.filter((t) => now - t < 60_000)]).filter(([, ts]) => ts.length));
        if (hits.size >= 2500 && !hits.has(ip + ":r") && !hits.has(ip + ":w")) return { result: error("slow down", 429) };
        const handler = createCourierApp({ courier, loadClaims, saveClaims, loadReport, appeals, reviews, nonces, hits, ctx, cityFeed, cityStore, mayors: mayorsFor(publicClient, vault), explorer: EXPLORER });
        const result = await callCourier(handler, request, ip);
        return {
          result,
          bundle: newClaims ? { ...bundle, claims: newClaims } : undefined,
          state: { appeals: appeals.all(), reviews: reviews.all(), city: cityStore.snapshot(), feed: cityFeed.checkpoint(), nonces: nonces.entries(), hits: [...hits] },
        };
      });
    } catch {
      return error("Live Courier temporarily unavailable", 503);
    }
  },
};
