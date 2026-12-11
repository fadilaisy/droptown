import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = process.env.WEB_URL || "http://localhost:3000";
const owner = "0x0000000000000000000000000000000000000001";
const browser = await chromium.launch(process.env.BROWSER_CHANNEL ? { channel: process.env.BROWSER_CHANNEL } : {});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  let unavailable = false;
  const noWalletActions = async () => {
    assert.equal(await page.getByRole("link", { name: "Claim", exact: true }).count(), 0);
    assert.equal(await page.getByRole("link", { name: "Check my eligibility" }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Connect wallet" }).count(), 0);
    assert.equal(await page.evaluate(() => walletCalls.includes("eth_requestAccounts")), false);
  };
  await page.route("**/city", async route => {
    if (route.request().isNavigationRequest()) return route.continue();
    return route.fulfill({
      status: unavailable ? 503 : 409,
      json: unavailable ? { error: "Courier unavailable" } : { error: "No round", code: "NO_PUBLISHED_ROUND" },
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await page.route("**/city/evolution", route => route.fulfill({ status: 503, json: { error: "No round available" }, headers: { "access-control-allow-origin": "*" } }));
  await page.route("**/organizer/config", route => route.fulfill({ json: { owner, courier: "0x0000000000000000000000000000000000000003", chainId: 44005 }, headers: { "access-control-allow-origin": "*" } }));
  await page.addInitScript(({ owner }) => {
    window.walletCalls = [];
    window.ethereum = { isMetaMask: true, on() {}, removeListener() {}, async request({ method }) {
      walletCalls.push(method);
      if (method === "eth_accounts") return [owner];
      if (method === "eth_chainId") return "0xabe5";
      throw new Error("Unexpected wallet prompt: " + method);
    } };
    localStorage.setItem("droptown:organizer:v1", JSON.stringify({
      owner, root: "0x" + "aa".repeat(32), total: "100000", max: "100000", funded: true,
      entries: [{ address: "0x0000000000000000000000000000000000000004", amount: "100000" }],
      vault: "0x0000000000000000000000000000000000000005", receipts: [], approveHashes: {}
    }));
  }, { owner });
  await page.goto(base);
  await page.waitForURL("**/city");
  await page.getByText("No round has been published yet.", { exact: true }).waitFor();
  await noWalletActions();
  unavailable = true;
  await page.getByRole("button", { name: "Refresh live status" }).click();
  await page.getByText("No live round details are available right now.", { exact: true }).waitFor();
  await noWalletActions();
  const artwork = page.getByRole("img", { name: /Drop City skyline/ });
  await artwork.waitFor();
  await page.waitForFunction(() => {
    const img = document.querySelector('.city-map-preview img');
    return img?.complete && img.naturalWidth > 0;
  });
  assert.equal(await page.getByTestId("sample-banner").count(), 0);
  assert.ok(await page.getByRole("button",{name:"Refresh live status"}).isVisible());
  assert.ok(await page.getByRole("link",{name:"Explore districts"}).isVisible());
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.setViewportSize({ width: 1440, height: 950 });
  const map = await artwork.boundingBox();
  const status = await page.getByRole("heading", { name: "Drop City" }).boundingBox();
  assert.ok(map.width > 640 && status.x > map.x + map.width, "City is the main visual; status sits beside it");
  if (process.env.CITY_SCREENSHOT) await page.screenshot({ path: process.env.CITY_SCREENSHOT });
  await page.getByRole("link", { name: "Set up a drop" }).click();
  await page.getByRole("heading", { name: "Next: Propose the round" }).waitFor();
  await page.getByText(/Your vault is funded/).waitFor();
  assert.equal(await page.locator('[aria-current="step"]').innerText(), "Approvals");
  assert.equal(await page.getByRole("link", { name: "City", exact: true }).getAttribute("target"), "_blank");
  assert.ok(await page.getByRole("button", { name: "Propose round in MetaMask" }).isEnabled());
  assert.equal(await page.getByRole("button", { name: /Fund 0.1/ }).count(), 0);
  console.log("City-first landing, map without a live round, and funded organizer next step passed.");
} finally {
  await browser.close();
}
