#!/usr/bin/env node
// Mayor CLI (2-of-3). Env: MAYOR_KEY, VAULT
//   status
//   propose-round <claims.json> <hoursOpen>
//   approve <proposalId>
//   propose-courier <address> <capUnits> <perClaimUnits> <hoursValid>
//   revoke <courier>          (any one Mayor, instant)
//   pause                     (any one Mayor, instant)
//   propose-unpause
//   appeals                                   (list Scout appeals; COURIER_URL)
//   rule <wallet> <overturned|upheld> [note]  (sign a ruling on an appeal)
import fs from "node:fs";
import { createWalletClient, getAddress, parseEventLogs } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum, transport, publicClient as makePublic, requireChain } from "./config.js";
import { vaultAbi } from "./vault.js";
import { rulingTypedData } from "./appeals.js";
import { randomBytes } from "node:crypto";
import { mayorViewTypedData } from "./privacy.js";

const [cmd, ...args] = process.argv.slice(2);
const vault = process.env.VAULT;
const pc = makePublic();
requireChain(await pc.getChainId());
const read = (functionName, a = []) => pc.readContract({ address: vault, abi: vaultAbi, functionName, args: a });

async function send(functionName, a) {
  const wc = createWalletClient({ account: privateKeyToAccount(process.env.MAYOR_KEY), chain: aevum, transport: transport() });
  const { request } = await pc.simulateContract({ address: vault, abi: vaultAbi, functionName, args: a, account: wc.account });
  const hash = await wc.writeContract({ ...request, type: "legacy" });
  const r = await pc.waitForTransactionReceipt({ hash });
  for (const ev of parseEventLogs({ abi: vaultAbi, logs: r.logs })) console.log(ev.eventName, ev.args);
  console.log(`${r.status} ${aevum.blockExplorers.default.url}/tx/${hash}`);
}

const hours = (h) => BigInt(Math.floor(Date.now() / 1000) + Number(h) * 3600);

switch (cmd) {
  case "status": {
    const round = await read("currentRound");
    const n = await read("proposalCount");
    console.log({ round, paused: await read("paused"), roundInfo: round ? await read("rounds", [round]) : null });
    for (let i = n > 5n ? n - 5n : 0n; i < n; i++) console.log(i, await read("proposal", [i]));
    break;
  }
  case "propose-round": {
    const claims = JSON.parse(fs.readFileSync(args[0], "utf8"));
    await send("proposeRound", [claims.root, BigInt(claims.total), hours(args[1] ?? 72)]);
    break;
  }
  case "approve":
    await send("approve", [BigInt(args[0])]);
    break;
  case "propose-courier":
    await send("proposeCourier", [args[0], BigInt(args[1]), BigInt(args[2]), hours(args[3] ?? 72)]);
    break;
  case "revoke":
    await send("revokeCourier", [args[0]]);
    break;
  case "pause":
    await send("pause", []);
    break;
  case "propose-unpause":
    await send("proposeUnpause", []);
    break;
  case "appeals": {
    // Appeal details are private: sign a free MayorView so the Courier can check this is a Mayor.
    const account = privateKeyToAccount(process.env.MAYOR_KEY);
    const url = process.env.COURIER_URL ?? "http://localhost:8787";
    const ctx = await (await fetch(`${url}/view-context`)).json(); // chain, vault, campaign and open round to sign for
    const deadline = Math.floor(Date.now() / 1000) + 300;
    const nonce = `0x${randomBytes(32).toString("hex")}`;
    const signature = await account.signTypedData(mayorViewTypedData({ ctx, mayor: account.address, round: ctx.round, nonce, deadline }));
    const body = await (await fetch(`${url}/mayor/cases`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ mayor: account.address, campaign: ctx.campaign, round: ctx.round, nonce, deadline, signature }),
    })).json();
    const list = body.appeals;
    if (!Array.isArray(list)) throw new Error(body.error ?? "unexpected response");
    for (const a of list) console.log(`${a.status.padEnd(10)} round ${a.round} ${a.wallet}\n  Scout: ${a.scoutReason}\n  Appeal: ${a.reason}`);
    break;
  }
  case "rule": {
    const [walletAddr, decision, ...noteParts] = args;
    const account = privateKeyToAccount(process.env.MAYOR_KEY);
    const round = Number(await read("currentRound"));
    const note = noteParts.join(" ");
    const signature = await account.signTypedData(rulingTypedData({ wallet: getAddress(walletAddr), round, decision, note }));
    const res = await fetch(`${process.env.COURIER_URL ?? "http://localhost:8787"}/appeal/ruling`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: walletAddr, round, decision, note, mayor: account.address, signature }),
    });
    console.log(res.status, await res.json());
    break;
  }
  default:
    console.log("commands: status | propose-round | approve | propose-courier | revoke | pause | propose-unpause | appeals | rule");
}
