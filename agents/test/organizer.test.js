import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { claimBundle, organizerRoute, publishMessage } from "../src/organizer.js";
import { vaultAbi } from "../src/vault.js";
import { encodeAbiParameters, decodeAbiParameters, zeroAddress } from "viem";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { bytecode, legacyBytecode } from "../src/organizer-bytecode.js";
const clientArtifact = require("../../web/lib/organizer-vault.json");
const signer = privateKeyToAccount("0x" + "11".repeat(32));
const another = privateKeyToAccount("0x" + "22".repeat(32));
const third = privateKeyToAccount("0x" + "33".repeat(32));
const vault = "0x0000000000000000000000000000000000000004";
const HASH = "0x" + "23".repeat(32);
const entries = [{ address: another.address, amount: "100000" },{ address: third.address, amount:"200000" }];
const ctx = { owner: signer.address, courier: another.address, bytecode: bytecode, publicClient: {} };
const req = (path, data) => new Request("https://courier.example/organizer/" + path, data === undefined ? undefined : { method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data) });

describe("organizer first-round setup",()=>{
  it("checksums recipients, computes the existing proof format and rejects duplicates",()=>{
    const { claims, max }=claimBundle(entries);
    expect(claims.root).toMatch(/^0x[0-9a-f]{64}$/);
    expect(claims.total).toBe("300000");
    expect(max).toBe(200000n);
    expect(claims.claims[another.address.toLowerCase()].proof).toHaveLength(1);
    expect(()=>claimBundle([entries[0],{...entries[0],address:entries[0].address.toLowerCase()}])).toThrow("Duplicate");
    expect(()=>claimBundle([{address:another.address,amount:"0"}])).toThrow("Invalid");
  });
  it("advertises only the configured owner, chain and Courier; legacy stays closed",async()=>{
    expect(await (await organizerRoute(req("config"),ctx)).json()).toEqual({owner:signer.address,courier:another.address,chainId:44005});
    expect((await organizerRoute(req("config"),{...ctx,manualVault:vault})).status).toBe(503);
    expect((await organizerRoute(req("config"),{...ctx,owner:null})).status).toBe(503);
  });
  it("does not access a database before authorizing the exact recipient root and expiry",async()=>{
    const expires=Math.floor(Date.now()/1000)+600;
    const {claims}=claimBundle(entries);
    const message=publishMessage({owner:signer.address,vault,deployHash:HASH,root:claims.root,expires});
    const signature=await another.signMessage({message});
    expect((await organizerRoute(req("publish",{vault,deployHash:HASH,signature,entries,expires}),ctx)).status).toBe(403);
    expect((await organizerRoute(req("publish",{vault,deployHash:HASH,signature,entries,expires:1}),ctx)).status).toBe(400);
    const ownerSignature=await signer.signMessage({message});
    const changed=[{...entries[0],amount:"123000"},entries[1]];
    expect((await organizerRoute(req("publish",{vault,deployHash:HASH,signature:ownerSignature,entries:changed,expires}),ctx)).status).toBe(403);
  });
  it("uses the same exact deployable contract in browser and Courier checks",()=>{
    expect(clientArtifact.bytecode).toBe(bytecode);
    expect(clientArtifact.legacyBytecode).toBe(legacyBytecode);
    expect(bytecode).not.toBe(legacyBytecode);
    expect(clientArtifact.abi).toEqual(vaultAbi);
    const ctor=vaultAbi.find(x=>x.type==="constructor");
    const args=[another.address,signer.address,[signer.address,another.address,third.address]];
    const pair=[another.address,signer.address,[signer.address,another.address,zeroAddress]];
    for (const config of [args,pair]) expect(decodeAbiParameters(ctor.inputs,encodeAbiParameters(ctor.inputs,config))).toEqual(config);
  });
});

