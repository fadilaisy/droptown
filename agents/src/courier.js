#!/usr/bin/env node
// HTTP Courier. Env: COURIER_KEY, VAULT, CLAIMS_FILE (default out/claims.json), PORT (default 8787)
//   GET  /quote/:address  -> typed data to sign
//   POST /relay           -> { account, deadline, signature } -> { hash }
//   POST /claims          -> { entries: [{ address, amount }] } organizer's list; kept only if it rebuilds to the open round's on-chain root
//   GET  /health          -> courier caps + expiry
// Public (neutral words, no reasons, scores, signals or signatures):
//   GET  /scout/:address  -> "eligible" or "not eligible this round", nothing else   GET /scout/stats -> false-positive counter
//   GET  /appeals         -> aggregate appeal counts
//   GET  /review          -> how many wallets wait for review, how many are decided
//   GET  /city            -> city screen snapshot (stable propertyIndex per wallet)
//   GET  /city/evolution  -> live city from the durable store (CITY_STORE): stages, properties, deliveries
//   GET  /city/replay?round=N -> the city as it stood at the end of round N; read-only, from a copy
// Private (signed, free, EIP-712 in the "DropCity Scout" domain):
//   GET  /view-context    -> { chainId, vault, campaign, round } what a private view is signed for
//   POST /case            -> { wallet, campaign, round, nonce, deadline, signature } CaseView -> own reason, appeal right, appeal
//   POST /mayor/cases     -> { mayor, campaign, round, nonce, deadline, signature } MayorView -> review list + appeals with details
// Writes:
//   POST /appeal          -> flagged wallet's signed appeal    POST /appeal/ruling -> a Mayor's signed ruling
//   POST /review/decision -> one Mayor's signed approve/reject for a review-band wallet
// Env VAULT_FROM_BLOCK: vault deploy block, so the feed does not scan the whole chain.
// APPEALS_FILE (default out/appeals.json) is campaign-wide: keep one file across rounds so replay keeps history.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createWalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum, transport, publicClient as makePublic, requireChain, EXPLORER } from "./config.js";
import { createCourier } from "./courier-core.js";
import { vaultAbi } from "./vault.js";
import { createAppealStore } from "./appeals.js";
import { createReviewStore, reviewFilePath } from "./review.js";
import { createCityFeed } from "./city.js";
import { createCityStore } from "./city-store.js";
import { campaignOf } from "./privacy.js";
import { createCourierApp } from "./courier-app.js";

const claimsFile = process.env.CLAIMS_FILE ?? "out/claims.json";
const scoutFile = process.env.SCOUT_REPORT ?? "out/scout-report.json";
// Before the first round there is no file yet: an empty list matches no root, so nothing is claimable.
const loadClaims = () => (fs.existsSync(claimsFile) ? JSON.parse(fs.readFileSync(claimsFile, "utf8")) : { root: null, total: "0", claims: {} }); // re-read on every use
// Write to a temp file, then rename, so a reader never sees half a list.
const saveClaims = (file) => {
  fs.mkdirSync(path.dirname(path.resolve(claimsFile)), { recursive: true });
  fs.writeFileSync(`${claimsFile}.tmp`, JSON.stringify(file, null, 2));
  fs.renameSync(`${claimsFile}.tmp`, claimsFile);
};
const loadReport = () => (fs.existsSync(scoutFile) ? JSON.parse(fs.readFileSync(scoutFile, "utf8")) : { sybil: [], review: [] });
const vault = process.env.VAULT;
const publicClient = makePublic();
const chainId = await publicClient.getChainId();
requireChain(chainId);
const walletClient = createWalletClient({ account: privateKeyToAccount(process.env.COURIER_KEY), chain: aevum, transport: transport() });
// Signature deadlines are checked by the vault against block time, so the Courier reads its clock
// from the chain (refreshed every 10 s). On Aevum this matches wall time; it also stays right on a
// chain whose clock runs ahead or behind (a local chain after a time jump, a lagging node).
let skew = 0;
const syncClock = async () => {
  try { skew = Number((await publicClient.getBlock()).timestamp) - Math.floor(Date.now() / 1000); } catch { /* keep the last value */ }
};
await syncClock();
setInterval(syncClock, 10_000).unref();
const courier = createCourier({ publicClient, walletClient, vault, claims: loadClaims, now: () => Math.floor(Date.now() / 1000) + skew });
const ctx = { chainId, vault, campaign: campaignOf({ chainId, vault }) };

const handler = createCourierApp({
  courier,
  loadClaims,
  saveClaims,
  loadReport,
  appeals: createAppealStore(process.env.APPEALS_FILE ?? "out/appeals.json"),
  reviews: createReviewStore(reviewFilePath()),
  mayors: () => Promise.all([0, 1, 2].map((i) => publicClient.readContract({ address: vault, abi: vaultAbi, functionName: "mayors", args: [BigInt(i)] }))),
  ctx,
  cityFeed: createCityFeed({ publicClient, vault, fromBlock: BigInt(process.env.VAULT_FROM_BLOCK ?? 0) }),
  cityStore: createCityStore({ campaignId: ctx.campaign, file: process.env.CITY_STORE ?? "out/city-store.json" }),
  explorer: EXPLORER,
});

http.createServer(handler).listen(Number(process.env.PORT ?? 8787), () => console.log(`Courier ${courier.courier} listening on :${process.env.PORT ?? 8787}`));