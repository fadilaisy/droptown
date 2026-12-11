// UI end-to-end check of the city screen against a local chain + Courier.
//   anvil --chain-id 44005 --hardfork shanghai &
//   cd agents && node scripts/local-demo.js $(node ../web/e2e/city.e2e.mjs --addresses)
//   (agents) set -a; . out/local.env; set +a; COURIER_KEY=$COURIER_KEY VAULT=$VAULT node src/courier.js &
//   (web) NEXT_PUBLIC_RPC_URL=http://127.0.0.1:8545 next dev &
//   node e2e/city.e2e.mjs   (SCOUT_REPORT=../agents/out/scout-report.json)
// Seeds a test Scout report (8 flagged wallets, local only), relays 5 claims through the Courier,
// then checks the city: stats, lit windows, the feed, no public Scout reasons, and "Your house".
import fs from "node:fs";
import { createRequire } from "node:module";
import { privateKeyToAccount } from "viem/accounts";

const keys = Array.from({ length: 20 }, (_, i) => "0x" + (0xa0 + i).toString(16).repeat(32));
const accounts = keys.map((k) => privateKeyToAccount(k));
if (process.argv.includes("--addresses")) {
  console.log(accounts.map((a) => a.address).join(" "));
  process.exit(0);
}

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH)); }

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const COURIER = process.env.COURIER_URL ?? "http://localhost:8787";
const SHOTS = process.env.SHOTS ?? "e2e/shots";
const REPORT = process.env.SCOUT_REPORT ?? "../agents/out/scout-report.json";
const ok = (cond, msg) => { if (!cond) throw new Error("FAIL: " + msg); console.log("ok -", msg); };
const city = async () => (await fetch(`${COURIER}/city`)).json();

// 1. Seed a Scout report: 8 wallets funded by one address (test data, local chain only).
const farm = "0x" + "bb02".repeat(10);
const flagged = Array.from({ length: 8 }, (_, i) => privateKeyToAccount("0x" + (0xc0 + i).toString(16).repeat(32)).address);
fs.writeFileSync(REPORT, JSON.stringify({
  round: 1,
  generatedAt: new Date().toISOString(),
  scored: [],
  clean: accounts.map((a) => ({ address: a.address, amount: "100000" })),
  review: [],
  sybil: flagged.map((address) => ({ address, score: 80, band: "flagged", reason: `Flagged (score 80): wallet was funded by the same address as 7 other claimants.`, funder: farm })),
  clusters: [{ funder: farm, members: flagged }],
  summary: null,
}, null, 2));

let snap = await city();
const eligibleTotal = snap.totals.eligible;
ok(eligibleTotal >= 20, `/city sees the claim list (got ${eligibleTotal} eligible)`);
ok(!("flagged" in snap.totals), "public totals do not count or label restricted wallets");

