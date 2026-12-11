import {describe,it,expect} from "vitest";
import {campaignDirectory} from "../src/campaign-directory.js";
const ctx={vault:"0x"+"a".repeat(40)},state={round:1n,roundDeadline:200n,expiry:220n,cap:100n,spent:20n,root:"not-public"};
describe("verified directory",()=>{
 it("does not list a nonexistent round",()=>expect(campaignDirectory({ctx,state:{round:0n},claimsCurrent:true,now:100}).campaigns).toEqual([]));
 it("lists only public facts and distinguishes closure and unavailable delivery",()=>{const c=campaignDirectory({ctx,state,claimsCurrent:true,now:100}).campaigns[0];expect(c.status).toBe("open");expect(c.root).toBeUndefined();expect(campaignDirectory({ctx,state,claimsCurrent:false,now:100}).campaigns[0].status).toBe("unavailable");expect(campaignDirectory({ctx,state,claimsCurrent:true,now:201}).campaigns[0].status).toBe("closed");});
});
