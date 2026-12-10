// Organizer -> claimer, all in the browser, against a local chain and the real Courier. No stub.
// Runs after claim/city e2e: it jumps the chain past round 1, then a Mayor starts round 2 from /organize
// (fund with one signature, propose round + Courier), a second Mayor approves, the page hands the list
// to the Courier, and a new wallet with 0 tQDAY claims gasless on /claim. It also deploys a vault in the browser.
// Env: BASE_URL, AEVUM_RPC_URL (anvil 44005), TOKEN (MockTUSD8 from local-demo), VAULT.
import { createRequire } from "node:module";
import { createPublicClient, createWalletClient, http, parseAbi, getAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require("playwright")); } catch { ({ chromium } = require(process.env.PLAYWRIGHT_PATH)); }

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const RPC = process.env.AEVUM_RPC_URL ?? "http://127.0.0.1:8545";
const SHOTS = process.env.SHOTS ?? "e2e/shots";
const chain = { id: 44005, name: "local", nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } };
const pc = createPublicClient({ chain, transport: http(RPC) });
// Public anvil dev keys (local-demo makes 0, 1, 2 the Mayors). Never use on a real network.
const mayorA = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const mayorB = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const claimer = privateKeyToAccount("0x" + "e7".repeat(32)); // new wallet, never funded with tQDAY
const other = privateKeyToAccount("0x" + "e8".repeat(32)).address;
const token = getAddress(process.env.TOKEN);
const tokenAbi = parseAbi(["function mint(address,uint256)", "function balanceOf(address) view returns (uint256)"]);
const ok = (cond, msg) => { if (!cond) throw new Error("FAIL: " + msg); console.log("ok -", msg); };
const rpc = (method, params = []) => pc.request({ method, params });

// Give Mayor A test tokens to fund with, then close round 1 and let the old Courier grant expire.
const a = createWalletClient({ account: mayorA, chain, transport: http(RPC) });
await pc.waitForTransactionReceipt({ hash: await a.writeContract({ address: token, abi: tokenAbi, functionName: "mint", args: [mayorA.address, 5_000_000n], type: "legacy" }) });
await rpc("evm_increaseTime", [8 * 86400]);
await rpc("evm_mine");
await new Promise((r) => setTimeout(r, 11_000)); // Courier re-reads chain time every 10 s

const big = (types, primary, msg) => {
  const out = { ...msg };
  for (const f of types[primary] ?? []) if (/^u?int/.test(f.type)) out[f.name] = BigInt(out[f.name]);
  return out;
};

/** A tiny EIP-1193 wallet holding several test keys; window.__use(i) switches account like MetaMask does. */
async function open(browser, accounts, path, viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const p = await ctx.newPage();
  let cur = 0;
  await p.exposeFunction("__acct", (i) => { cur = i; return accounts[i].address; });
  await p.exposeFunction("__sign", async (json) => {
    const td = JSON.parse(json);
    delete td.types.EIP712Domain;
    return accounts[cur].signTypedData({ domain: td.domain, types: td.types, primaryType: td.primaryType, message: big(td.types, td.primaryType, td.message) });
  });
  await p.exposeFunction("__send", async (tx) => {
    const w = createWalletClient({ account: accounts[cur], chain, transport: http(RPC) });
    return w.sendTransaction({ to: tx.to ?? undefined, data: tx.data, value: tx.value ? BigInt(tx.value) : 0n, gas: tx.gas ? BigInt(tx.gas) : undefined, gasPrice: tx.gasPrice ? BigInt(tx.gasPrice) : undefined, type: "legacy" });
  });
  await p.exposeFunction("__rpc", (method, params) => rpc(method, params));
  await p.addInitScript((first) => {
    let connected = false;
    let address = first;
    const handlers = {};
    window.__use = async (i) => { address = await window.__acct(i); (handlers.accountsChanged ?? []).forEach((h) => h([address])); };
    window.ethereum = {
      on(e, h) { (handlers[e] ??= []).push(h); },
      removeListener(e, h) { handlers[e] = (handlers[e] ?? []).filter((x) => x !== h); },
      async request({ method, params }) {
        if (method === "eth_requestAccounts") { connected = true; return [address]; }
        if (method === "eth_accounts") return connected ? [address] : [];
        if (method === "eth_chainId") return "0xabe5";
        if (method === "wallet_switchEthereumChain") return null;
        if (method === "eth_signTypedData_v4") return window.__sign(params[1]);
        if (method === "eth_sendTransaction") return window.__send(params[0]);
        return window.__rpc(method, params ?? []);
      },
    };
  }, accounts[0].address);
  p.on("pageerror", (e) => console.log("[page error]", e.message));
  p.on("console", (m) => { if (m.type() === "error") console.log("[console]", m.text()); });
  await p.goto(`${BASE}${path}`);
  return { p, ctx };
}

