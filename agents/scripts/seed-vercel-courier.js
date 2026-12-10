// Operator-only, never deployed as an HTTP handler. Use a direct or session
// pooler DB connection to seed; don't expose the report in env vars or git.
import { readFile } from "node:fs/promises";
import { getAddress } from "viem";
import { db } from "../src/vercel-db.js";
import { campaignOf } from "../src/privacy.js";
import { requireChain, publicClient } from "../src/config.js";
import { vaultAbi } from "../src/vault.js";
import { roundConsistency } from "../src/round-guard.js";
import { reportRound } from "../src/review.js";

const [claimsFile, scoutFile] = process.argv.slice(2);
if (!claimsFile || !scoutFile) throw Error("usage: node scripts/seed-vercel-courier.js claims.json scout-report.json");
const vault = getAddress(process.env.VAULT);
const [claims, scoutReport] = await Promise.all([claimsFile, scoutFile].map(async (file) => JSON.parse(await readFile(file, "utf8"))));
const rpc = publicClient();
const chainId = await rpc.getChainId();
requireChain(chainId);
const args = { address: vault, abi: vaultAbi };
const round = Number(await rpc.readContract({ ...args, functionName: "currentRound" }));
const [root] = await rpc.readContract({ ...args, functionName: "rounds", args: [BigInt(round)] });
const checks = roundConsistency({ round, chainRoot: root, claims, report: scoutReport, reportRound });
if (!checks.claimsMatch || !checks.reportMatch) throw Error("Claim list root and Scout report must match the open Aevum round");
const campaign = campaignOf({ chainId, vault });
const sql = db();
try {
  await sql`CREATE TABLE IF NOT EXISTS droptown_courier (
    campaign text PRIMARY KEY, bundle jsonb NOT NULL, state jsonb NOT NULL DEFAULT '{}'::jsonb
  )`;
  await sql`INSERT INTO droptown_courier (campaign, bundle) VALUES (${campaign}, ${sql.json({ claims, scoutReport })})
    ON CONFLICT (campaign) DO UPDATE SET bundle = EXCLUDED.bundle`;
  console.log(`Seeded Aevum round ${round} for ${vault}; preserved campaign history.`);
} finally {
  await sql.end();
}
