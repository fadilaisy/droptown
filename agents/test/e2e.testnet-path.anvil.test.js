// Rehearses scripts/testnet-path.js (the real testnet run) on a local Aevum-shaped chain.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, execSync, execFileSync } from "node:child_process";
import fs from "node:fs";
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum } from "../src/config.js";

const ANVIL = process.env.ANVIL_BIN ?? "anvil";
const hasAnvil = (() => { try { execSync(`${ANVIL} --version`, { stdio: "ignore" }); return true; } catch { return false; } })();
const PORT = 9500 + Math.floor(Math.random() * 300);
const RPC = `http://127.0.0.1:${PORT}`;
const KEYS = {
  DEPLOYER_KEY: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  MAYOR_1_KEY: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  COURIER_KEY: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
  CLAIMER_KEY: "0x" + "cc".repeat(32),
  MAYOR_2: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
};

describe.skipIf(!hasAnvil)("testnet-path script (rehearsal)", () => {
  let anvil;
  beforeAll(async () => {
    anvil = spawn(ANVIL, ["--port", String(PORT), "--chain-id", "44005", "--hardfork", "shanghai", "--silent"]);
    const pc = createPublicClient({ chain: aevum, transport: http(RPC) });
    for (let i = 0; i < 50; i++) { try { await pc.getBlockNumber(); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  }, 20_000);
  afterAll(() => anvil?.kill());

  it("deploys, funds via EIP-3009, approves 2-of-3, and relays a gasless claim", async () => {
    const pc = createPublicClient({ chain: aevum, transport: http(RPC) });
    const w = createWalletClient({ account: privateKeyToAccount(KEYS.DEPLOYER_KEY), chain: aevum, transport: http(RPC) });
    const a = JSON.parse(fs.readFileSync(new URL("../../contracts/out/MockTUSD8.sol/MockTUSD8.json", import.meta.url)));
    const token = (await pc.waitForTransactionReceipt({ hash: await w.deployContract({ abi: a.abi, bytecode: a.bytecode.object, type: "legacy" }) })).contractAddress;
    await pc.waitForTransactionReceipt({ hash: await w.writeContract({ address: token, abi: a.abi, functionName: "mint", args: [w.account.address, 5_000_000n], type: "legacy" }) });

    const out = execFileSync("node", ["scripts/testnet-path.js"], {
      cwd: new URL("..", import.meta.url),
      env: { ...process.env, ...KEYS, AEVUM_RPC_URL: RPC, AEVUM_RPC_URLS: RPC, TOKEN: token },
      encoding: "utf8",
    });
    const run = JSON.parse(fs.readFileSync(new URL("../out/testnet-run.json", import.meta.url)));
    expect(run.steps.map((s) => s.name)).toEqual([
      "Deploy AirdropVault",
      "Fund vault (EIP-3009 receiveWithAuthorization)",
      "Mayor A proposes round (Merkle root)",
      "Mayor B approves round -> live",
      "Mayor A proposes Courier (cap, per-claim cap, expiry)",
      "Mayor B approves Courier",
      "Gasless claim relayed by Courier",
    ]);
    expect(run.bytecodeMatch).toBe(true);
    expect(run.claimerTusd8).toBe("100000");
    expect(run.claimerGasSpent).toBe("0");
    // The runbook bug: Courier must outlive round 1's deadline so round 2 can be opened and renewed.
    expect(BigInt(run.courierExpiry)).toBeGreaterThan(BigInt(run.roundDeadline));
    expect(fs.existsSync(new URL("../out/round1/scout-candidates.json", import.meta.url))).toBe(true);
    expect(fs.existsSync(new URL("../out/round1/claims.json", import.meta.url))).toBe(true);
    expect(out).toContain("| Step | Tx |");
  }, 60_000);
});
