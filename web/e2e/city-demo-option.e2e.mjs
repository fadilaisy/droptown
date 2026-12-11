import assert from "node:assert/strict";
import { chromium } from "playwright";
const base = process.env.WEB_URL || "http://localhost:3000";
const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await p.route("**/city", r => r.request().isNavigationRequest() ? r.continue() : r.fulfill({ status: 503, json: {error: "No round"} }));
  await p.route("**/city/evolution", r => r.fulfill({ status: 503, json: {error: "No round"} }));
  await p.addInitScript(() => {
    window.walletCalls = [];
    window.ethereum = { on() {}, removeListener() {}, request({ method }) {
      walletCalls.push(method);
      return Promise.resolve([]);
    }};
  });
  await p.goto(base);
  await p.getByRole("link", { name: "Check my eligibility" }).waitFor();
  const demo = p.getByRole("link", { name: "Try a demo" });
  if (process.env.EXPECT_NO_SAMPLE === "1") {
    assert.equal(await demo.count(), 0);
    await p.goto(base + "/city?sample=1");
    await p.getByRole("link", { name: "Check my eligibility" }).waitFor();
    assert.equal(await p.getByTestId("sample-banner").count(), 0);
  } else {
    await demo.click();
    await p.getByTestId("sample-banner").waitFor();
    assert.equal(await p.getByRole("button", {name: "Connect wallet"}).count(), 0);
    for (const action of ["Fund the vault", "Approve the round", "Send the demo payout"]) {
      await p.getByRole("button", {name: action}).click();
    }
    await p.getByRole("heading", {name: "Sample payout delivered"}).waitFor();
    assert.deepEqual(await p.evaluate(() => window.walletCalls), []);
    await p.getByRole("link", {name:"Return to live City"}).click();
    await p.getByRole("link", { name: "Check my eligibility" }).waitFor();
    assert.equal(await p.getByTestId("sample-banner").count(), 0);
  }
  console.log("City demo entry, explicit simulation, and live-mode separation passed.");
} finally { await browser.close(); }
