import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.WEB_URL || "http://localhost:3000";
const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
const address = n => "0x" + String(n).padStart(40, "0");
const wallet = address(1);
async function setup(context) {
  const page = await context.newPage();
  await page.route("**/city", route => route.request().isNavigationRequest() ? route.continue() : route.fulfill({ status: 503, json: { error: "No round" } }));
  await page.route("**/city/evolution", route => route.fulfill({ status: 503, json: { error: "No round" } }));
  await page.addInitScript(({ wallet }) => {
    window.chimes = [];
    window.rejectConnection = true;
    window.rejectSignature = false;
    let connected = false;
    window.ethereum = { on() {}, removeListener() {}, async request({ method }) {
      if (method === "eth_accounts") return connected ? [wallet] : [];
      if (method === "eth_chainId") return "0xabe5";
      if (method === "eth_requestAccounts") {
        if (window.rejectConnection) throw Object.assign(new Error("Wallet declined"), { code: 4001 });
        connected = true; return [wallet];
      }
      if (method === "eth_signTypedData_v4") {
        if (window.rejectSignature) throw Object.assign(new Error("Signature declined"), { code: 4001 });
        return "0x" + "aa".repeat(65);
      }
      throw new Error("Unexpected wallet request: " + method);
    } };
    window.AudioContext = class {
      state = "suspended"; currentTime = 0; destination = {};
      async resume() { this.state = "running"; }
      createOscillator() { return { frequency: {}, connect() {}, start() { window.chimes.push(this.frequency.value); }, stop() {}, disconnect() {} }; }
      createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
    };
  }, { wallet });
  return page;
}
try {
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const city = await setup(desktop);
  await city.goto(base);
  await city.locator('[data-intro="playing"]').waitFor();
  assert.ok(await city.locator('[data-intro="playing"]').evaluate(svg => svg.getAnimations({ subtree: true }).length >= 16));
  await city.locator('[data-intro="ready"]').waitFor();
  assert.deepEqual(await city.evaluate(() => window.chimes), []);
  const sound = city.getByRole("button", { name: "Sound effects" });
  await sound.click();
  await city.waitForFunction(() => window.chimes.length === 4);
  assert.equal(await sound.getAttribute("aria-pressed"), "true");
  await city.getByRole("button", { name: "Connect wallet" }).click();
  await city.getByRole("alert").filter({ hasText: "Wallet declined" }).waitFor();
  assert.equal(await city.evaluate(() => window.chimes.length), 4);
  await city.evaluate(() => { window.rejectConnection = false; });
  await city.getByRole("button", { name: "Connect wallet" }).click();
  await city.waitForFunction(() => window.chimes.length === 6);
  await sound.click();
  await city.reload();
  await city.locator('[data-intro="ready"]').waitFor();
  assert.equal(await sound.getAttribute("aria-pressed"), "false");
  assert.equal(await city.evaluate(() => window.chimes.length), 0);
  await desktop.close();

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const claim = await setup(mobile);
  await claim.goto(base);
  await claim.locator('[data-intro="ready"]').waitFor();
  assert.equal(await claim.evaluate(() => document.querySelector("[data-intro]").getAnimations({ subtree: true }).length), 0);
  assert.ok(await claim.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const deadline = Math.floor(Date.now() / 1000) + 1500;
  await claim.route("**/quote/*", route => route.fulfill({ json: {
    eligible: true, claimed: false, amount: "100000", deadline, typedData: {
      domain: { name: "Drop City", version: "1", chainId: 44005, verifyingContract: address(2) },
      primaryType: "Claim",
      types: { Claim: [
        { name: "account", type: "address" }, { name: "amount", type: "uint256" }, { name: "round", type: "uint256" },
        { name: "courier", type: "address" }, { name: "deadline", type: "uint256" },
      ] },
      message: { account: wallet, amount: "100000", round: "1", courier: address(3), deadline: String(deadline) },
    },
  } }));
  let settle;
  const held = new Promise(resolve => { settle = resolve; });
  await claim.route("**/relay", async route => {
    await held;
    await route.fulfill({ json: { hash: "0x" + "77".repeat(32), blockNumber: "12" } });
  });
  await claim.goto(base + "/claim");
  await claim.getByRole("button", { name: "Sound effects" }).click();
  await claim.waitForFunction(() => window.chimes.length === 2);
  await claim.evaluate(() => { window.rejectConnection = false; window.rejectSignature = true; });
  await claim.getByRole("button", { name: "Connect wallet" }).click();
  await claim.getByRole("button", { name: "Claim with MetaMask" }).click();
  await claim.getByText("You rejected the signature. Nothing was sent.").waitFor();
  assert.equal(await claim.evaluate(() => window.chimes.length), 4);
  await claim.evaluate(() => { window.rejectSignature = false; });
  await claim.getByRole("button", { name: "Sign in wallet" }).click();
  await claim.getByRole("heading", { name: "Courier is sending your claim" }).waitFor();
  assert.equal(await claim.evaluate(() => window.chimes.length), 4);
  settle();
  await claim.getByRole("heading", { name: "Claim confirmed" }).waitFor();
  await claim.waitForFunction(() => window.chimes.length === 8);
  await mobile.close();
  console.log("City stagger, reduced motion, mute persistence, rejected wallet/signature, and confirmation-only claim audio passed.");
} finally {
  await browser.close();
}
