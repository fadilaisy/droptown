import { bytecode, legacyBytecode } from "../src/organizer-bytecode.js";
import { currentWalletLaunch, organizerRoute } from "../src/organizer.js";
import { getAddress, createWalletClient, zeroAddress } from "viem";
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


const organizerPaths = new Set(["/organizer/config", "/organizer/prepare", "/organizer/publish"]);
function courierSigner() {
    let key = String((process.env.VAULT ? process.env.COURIER_KEY : process.env.WALLET_FLOW_COURIER_KEY ?? process.env.COURIER_KEY) ?? "").trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) key = key.slice(1,-1).trim();
  if (!key) throw Error("Courier signer is not configured for this deployment.");
  if (!/^(?:0x)?[0-9a-f]{64}$/i.test(key)) throw Error("A dedicated testnet Courier signer is required.");
  return privateKeyToAccount("0x" + key.replace(/^0x/i, ""));
}
class CourierStartupError extends Error {
  constructor(stage, status = 503) {
    super(stage);
    this.stage = stage;
    this.status = status;
  }
}
async function startupStep(stage, fn) {
  try { return await fn(); }
  catch { throw new CourierStartupError(stage); }
}
let runtime;
async function initialize() {
  const registered = process.env.VAULT ? null : await startupStep("campaign-registration", currentWalletLaunch);
  if (!process.env.VAULT && !registered) throw new CourierStartupError("no-published-round", 409);
  const vault = await startupStep("vault-address", () => getAddress(process.env.VAULT ?? registered?.vault));
  const block = process.env.VAULT_FROM_BLOCK ?? registered?.deploy_block;
  if (!/^[1-9][0-9]*$/.test(block ?? "")) throw new CourierStartupError("vault-deployment-block");
  const fromBlock = BigInt(block);
  const publicClient = makePublic();
  const chainId = await startupStep("aevum-rpc", async () => {
    const id = await publicClient.getChainId();
    requireChain(id);
    return id;
  });
  const walletClient = await startupStep("courier-signer", () => createWalletClient({ account: courierSigner(), chain: aevum, transport: transport() }));
  const ctx = { chainId, vault, campaign: campaignOf({ chainId, vault }) };
  return { ctx, publicClient, walletClient, fromBlock };
}
const mayorsFor = (publicClient, vault) => () => Promise.all([0, 1, 2].map((i) => publicClient.readContract({
  address: vault, abi: vaultAbi, functionName: "mayors", args: [BigInt(i)],
}))).then(addresses => addresses.filter(address => address.toLowerCase() !== zeroAddress));

const error = (message, status) => Response.json({ error: message }, { status, headers: { "cache-control": "no-store" } });

export default {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (organizerPaths.has(path)) {
      try {
        if (!process.env.ORGANIZER_ADDRESS || process.env.VAULT) return error("Wallet setup is not enabled for this deployment.", 503);
        let signer;
        try { signer = courierSigner(); }
        catch { return error("The hosted Courier signer is missing or invalid. No wallet setup has started.", 503); }
        return await organizerRoute(request, { publicClient: path === "/organizer/publish" ? makePublic() : undefined, owner: process.env.ORGANIZER_ADDRESS, courier: signer.address, bytecode, legacyBytecode, manualVault: process.env.VAULT });
      } catch { return error("Wallet setup is temporarily unavailable.", 503); }
    }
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
        const loadClaims = () => bundle.claims;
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
        const handler = createCourierApp({ courier, loadClaims, loadReport, appeals, reviews, nonces, hits, ctx, cityFeed, cityStore, mayors: mayorsFor(publicClient, vault), explorer: EXPLORER });
        const result = await callCourier(handler, request, ip);
        return {
          result,
          state: { appeals: appeals.all(), reviews: reviews.all(), city: cityStore.snapshot(), feed: cityFeed.checkpoint(), nonces: nonces.entries(), hits: [...hits] },
        };
      });
    } catch (e) {
      const stage = e instanceof CourierStartupError ? e.stage : "campaign-storage-or-handler";
      // Log only fixed stage names: error objects may contain database URLs or RPC credentials.
      console.warn("[courier] request failed at", stage);
      if (stage === "no-published-round" && path === "/campaigns" && request.method === "GET") return Response.json({chainId:44005,campaigns:[]},{headers:{"cache-control":"no-store"}});
      if (stage === "no-published-round") return Response.json({error:"No published round. Complete organizer setup and sign Publish before claiming.",code:"NO_PUBLISHED_ROUND"},{status:409,headers:{"cache-control":"no-store"}});
      return error("Live Courier temporarily unavailable", 503);
    }
  },
};