const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const user = accounts[19]; // on the list; the claim e2e uses accounts[11] (0xabab…)
  const c0 = snap.totals.claimed;
  const fresh = accounts.slice(0, 19).filter((a) => snap.wallets.find((w) => w.address === a.address.toLowerCase())?.status === "eligible" && a !== accounts[11]).slice(0, 5);
  ok(fresh.length === 5, "five unclaimed wallets to relay for");
  await p.exposeFunction("__signCityClaim", async json => {
    const td = JSON.parse(json);
    delete td.types.EIP712Domain;
    const m = td.message;
    return user.signTypedData({ ...td, message: { ...m, round: BigInt(m.round), amount: BigInt(m.amount), deadline: BigInt(m.deadline) } });
  });
  await p.addInitScript(({ address }) => {
    window.citySignRequests = 0;
    window.ethereum = {
      on() {}, removeListener() {},
      async request({ method, params }) {
        if (method === "eth_requestAccounts" || method === "eth_accounts") return [address];
        if (method === "eth_chainId") return "0xabe5";
        if (method === "eth_signTypedData_v4") { window.citySignRequests++; return window.__signCityClaim(params[1]); }
        throw new Error("unsupported " + method);
      },
    };
  }, { address: user.address });
  await p.goto(`${BASE}/city`);
  await p.locator(".city-art svg").waitFor();
  await p.getByText(`${c0} / ${eligibleTotal}`).waitFor();
  ok(true, `stats show ${c0} / ${eligibleTotal} claimed before the new claims`);
  ok(await p.locator('[data-layer="ground-roads"]').count() === 1, "ground roads are always present");
  ok(await p.locator('[data-flight]').count() === 0, "historical receipts do not animate on initial load");
  ok(await p.locator('[data-pin="sybil"]').count() === 0, "restricted wallets get no public pin");
  await p.screenshot({ path: `${SHOTS}/city-0-before.png` });

  // 2. Five wallets claim through the Courier (gasless).
  for (const a of fresh) {
    const q = await (await fetch(`${COURIER}/quote/${a.address}`)).json();
    const m = q.typedData.message;
    const signature = await a.signTypedData({ ...q.typedData, message: { ...m, round: BigInt(m.round), amount: BigInt(m.amount), deadline: BigInt(m.deadline) } });
    const r = await fetch(`${COURIER}/relay`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ account: a.address, deadline: q.deadline, signature }) });
    ok(r.ok, `Courier relayed claim for ${a.address.slice(0, 8)}`);
  }
  await p.getByText(`${c0 + 5} / ${eligibleTotal}`).waitFor({ timeout: 15_000 });
  ok(true, `city updates to ${c0 + 5} / ${eligibleTotal} within one polling cycle`);
  ok(await p.locator('.win[data-state="claimed"]').count() >= c0 + 5, "claimed windows are lit");
  ok(await p.locator('[data-testid="feed"]').getByText(/Delivered 0.1 tUSD8/).count() >= 5, "feed shows the five Courier deliveries");
  const flight = p.locator("[data-flight-path]").first();
  await flight.waitFor({ state: "attached", timeout: 5000 });
  ok(await flight.evaluate(path => path.getAttribute("d").startsWith("M190 284 C") && path.closest("#air-routes") !== null), "confirmed Courier uses raised direct route, not ground roads");
  await p.screenshot({ path: `${SHOTS}/city-1-claims.png` });
  await p.waitForFunction(() => document.querySelectorAll("[data-flight]").length === 0, undefined, { timeout: 10000 });
  ok(await p.locator('[data-layer="ground-roads"]').count() === 1, "ground roads persist after flight cleanup");

  // 3. Scout's reasons are private: nothing in the public city names them.
  snap = await city();
  ok(!JSON.stringify(snap).match(/same address|score|band|sybil|flagged/i), "/city carries no reasons, scores or restriction labels");
  ok(!(await p.locator("body").innerText()).includes("same address"), "the city screen shows no Scout reason");
  await p.screenshot({ path: `${SHOTS}/city-2-neutral.png` });

  // 4. Your house for the connected wallet.
  const house = p.locator('[data-testid="your-house"]');
  ok(await house.getByText("Can claim").isVisible(), "Your house shows the connected wallet can claim");
  ok(await house.getByRole("link", { name: "Claim gasless" }).isVisible(), "Claim gasless is accessible from the city");
  ok(await p.locator('[data-pin="you"]').count() === 1, "your window is marked ⌂ in the city");

  // Claim via the shared city panel against the real local-chain Courier.
  await house.getByRole("link", { name: "Claim gasless" }).click();
  const panel = p.getByTestId("claim-drawer");
  // Inject one transient rate-limit response; retry must use the same
  // signature and then reach the actual local-chain Courier.
  let relayAttempts = 0;
  await p.route("**/relay", async route => {
    relayAttempts++;
    if (relayAttempts === 1) return route.fulfill({
      status: 429, json: { error: "slow down" },
      headers: { "access-control-allow-origin": "*" }
    });
    return route.continue();
  });
  await panel.getByRole("button", { name: "Claim with MetaMask" }).click();
  await panel.getByTestId("state-paused").waitFor();
  ok(await panel.getByText(/Courier is busy/).isVisible(), "rate-limited claim is retryable");
  ok(await p.evaluate(() => window.citySignRequests) === 1, "first delivery attempt used one signature");
  await panel.getByRole("button", { name: "Retry delivery" }).click();
  try {
    await panel.getByRole("heading", { name: "Claim confirmed" }).waitFor({ timeout: 20000 });
  } catch (e) {
    console.error("Claim panel on failure:", await panel.innerText());
    throw e;
  }
  ok(relayAttempts === 2, "retry sent exactly one additional relay request");
  ok(new URL(p.url()).pathname === "/city", "claim stays in the city");
  ok(await p.evaluate(() => window.citySignRequests) === 1, "gasless claim needs exactly one signature");
  ok(await panel.getByRole("link", { name: /View transaction in explorer/ }).isVisible(), "confirmed claim has a real receipt link");
  await panel.getByRole("button", { name: "See your home in the city" }).click();
  await house.getByText(/Your window is lit/).waitFor({ timeout: 15000 });
  ok(!(await panel.isVisible()), "receipt closes back to the same city");
  const confirmed = await city();
  ok(confirmed.wallets.find(w => w.address === user.address.toLowerCase())?.status === "claimed", "city reflects confirmed local-chain state");

  // 5. Sample town (rehearsal mode) is clearly labelled.
  await p.goto(`${BASE}/city?sample=1`);
  ok(await p.locator('[data-testid="sample-banner"]').isVisible(), "sample town shows the Sample data banner");
  await p.locator(".city-art svg").waitFor();
  const statusCard = p.getByTestId("example-payout");
  const map = p.getByTestId("city");
  const demoTower = p.getByTestId("tower-panel");
  await p.getByRole("button", { name: "Fund the vault" }).press("Enter");
  await statusCard.getByRole("heading", { name: "Vault funded" }).waitFor();
  await p.getByText("Factory · Funded", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Approve the round" }).click();
  await statusCard.getByRole("heading", { name: "Round approved" }).waitFor();
  await p.getByText("Mayor Hall · Approved", { exact: true }).waitFor();
  await p.getByRole("button", { name: "Send the demo payout" }).click();
  const result = statusCard.getByRole("heading", { name: "Sample payout delivered" });
  await result.waitFor();
  ok(await result.evaluate((node) => document.activeElement === node), "the sample result receives focus");
  ok(await demoTower.count() === 0, "the demo does not open unrelated wallet addresses");
  await p.getByTestId("house-marker").waitFor();
  ok(await p.locator('[data-pod]').count() === 0, "simulation does not trigger live Courier data");
  ok((await p.locator("[data-demo-flight-path]").getAttribute("d")).startsWith("M190 284 C"), "demo shares the direct vault flight geometry");
  ok(await p.getByRole("link", { name: "Claim", exact: true }).count() === 0, "sample demo offers no live claim link");
  ok(await p.getByRole("button", { name: "Connect wallet" }).count() === 0, "sample demo offers no live wallet control");
  await p.getByRole("button", { name: "Find recipient on the map" }).click();
  ok(await p.getByRole("region", { name: "City map" }).evaluate((node) => document.activeElement === node), "map exploration is optional");
  await p.getByRole("link", { name: "City", exact: true }).click();
  ok(new URL(p.url()).searchParams.get("sample") === "1", "City navigation preserves sample mode");
  const desktopMap = await map.boundingBox();
  const desktopStatus = await statusCard.boundingBox();
  const beside = desktopMap.x + desktopMap.width < desktopStatus.x && desktopStatus.y < desktopMap.y + desktopMap.height && desktopMap.y < desktopStatus.y + desktopStatus.height;
  ok(beside, "desktop puts claimer status beside the map");
  await p.screenshot({ path: `${SHOTS}/city-3-sample.png` });
  await p.setViewportSize({ width: 390, height: 844 });
  const mobileMap = await map.boundingBox();
  const mobileStatus = await statusCard.boundingBox();
  ok(mobileStatus.y > mobileMap.y, "mobile puts claimer status below the map");
  ok(await p.evaluate(() => document.documentElement.scrollWidth === window.innerWidth), "City fits mobile without horizontal scrolling");
  const picker = p.getByRole("combobox", { name: "Browse towers" });
  const towerValue = await p.locator("[data-tower]").first().getAttribute("data-tower");
  await picker.focus();
  await picker.selectOption(towerValue);
  await demoTower.waitFor();
  ok(await picker.evaluate((node) => document.activeElement === node), "mobile tower picker keeps focus when the selection changes");
  await p.locator(`[data-tower="${towerValue}"][aria-pressed="true"]`).waitFor();
  ok(true, "selecting a tower also highlights it on the map");
  await demoTower.getByRole("button", { name: "Close tower details" }).press("Escape");
  ok(await picker.evaluate((node) => document.activeElement === node && node.value === ""), "Escape closes the panel and resets focus to the picker");
  await ctx.close();
} finally {
  await browser.close();
}
console.log("city e2e passed");
