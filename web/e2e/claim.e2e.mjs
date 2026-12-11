// UI end-to-end check of the claim page against a local chain + Courier.
// Prereqs: anvil (chain 44005), `node scripts/local-demo.js <user>` in agents/, Courier running, `next dev`.
//   node e2e/claim.e2e.mjs
// A tiny EIP-1193 wallet is injected; it signs with a test key inside Node.
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH)); }
import { privateKeyToAccount } from "viem/accounts";
import { execFileSync } from "node:child_process";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SHOTS = process.env.SHOTS ?? "e2e/shots";
const user = privateKeyToAccount("0x" + "ab".repeat(32)); // on the list, holds 0 tQDAY
const stranger = privateKeyToAccount("0x" + "cd".repeat(32)); // not on the list

// Seed two Scout flags so the appeal path and the false-positive counter are exercised.
const REPORT = process.env.SCOUT_REPORT ?? "../agents/out/scout-report.json";
const now = Math.floor(Date.now() / 1000);
fs.writeFileSync(REPORT, JSON.stringify({
  round: 1,
  generatedAt: new Date().toISOString(),
  publishedAt: now,
  scored: [],
  clean: [],
  review: [],
  sybil: [
    { address: stranger.address, reason: "Funded by 0xbb with 7 others", flaggedAt: now - 60 },
    { address: "0x" + "ee".repeat(20), reason: "Funded by 0xbb with 7 others", flaggedAt: now - 60 },
  ],
  summary: null,
}, null, 2));

async function page(browser, { account, chainId = 44005, reject = false, rejectFirstSwitch = false }) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  await p.exposeFunction("__sign", async (json) => {
    if (reject) return { error: { code: 4001, message: "User rejected the request." } };
    const td = JSON.parse(json);
    delete td.types.EIP712Domain;
    const m = td.message;
    const big = (x) => (x === undefined ? undefined : BigInt(x));
    const message = td.primaryType === "Claim"
      ? { ...m, round: big(m.round), amount: big(m.amount), deadline: big(m.deadline) }
      : { ...m, round: big(m.round), deadline: big(m.deadline) };
    return { result: await account.signTypedData({ domain: td.domain, types: td.types, primaryType: td.primaryType, message }) };
  });
  await p.addInitScript(({ address, chainId, rejectFirstSwitch }) => {
    let connected = false;
    window.switchRequests = [];
    window.signRequests = 0;
    window.ethereum = {
      on() {}, removeListener() {},
      async request({ method, params }) {
        if (method === "eth_requestAccounts") { connected = true; return [address]; }
        if (method === "eth_accounts") return connected ? [address] : [];
        if (method === "eth_chainId") return "0x" + chainId.toString(16);
        if (method === "eth_signTypedData_v4") {
          window.signRequests++;
          const r = await window.__sign(params[1]);
          if (r.error) { const e = new Error(r.error.message); e.code = r.error.code; throw e; }
          return r.result;
        }
        if (method === "wallet_switchEthereumChain") {
          window.switchRequests.push(params[0].chainId);
          if (rejectFirstSwitch && window.switchRequests.length === 1) {
            throw Object.assign(new Error("User rejected the network switch."), { code: 4001 });
          }
          chainId = Number(params[0].chainId);
          return null;
        }
        throw new Error("unsupported " + method);
      },
    };
  }, { address: account.address, chainId, rejectFirstSwitch });
  await p.goto(`${BASE}/claim`);
  return { p, ctx };
}

