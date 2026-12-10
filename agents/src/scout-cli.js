#!/usr/bin/env node
// Usage: node src/scout-cli.js candidates.json out/scout-report.json
// candidates.json: [{ "address": "0x..", "amount": "100000" }, ...]
// Report: `scored` (every wallet, with signals), `clean` (on the list), `review` (Mayors decide),
// `sybil` (flagged band only, left off the list, can appeal).
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { EXPLORER } from "./config.js";
import { lookupAll, clusterByFunder, explain } from "./scout.js";
import { loadWeights, scoreWallets, partitionByBand } from "./risk.js";

const [inFile = "candidates.json", outFile = "out/scout-report.json"] = process.argv.slice(2);
const candidates = JSON.parse(fs.readFileSync(inFile, "utf8"));
// Faucet and other shared, legitimate funders. Add more with SCOUT_IGNORE=0x..,0x..
const ignore = (process.env.SCOUT_IGNORE ?? "").split(",").filter(Boolean);

const snapshotAt = Math.floor(Date.now() / 1000);
const records = await lookupAll(candidates.map((c) => c.address), { explorer: EXPLORER });
const clusters = clusterByFunder(records, { minCluster: Number(process.env.SCOUT_MIN_CLUSTER ?? 3), ignore });
const weights = loadWeights(); // learned weights (WEIGHTS_FILE, default out/scout-weights.json), else defaults
const scored = scoreWallets(records, { funderClusters: clusters, snapshotAt, weights });
const { clean, review, sybil } = partitionByBand(candidates, scored);

let summary = null;
const hasKey = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN;
if (hasKey) {
  try {
    summary = await explain({ clusters, cleanCount: clean.length, sybilCount: sybil.length, review }, { client: new Anthropic() });
  } catch (e) {
    console.warn("LLM summary skipped:", e.message);
  }
}

const report = { round: Number(process.env.ROUND ?? 1), generatedAt: new Date().toISOString(), publishedAt: snapshotAt, weights, scored, clean, review, sybil, clusters, lookups: records, summary };
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(`Scout: ${clean.length} clean, ${review.length} to review, ${sybil.length} flagged in ${clusters.length} clusters -> ${outFile}`);
if (summary) console.log("\n" + summary);