/** Wait, and on timeout print what the page said, so CI shows why. */
async function until(p, locator, name, timeout = 60_000) {
  try { await locator.waitFor({ timeout }); } catch (e) {
    const alert = await p.locator("[role=alert], .error").allInnerTexts().catch(() => []);
    await p.screenshot({ path: `${SHOTS}/organize-fail-${name}.png`, fullPage: true }).catch(() => {});
    throw new Error(`${name}: ${e.message.split("\n")[0]} | page says: ${alert.join(" / ") || "(nothing)"}`);
  }
}

const browser = await chromium.launch();
try {
  const { p, ctx } = await open(browser, [mayorA, mayorB], "/organize");
  await p.getByRole("button", { name: "Connect wallet" }).click();
  await p.getByTestId("org-role").filter({ hasText: "Mayor 1 of 3" }).waitFor();
  ok(true, "Mayor A connects on /organize and is recognised as Mayor 1 of 3");

  // Round 1 may have left tokens in the vault: make the list bigger than that, so funding must happen.
  const before = await pc.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [getAddress(process.env.VAULT)] });
  const otherUnits = before + 100_000n;
  const total = 200_000n + otherUnits;
  const tusd = (u) => (Number(u) / 1e6).toString();
  await p.getByTestId("org-list").fill(`${claimer.address}, 0.2\n${other}, ${tusd(otherUnits)}`);
  ok((await p.getByTestId("org-total").textContent()).includes(`2 wallets · ${tusd(total)} tUSD8`), `list of 2 wallets totals ${tusd(total)} tUSD8`);

  await p.getByTestId("org-start").click();
  await until(p, p.getByText("Proposed the Courier"), "start");
  const after = await pc.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [getAddress(process.env.VAULT)] });
  ok(after >= total && after > before, `vault funded from the browser with one signature (${before} -> ${after} units)`);
  await until(p, p.getByText("1 of 2 approvals · you approved").nth(1), "proposals");
  ok(true, "round and Courier proposals wait at 1 of 2");
  ok(!(await p.getByTestId("org-approve").isVisible()), "the proposer cannot approve its own proposal again");
  await p.screenshot({ path: `${SHOTS}/organize-proposed.png`, fullPage: true });

  await p.evaluate(() => window.__use(1));
  await p.getByTestId("org-role").filter({ hasText: "Mayor 2 of 3" }).waitFor();
  await p.getByTestId("org-approve").click();
  await until(p, p.getByTestId("org-live").filter({ hasText: "the Courier has it" }), "approve", 120_000);
  ok(true, "second Mayor approves; round 2 opens on-chain and the Courier takes the list");
  await p.screenshot({ path: `${SHOTS}/organize-live.png`, fullPage: true });

  await p.getByText("New organizer? Create your own vault").click();
  // The connected wallet is now Mayor B, so it becomes Mayor 1 of the new vault.
  await p.getByLabel("Mayor 2 address").fill(mayorB.address);
  await p.getByLabel("Mayor 3 address").fill(other);
  await p.getByTestId("org-deploy").click();
  await until(p, p.getByText("3 different wallets"), "deploy-check", 10_000);
  ok(true, "the page refuses a vault with a repeated Mayor before asking the wallet");
  await p.getByLabel("Mayor 2 address").fill(mayorA.address);
  await p.getByLabel("Mayor 3 address").fill(other);
  await p.getByTestId("org-deploy").click();
  await until(p, p.getByTestId("org-deployed"), "deploy");
  const deployed = (await p.getByTestId("org-deployed").innerText()).match(/VAULT=(0x[0-9a-fA-F]{40})/)[1];
  ok((await pc.getCode({ address: deployed }))?.length > 2, `a new vault deploys from the browser (${deployed})`);
  await ctx.close();

  // The new wallet claims on a phone-sized screen, paying no gas.
  const c = await open(browser, [claimer], "/claim", { width: 390, height: 844 });
  await c.p.getByRole("button", { name: "Connect wallet" }).first().click();
  await c.p.getByRole("button", { name: "Review claim" }).click();
  await c.p.getByRole("button", { name: "Sign in wallet" }).click();
  await until(c.p, c.p.getByTestId("claim-receipt-amount"), "claim");
  const got = await pc.readContract({ address: token, abi: tokenAbi, functionName: "balanceOf", args: [claimer.address] });
  const gas = await pc.getBalance({ address: claimer.address });
  ok(got === 200_000n, "claimer received 0.2 tUSD8 in round 2");
  ok(gas === 0n, "claimer still holds 0 tQDAY: the claim was gasless");
  await c.p.screenshot({ path: `${SHOTS}/organize-claimed-phone.png`, fullPage: true });
  await c.ctx.close();
} finally {
  await browser.close();
}