const ok = (cond, msg) => { if (!cond) throw new Error("FAIL: " + msg); console.log("ok -", msg); };
const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
try {
  // Connect requests the Aevum switch and checks eligibility without signing.
  {
    const { p, ctx } = await page(browser, { account: user, chainId: 1 });
    await p.getByRole("button", { name: "Connect wallet" }).first().click();
    await p.getByRole("button", { name: "Claim with MetaMask", exact: true }).waitFor();
    const { switches, signs } = await p.evaluate(() => ({ switches: window.switchRequests, signs: window.signRequests }));
    ok(switches.length === 1 && Number(switches[0]) === 44005 && signs === 0,
      "Connect prompts for Aevum exactly once; no claim signature requested");
    await ctx.close();
  }
  // Declining the network prompt leaves a manual retry, not an enabled claim.
  {
    const { p, ctx } = await page(browser, { account: user, chainId: 1, rejectFirstSwitch: true });
    await p.getByRole("button", { name: "Connect wallet" }).first().click();
    const retry = p.getByRole("button", { name: "Switch to Aevum testnet", exact: true });
    await retry.waitFor();
    ok(await p.getByRole("button", { name: "Claim with MetaMask", exact: true }).count() === 0,
      "declined switch blocks claim until retry");
    await retry.click();
    await p.getByRole("button", { name: "Claim with MetaMask", exact: true }).waitFor();
    const { switches, signs } = await p.evaluate(() => ({ switches: window.switchRequests, signs: window.signRequests }));
    ok(switches.length === 2 && switches.every(chain => Number(chain) === 44005) && signs === 0,
      "manual retry switches to Aevum without signing");
    await ctx.close();
  }
  // Not eligible -> private case view (signed) -> signed appeal -> Mayor overturns -> counter updates
  {
    const { p, ctx } = await page(browser, { account: stranger });
    await p.getByRole("button", { name: "Connect wallet" }).first().click();
    await p.getByTestId("state-not-eligible").waitFor();
    ok(!(await p.locator("body").innerText()).includes("Funded by"), "reason hidden until the wallet signs");
    await p.getByTestId("show-case").click();
    await p.getByTestId("scout-reason").waitFor();
    ok((await p.getByTestId("scout-reason").textContent()).includes("Funded by"), "stranger -> Not eligible this round + private reason after CaseView");
    await p.getByRole("button", { name: /Ask for a review/ }).click();
    await p.getByLabel(/Why should this wallet be reconsidered/).fill("I funded this wallet from my own exchange account, not a farm.");
    await p.screenshot({ path: `${SHOTS}/appeal-form.png`, fullPage: true });
    await p.getByRole("button", { name: "Sign review request (free)" }).click();
    await p.getByTestId("appeal-status").filter({ hasText: "open" }).waitFor();
    ok(true, "signed appeal submitted -> open");
    await ctx.close();

    // A Mayor rules on it with the CLI (signed ruling)
    execFileSync("node", ["src/mayor.js", "rule", stranger.address, "overturned", "own exchange funding, verified"], {
      cwd: new URL("../../agents/", import.meta.url), env: { ...process.env, MAYOR_KEY: process.env.MAYOR2_KEY }, encoding: "utf8",
    });
    const again = await page(browser, { account: stranger });
    await again.p.getByRole("button", { name: "Connect wallet" }).first().click();
    await again.p.getByTestId("state-not-eligible").waitFor();
    // Appeal status is private too: open the case view again to see the ruling.
    await again.p.getByTestId("show-case").click();
    await again.p.getByTestId("appeal-status").filter({ hasText: "overturned" }).waitFor();
    await again.p.getByTestId("scout-counter").filter({ hasText: "1 overturned" }).waitFor();
    ok((await again.p.getByTestId("scout-counter").textContent()).includes("50.0% of flags overturned"), "Mayor overturns -> counter shows 1 overturned, 50.0% of flags overturned");
    await again.p.screenshot({ path: `${SHOTS}/appeal-overturned.png`, fullPage: true });
    await again.ctx.close();
  }
  // Reject in wallet
  {
    const { p, ctx } = await page(browser, { account: user, reject: true });
    await p.getByRole("button", { name: "Connect wallet" }).first().click();
    await p.getByTestId("eligibility").filter({ hasText: "Eligible" }).waitFor();
    await p.getByRole("button", { name: "Claim with MetaMask" }).click();
    await p.getByText("You rejected the signature").waitFor();
    ok(true, "reject -> nothing sent, can retry");
    await ctx.close();
  }
  // Happy path: gasless claim
  {
    const { p, ctx } = await page(browser, { account: user });
    await p.getByRole("button", { name: "Connect wallet" }).first().click();
    await p.getByTestId("eligibility").filter({ hasText: "✓ Eligible" }).waitFor();
    ok((await p.getByTestId("amount").textContent()) === "0.100000 tUSD8", "eligible, amount 0.100000 tUSD8");
    await p.screenshot({ path: `${SHOTS}/claim-1-eligible.png`, fullPage: true });
    await p.getByRole("button", { name: "View signature details" }).click();
    ok((await p.getByTestId("plain-line").textContent()).includes("deliver 0.1 tUSD8"), "plain-language line shown");
    await p.screenshot({ path: `${SHOTS}/claim-2-review.png`, fullPage: true });
    await p.getByRole("button", { name: "Sign in wallet", exact: true }).click();
    await p.getByText(/^block /).waitFor({ timeout: 20000 });
    ok(await p.getByRole("link", { name: "View transaction in explorer" }).isVisible(), "confirmed -> transaction receipt link");
    ok((await p.getByTestId("window").getAttribute("fill")) === "var(--lit)", "confirmed -> window lit");
    await p.screenshot({ path: `${SHOTS}/claim-3-confirmed.png`, fullPage: true });
    await ctx.close();
  }
  // Already claimed
  {
    const { p, ctx } = await page(browser, { account: user });
    await p.getByRole("button", { name: "Connect wallet" }).first().click();
    await p.getByTestId("state-claimed").waitFor();
    ok(true, "reload -> Already claimed");
    await ctx.close();
  }
  console.log("ALL PASS");
} finally {
  await browser.close();
}
