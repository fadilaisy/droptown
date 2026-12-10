// Rehearses the two-round runbook's expiry rule on a local chain:
// round 2 opens after round 1's Courier expires, so a fresh 2-of-3 grant is required.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import { createPublicClient, createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum } from "../src/config.js";
import { vaultAbi } from "../src/vault.js";
import { buildTree, toClaimsFile } from "../src/merkle.js";
import { createCourier } from "../src/courier-core.js";

const ANVIL = process.env.ANVIL_BIN ?? "anvil";
const hasAnvil = (() => { try { execSync(`${ANVIL} --version`, { stdio: "ignore" }); return true; } catch { return false; } })();
const PORT = 9800 + Math.floor(Math.random() * 200);
const RPC = `http://127.0.0.1:${PORT}`;
const DEV = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6",
].map((k) => privateKeyToAccount(k));
const acct = (hex) => privateKeyToAccount("0x" + hex.repeat(64 / hex.length));
const art = (p) => JSON.parse(fs.readFileSync(new URL(`../../contracts/out/${p}`, import.meta.url)));
const AMT = 100000n;

describe.skipIf(!hasAnvil)("two-round runbook: Courier renewal", () => {
  let anvil;
  beforeAll(async () => {
    anvil = spawn(ANVIL, ["--port", String(PORT), "--chain-id", "44005", "--hardfork", "shanghai", "--silent"]);
  }, 20_000);
  afterAll(() => anvil?.kill());

  it("cannot pay round 2 with the expired round-1 grant, then pays after a 2-of-3 renewal", async () => {
    const pc = createPublicClient({ chain: aevum, transport: http(RPC) });
    for (let i = 0; i < 50; i++) { try { await pc.getBlockNumber(); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    const [deployer, m1, m2, courierA] = DEV.map((account) => createWalletClient({ account, chain: aevum, transport: http(RPC) }));
    const send = async (wc, p) => {
      const r = await pc.waitForTransactionReceipt({ hash: await wc.writeContract({ ...p, type: "legacy" }) });
      expect(r.status).toBe("success");
      return r;
    };
    const tokenArt = art("MockTUSD8.sol/MockTUSD8.json");
    const token = (await pc.waitForTransactionReceipt({ hash: await deployer.deployContract({ abi: tokenArt.abi, bytecode: tokenArt.bytecode.object, type: "legacy" }) })).contractAddress;
    const vault = (await pc.waitForTransactionReceipt({ hash: await deployer.deployContract({ abi: art("AirdropVault.sol/AirdropVault.json").abi, bytecode: art("AirdropVault.sol/AirdropVault.json").bytecode.object, args: [token, deployer.account.address, DEV.slice(0, 3).map((a) => a.address)], type: "legacy" }) })).contractAddress;
    const user = acct("a1");
    const newcomer = acct("b2");
    const claims = toClaimsFile(buildTree([{ address: user.address, amount: String(AMT) }, { address: newcomer.address, amount: String(AMT) }]));
    const chainNow = async () => BigInt((await pc.getBlock()).timestamp);
    const openRound = async (id) => {
      await send(deployer, { address: vault, abi: vaultAbi, functionName: "proposeRound", args: [claims.root, BigInt(claims.total), (await chainNow()) + 3600n] });
      await send(m1, { address: vault, abi: vaultAbi, functionName: "approve", args: [id] });
    };
    const grantCourier = async (id, expiry) => {
      await send(deployer, { address: vault, abi: vaultAbi, functionName: "proposeCourier", args: [courierA.account.address, 10n * AMT, AMT, expiry] });
      await send(m1, { address: vault, abi: vaultAbi, functionName: "approve", args: [id] });
    };
    const refill = () => send(deployer, { address: token, abi: tokenArt.abi, functionName: "mint", args: [vault, BigInt(claims.total)] });

    await refill();
    await openRound(0n);
    // The old runbook gave the Courier the same deadline as round 1.
    await grantCourier(1n, (await chainNow()) + 3600n);
    const wallNow = Math.floor(Date.now() / 1000);
    const c1 = createCourier({ publicClient: pc, walletClient: courierA, vault, claims, now: () => wallNow });
    const q1 = await c1.quote(user.address);
    await c1.relay({ account: user.address, deadline: q1.deadline, signature: await user.signTypedData(q1.typedData) });

    await pc.request({ method: "evm_increaseTime", params: [3601] });
    await pc.request({ method: "evm_mine", params: [] });
    await refill();
    await openRound(2n);

    // Same list, same Courier key: the only thing stopping payment is the expired grant.
    const afterNow = Number(await chainNow()) + 10;
    const cOld = createCourier({ publicClient: pc, walletClient: courierA, vault, claims, now: () => afterNow });
    const qOld = await cOld.quote(newcomer.address);
    await expect(cOld.relay({ account: newcomer.address, deadline: qOld.deadline, signature: await newcomer.signTypedData(qOld.typedData) })).rejects.toMatchObject({ status: 503, message: /expired/ });

    await grantCourier(3n, (await chainNow()) + 7200n);
    const c2 = createCourier({ publicClient: pc, walletClient: courierA, vault, claims, now: () => afterNow });
    const q2 = await c2.quote(newcomer.address);
    expect(q2.round).toBe("2");
    await c2.relay({ account: newcomer.address, deadline: q2.deadline, signature: await newcomer.signTypedData(q2.typedData) });
    expect(await pc.readContract({ address: token, abi: tokenArt.abi, functionName: "balanceOf", args: [newcomer.address] })).toBe(AMT);
  }, 90_000);
});
