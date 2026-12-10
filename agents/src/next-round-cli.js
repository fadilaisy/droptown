#!/usr/bin/env node
// Plan round N+1 of the town loop.
//   VAULT=0x.. ROUND=1 FROM_BLOCK=<vault deploy block> AMOUNT=100000 \
//   node src/next-round-cli.js out/round1/scout-report.json optins.json out/round2/scout-report.json
// Then: node src/merkle-cli.js out/round2/scout-report.json out/round2/claims.json
//       and the Mayors propose/approve the new root (after round N's deadline, with a refill).
import fs from "node:fs";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { EXPLORER, TUSD8, publicClient, requireChain } from "./config.js";
import { getLogsChunked } from "./events.js";
import { lookupAll, clusterByFunder, tokenTransfersOut, explain } from "./scout.js";
import { learnFromAppeals, scoreWallets, partitionByBand, weightsFilePath } from "./risk.js";
import { claimersOf, consolidationClusters, planNextRound } from "./rounds.js";

const [prevFile, optinsFile, outFile = "out/next/scout-report.json"] = process.argv.slice(2);
const round = Number(process.env.ROUND ?? 1);
const vault = process.env.VAULT;
const token = process.env.TOKEN ?? TUSD8;
const amount = process.env.AMOUNT ?? "100000";
const ignore = [vault, ...(process.env.SCOUT_IGNORE ?? "").split(",")].filter(Boolean);

const pc = publicClient();
requireChain(await pc.getChainId());
const prev = JSON.parse(fs.readFileSync(prevFile, "utf8"));
const optins = optinsFile ? JSON.parse(fs.readFileSync(optinsFile, "utf8")) : [];

// 1. Who claimed in round N (on-chain truth)
const events = await getLogsChunked(pc, { address: vault, fromBlock: BigInt(process.env.FROM_BLOCK ?? 0), toBlock: await pc.getBlockNumber({ cacheTime: 0 }) });
const claimed = claimersOf(events, round);
const opened = events.find((e) => e.eventName === "RoundActivated" && Number(e.args.round) === round);
const sinceTs = opened ? Number((await pc.getBlock({ blockNumber: opened.blockNumber })).timestamp) : 0;

// 2. Light D: what did claimers do with the tUSD8?
const transfers = (await Promise.all(claimed.map((a) => tokenTransfersOut(a, { explorer: EXPLORER, token, sinceTs }).catch(() => [])))).flat();
const consolidation = consolidationClusters(transfers, claimed, { ignore });

// 3. Appeals a Mayor overturned are Scout false positives: those wallets come back.
const appealsFile = process.env.APPEALS_FILE ?? "out/appeals.json";
const allAppeals = fs.existsSync(appealsFile) ? JSON.parse(fs.readFileSync(appealsFile, "utf8")).appeals : [];
const overturned = allAppeals.filter((a) => a.status === "overturned" && a.round === round).map((a) => a.wallet);

// 4. Scout learns from this round's appeals (once per round): lower weights of signals that keep
// producing overturned flags. Must run BEFORE the new opt-ins are scored.
const learned = learnFromAppeals({ file: weightsFilePath(), round, appeals: allAppeals, scored: prev.scored ?? [] });

// 5. New opt-ins are scored with the learned weights: clean / review (Mayors decide) / flagged.
const fresh = optins.filter((o) => !claimed.includes(o.address.toLowerCase()));
const records = await lookupAll(fresh.map((o) => o.address), { explorer: EXPLORER });
const freshClusters = clusterByFunder(records, { ignore });
const scored = scoreWallets(records, { funderClusters: freshClusters, snapshotAt: Math.floor(Date.now() / 1000), weights: learned.weights });
const v = partitionByBand(fresh.map((o) => ({ address: o.address, amount })), scored);

const plan = planNextRound({ prev, claimed, consolidation, newSybil: v.sybil, newClean: v.clean.map((c) => c.address), amount, overturned });

let summary = null;
if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) {
  summary = await explain(
    { clusters: consolidation, cleanCount: plan.after.clean, sybilCount: plan.after.flagged, review: v.review },
    { client: new Anthropic() },
  ).catch(() => null);
}

const report = {
  round: round + 1,
  generatedAt: new Date().toISOString(),
  weights: learned.weights, // the weights the new opt-ins were scored with
  scored, // new opt-ins only
  review: v.review, // new opt-ins in the 30-59 band: off the list until a Mayor decides (review-cli.js)
  clean: plan.list, // merkle-cli reads this
  sybil: plan.sybil,
  beforeAfter: { before: plan.before, after: plan.after, newlyFlagged: plan.newlyFlagged, didNotClaim: plan.didNotClaim, reinstatedByAppeal: overturned, weightChanges: learned.changes },
  consolidation,
  summary,
};
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(`Round ${round} -> ${round + 1}: before ${plan.before.clean} clean / ${plan.before.flagged} flagged; after ${plan.after.clean} clean (${plan.after.citizens} citizens + ${plan.after.newcomers} new) / ${plan.after.flagged} flagged (${plan.newlyFlagged.length} caught by claim data) -> ${outFile}`);
