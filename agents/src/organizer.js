import { getAddress, isAddress, verifyMessage, zeroAddress, decodeAbiParameters } from "viem";
import { buildTree, toClaimsFile } from "./merkle.js";
import { lookupAll, clusterByFunder } from "./scout.js";
import { loadWeights, scoreWallets, partitionByBand } from "./risk.js";
import { campaignOf } from "./privacy.js";
import { vaultAbi } from "./vault.js";
import { TUSD8, EXPLORER, requireChain } from "./config.js";
import { db } from "./vercel-db.js";

const MAX_BYTES = 8192;
const lower = x => String(x).toLowerCase();
const same = (x,y) => lower(x) === lower(y);
const hash = x => /^0x[0-9a-f]{64}$/i.test(x ?? "");
const validAddress = x => typeof x === "string" && isAddress(x) && !same(x, zeroAddress);
function known(text, status=400) { return Object.assign(new Error(text), { publicMessage: text, status }); }
const json = (value, status=200) => Response.json(value, { status, headers: { "cache-control": "no-store" } });

export function claimBundle(entries) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 20) throw known("Enter 1 to 20 recipients.");
  const seen = new Set();
  const list = entries.map(e => {
    if (!validAddress(e?.address) || typeof e?.amount !== "string" || !/^[1-9][0-9]{0,10}$/.test(e.amount)) throw known("Invalid recipient address or allocation.");
    const address = getAddress(e.address);
    if (seen.has(address)) throw known("Duplicate recipient address.");
    seen.add(address);
    return { address, amount: e.amount };
  });
  const claims = toClaimsFile(buildTree(list));
  return { list, claims, max: list.reduce((m,e) => BigInt(e.amount) > m ? BigInt(e.amount) : m, 0n) };
}
export function publishMessage({ owner, vault, deployHash, root, expires }) {
  return ["DropTown: publish the first testnet round", "Aevum chain: 44005", "Organizer: " + getAddress(owner),
    "Vault: " + getAddress(vault), "Deployment: " + lower(deployHash), "Approved root: " + lower(root),
    "Expires: " + expires].join("\n");
}
async function body(request) {
  if (!request.body) throw known("JSON body required.");
  const reader = request.body.getReader();
  let bytes = 0, out = "";
  const decoder = new TextDecoder();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) { await reader.cancel(); throw known("Request is too large.", 413); }
    out += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(out + decoder.decode()); } catch { throw known("Invalid JSON."); }
}
async function tables(sql) {
  await sql`CREATE TABLE IF NOT EXISTS droptown_courier (
    campaign text PRIMARY KEY, bundle jsonb NOT NULL, state jsonb NOT NULL DEFAULT '{}'::jsonb
  )`;
  await sql`CREATE TABLE IF NOT EXISTS droptown_wallet_launch (
    singleton integer PRIMARY KEY CHECK(singleton = 1), vault text NOT NULL, deploy_block bigint NOT NULL,
    deploy_hash text NOT NULL, root text NOT NULL, campaign text NOT NULL
  )`;
}
export async function currentWalletLaunch() {
  const sql = db();
  const exists = await sql`SELECT to_regclass('droptown_wallet_launch') IS NOT NULL AS present`;
  if (!exists[0]?.present) return null;
  const [row] = await sql`SELECT vault, deploy_block, deploy_hash, root FROM droptown_wallet_launch WHERE singleton = 1`;
  return row ?? null;
}
export async function organizerRoute(request, { publicClient, owner, courier, bytecode, legacyBytecode, manualVault }) {
  try {
    if (!validAddress(owner) || !validAddress(courier) || manualVault) return json({ error: "Wallet setup is not enabled for this deployment." }, 503);
    const path = new URL(request.url).pathname;
    if (path === "/organizer/config" && request.method === "GET") return json({ owner: getAddress(owner), courier: getAddress(courier), chainId: 44005 });
    if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);
    const data = await body(request);
    if (!data || typeof data !== "object") throw known("Invalid request.");
    const { list, claims, max } = claimBundle(data.entries);
    if (path === "/organizer/prepare") return json({ root: claims.root, total: claims.total, max: max.toString() });
    if (path !== "/organizer/publish") return json({ error: "Not found." }, 404);
    const { vault, deployHash, signature, expires } = data;
    const now = Math.floor(Date.now()/1000);
    if (!validAddress(vault) || !hash(deployHash) || !/^0x[0-9a-f]{130}$/i.test(signature ?? "") ||
        !Number.isSafeInteger(expires) || expires < now || expires > now + 900) throw known("Invalid or expired publish request.");
    const message = publishMessage({ owner, vault, deployHash, root: claims.root, expires });
    if (!(await verifyMessage({ address: owner, message, signature }).catch(() => false))) throw known("Publish signature did not come from this deployment’s organizer.", 403);
    const active = await currentWalletLaunch();
    if (active) {
      if (!same(active.vault, vault) || !same(active.root, claims.root) || !same(active.deploy_hash, deployHash)) throw known("This deployment already has a published round.", 409);
      return json({ vault: getAddress(active.vault), block: String(active.deploy_block), round: 1 });
    }

    requireChain(await publicClient.getChainId());
    const [deployment, tx] = await Promise.all([publicClient.getTransactionReceipt({ hash: deployHash }), publicClient.getTransaction({ hash: deployHash })]);
    const code = [bytecode, legacyBytecode].find(b => b && tx.input?.length === b.length + 5 * 64 && lower(tx.input).startsWith(lower(b)));
    if (deployment.status !== "success" || !same(deployment.contractAddress, vault) || tx.to !== null ||
        !same(tx.from, owner) || !code) throw known("Vault does not match a deployment by this organizer.");
    const args = decodeAbiParameters(vaultAbi.find(x => x.type === "constructor").inputs, "0x" + tx.input.slice(code.length));
    if (!same(args?.[0], TUSD8) || !same(args?.[1], owner) || !same(args?.[2]?.[0], owner)) throw known("Vault constructor does not match the testnet configuration.");
    const read = (functionName, args) => publicClient.readContract({ address: getAddress(vault), abi: vaultAbi, functionName, args });
    const [round, chainRound, grant, head, paused, gas] = await Promise.all([
      read("currentRound"), read("rounds", [1n]), read("couriers", [getAddress(courier)]), publicClient.getBlock(), read("paused"), publicClient.getBalance({ address: getAddress(courier) }),
    ]);
    if (gas < 1000000000000000n) throw known("Courier needs at least 0.001 testnet tQDAY before publishing.");
    const [chainRoot, chainTotal, , deadline] = chainRound;
    const [cap, spent, perClaim, expiry] = grant;
    const total = BigInt(claims.total);
    if (round !== 1n || !same(chainRoot, claims.root) || chainTotal !== total || deadline <= head.timestamp || paused) throw known("The first round is not active with the approved recipient list.");
    if (expiry < deadline || cap !== total || spent !== 0n || perClaim !== max) throw known("Approve the scoped Courier grant before publishing.");

    const snapshotAt = Math.floor(Date.now()/1000);
    const records = await lookupAll(list.map(e => e.address), { explorer: EXPLORER, fetchImpl: url => fetch(url, { signal: AbortSignal.timeout(4500) }) });
    const clusters = clusterByFunder(records);
    const weights = loadWeights();
    const scored = scoreWallets(records, { funderClusters: clusters, snapshotAt, weights });
    const { clean, review, sybil } = partitionByBand(list, scored);
    const scoutReport = { round: 1, publishedAt: snapshotAt, generatedAt: new Date().toISOString(), clean, review, sybil, clusters, weights, scored, lookups: records, summary: null, eligibilitySource: "organizer-approved on-chain root" };
    const sql = db();
    await tables(sql);
    const normalizedVault = getAddress(vault);
    const campaign = campaignOf({ chainId: 44005, vault: normalizedVault });
    await sql.begin(async t => {
      await t`SELECT pg_advisory_xact_lock(440051)`;
      const [existing] = await t`SELECT vault, deploy_hash, root FROM droptown_wallet_launch WHERE singleton = 1`;
      if (existing) {
        if (!same(existing.vault, vault) || !same(existing.deploy_hash, deployHash) || !same(existing.root, claims.root)) throw known("This deployment already has a published round.", 409);
        return;
      }
      await t`INSERT INTO droptown_courier (campaign, bundle) VALUES (${campaign}, ${t.json({ claims, scoutReport })}) ON CONFLICT (campaign) DO NOTHING`;
      await t`INSERT INTO droptown_wallet_launch VALUES (1, ${normalizedVault}, ${deployment.blockNumber.toString()}, ${deployHash}, ${claims.root}, ${campaign})`;
    });
    return json({ vault: normalizedVault, block: deployment.blockNumber.toString(), round: 1 });
  } catch(e) {
    return json({ error: e.publicMessage ?? "Could not verify or publish the round. Check the network, then retry publishing." }, e.status ?? 503);
  }
}
