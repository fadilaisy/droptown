import test from "node:test";
import assert from "node:assert/strict";
import {validDistricts,districtLink,receiptCSV} from "../lib/districts.mjs";
const vault="0x"+"a".repeat(40),tx="0x"+"b".repeat(64);
test("only valid Aevum published district cards are rendered",()=>{const c={vault,round:1,token:"tUSD8",status:"open"};assert.equal(validDistricts({chainId:44005,campaigns:[c,c,{...c,vault:"fake"},{...c,round:0}]}).length,1);assert.throws(()=>validDistricts({chainId:1,campaigns:[c]}));assert.equal(districtLink(vault),"/city?vault="+vault);assert.throws(()=>districtLink("https://example.com"));});
test("portable CSV includes only valid confirmed receipt fields",()=>{const csv=receiptCSV(vault,[{round:1,amount:"100000",tx,gasless:true},{round:2,amount:"=BAD",tx},{round:3,amount:"100000",tx:"fake"}]);assert.match(csv,/44005,0x[a-f0-9]{40},1,100000,tUSD8,0x[b]{64},yes/);assert.equal(csv.includes("BAD"),false);assert.equal(csv.trim().split("\r\n").length,2);});
