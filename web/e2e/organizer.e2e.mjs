import assert from "node:assert/strict";
import { chromium } from "playwright";
import { encodeAbiParameters } from "viem";
const home = process.env.WEB_URL || "http://localhost:3000";
const owner="0x0000000000000000000000000000000000000001";
const second="0x0000000000000000000000000000000000000002";
const third="0x0000000000000000000000000000000000000003";
const recipient="0x0000000000000000000000000000000000000004";
const root="0x"+"aa".repeat(32);
const hash="0x"+"bb".repeat(32);
const browser=await chromium.launch(process.env.BROWSER_CHANNEL ? {channel:process.env.BROWSER_CHANNEL} : {});
try {
  const page=await browser.newPage({viewport:process.env.DESKTOP_HEADER ? {width:1440,height:960} : {width:390,height:844}});
  const recovery=process.env.WALLET_RECOVERY ?? "";
  await page.addInitScript(({owner,second,recipient,hash,recovery})=>{
    let account=recovery ? recipient : undefined, chain="0x1", reject=true;
    const listeners = new Map();
    const emit=(type,data)=>listeners.get(type)?.(data);
    window.walletCalls=[];
    window.switchTestAccount=()=>{account=second;emit("accountsChanged",[account]);};
    window.acceptTestDeploy=()=>{reject=false;};
    window.switchTestOrganizer=()=>{account=owner;};
    window.ethereum={
      isMetaMask:true,
      on:(t,f)=>listeners.set(t,f),removeListener:t=>listeners.delete(t),
      request:async ({method,params})=>{
        walletCalls.push({method,params});
        if(method==="eth_accounts")return account?[account]:[];
        if(method==="eth_requestAccounts"){ account=owner; return [owner]; }
        if(method==="wallet_requestPermissions"){
          if(recovery==="manual")throw {code:4200,message:"Unsupported method"};
          account=owner;
          return [{parentCapability:"eth_accounts"}];
        }
        if(method==="eth_chainId")return chain;
        if(method==="wallet_switchEthereumChain"){ chain=params[0].chainId;emit("chainChanged",chain);return null; }
        if(method==="eth_sendTransaction"){if(reject)throw {code:4001,message:"User rejected request"};return hash;}
        throw Error("Unexpected wallet method: "+method);
      },
    };
  },{owner,second,recipient,hash,recovery});
  await page.route("**/organizer/**",async route=>{
    const kind=new URL(route.request().url()).pathname.split("/").at(-1);
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"GET, POST, OPTIONS","access-control-allow-headers":"content-type"}});
    if(kind==="config")return route.fulfill({json:{owner,courier:third,chainId:44005},headers:{"access-control-allow-origin":"*"}});
    assert.equal(kind,"prepare"); assert.deepEqual(route.request().postDataJSON().entries,[{address:recipient,amount:"100000"}]);
    return route.fulfill({json:{root,total:"100000",max:"100000"},headers:{"access-control-allow-origin":"*"}});
  });
  await page.route("**/rpc-test.qday.info/**",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"content-type"}});
    const x=route.request().postDataJSON();
    const result= x.method==="eth_chainId"?"0xabe5":x.method==="eth_getBalance"?"0x2386f26fc10000":x.method==="eth_call"?encodeAbiParameters([{type:"uint256"}],[5000000n]):null;
    return route.fulfill({json:{jsonrpc:"2.0",id:x.id,result},headers:{"access-control-allow-origin":"*"}});
  });
  const demoMode=process.env.DEMO_ROSTER==="1";
  const withBackup=process.env.BACKUP_APPROVER==="1";
  const preset=[second,...(withBackup ? [third] : []),recipient,"0.1"].join(",");
  await page.goto(home+"/organize"+(demoMode ? "#demo="+preset : ""));
  await page.getByRole("heading",{name:"Set up a drop"}).waitFor();
  const header=page.getByRole("banner");
  assert.equal(await header.getByRole("link",{name:"City",exact:true}).getAttribute("href"),"/city");
  assert.equal(await header.getByRole("link",{name:"Claim",exact:true}).getAttribute("href"),"/claim");
  await header.getByText(/Aevum testnet 44005/).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),true);
  assert.equal(await page.evaluate(()=>walletCalls.filter(x=>x.method==="eth_requestAccounts").length),0);
  if(demoMode) {
    await page.getByRole("button",{name:"Load demo round"}).click();
    assert.equal(await page.locator("textarea").count(),0);
    assert.equal(await page.getByText(second,{exact:true}).isVisible(),false);
    assert.equal(await page.getByText("1 recipient · you and one co-approver sign",{exact:true}).isVisible(),true);
  } else {
  await page.getByRole("button",{name:"Set up manually"}).click();
  assert.equal(await page.getByLabel("Backup approver’s public address").count(),0);
  await page.getByLabel("Co-approver’s public address").fill(owner);
  await page.getByRole("button",{name:"Continue",exact:true}).click();
  await page.getByRole("alert").filter({hasText:/different wallet/i}).waitFor();
  await page.getByLabel("Co-approver’s public address").fill(second);
  if(withBackup){
    await page.getByRole("button",{name:"Add backup approver (optional)",exact:true}).click();
    await page.getByLabel("Backup approver’s public address").fill(third);
  }
  await page.getByRole("button",{name:"Continue",exact:true}).click();
  await page.getByLabel("Approved recipients and amounts").fill(recipient+", 0.1");
  await page.getByRole("button",{name:"Continue",exact:true}).click();
  assert.equal(await page.getByLabel("Co-approver’s public address").count(),0);
  }
  if(recovery){
    const wallet=page.getByRole("button",{name:"Switch wallet",exact:true});
    await wallet.waitFor();
    assert.equal(await page.getByRole("button",{name:"Review round",exact:true}).count(),0);
    await page.reload();
    await page.getByRole("heading",{name:"Review the roster",exact:true}).waitFor();
    await page.getByText("0.1",{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>walletCalls.filter(x=>x.method==="wallet_requestPermissions").length),0);
    const pill=header.locator("summary.wallet");
    await pill.focus();
    await page.keyboard.press("Enter");
    const headerSwitch=header.getByRole("button",{name:"Switch wallet",exact:true});
    await headerSwitch.waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await pill.evaluate(node=>node.parentElement.open),false);
    assert.equal(await pill.evaluate(node=>node===document.activeElement),true);
    if(process.env.HEADER_SWITCH){
      await pill.click();
      await headerSwitch.click();
    } else await wallet.click();
    if(recovery==="manual"){
      await page.getByText(/Open MetaMask and select/).waitFor();
      await page.evaluate(()=>{switchTestOrganizer(); window.dispatchEvent(new Event("focus"));});
    }
    assert.equal(await page.evaluate(()=>walletCalls.filter(x=>x.method==="wallet_requestPermissions").length),1);
    await page.getByRole("button",{name:"Switch to Aevum Testnet",exact:true}).click();
  } else await page.getByRole("button",{name:"Connect MetaMask"}).click();
  await page.getByRole("button",{name:"Review round"}).click();
  assert.equal(await page.evaluate(()=>walletCalls.filter(x=>x.method==="wallet_switchEthereumChain").length),1);
  const deploy=page.getByRole("button",{name:"Deploy vault in MetaMask"});
  await deploy.waitFor();
  assert.equal(await page.evaluate(()=>walletCalls.filter(x=>x.method==="eth_sendTransaction").length),0);
  await deploy.click();
  await page.getByRole("alert").filter({hasText:/declined/i}).waitFor();
  const data=await page.evaluate(()=>walletCalls.find(x=>x.method==="eth_sendTransaction").params[0].data);
  assert.equal(data.slice(-128,-64),second.slice(2).padStart(64,"0"));
  assert.equal(data.slice(-64),withBackup ? third.slice(2).padStart(64,"0") : "0".repeat(64));
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem("droptown:organizer:v1")).pending),undefined);
  await page.evaluate(()=>switchTestAccount());
  await page.waitForFunction(()=>Array.from(document.querySelectorAll("button")).some(x=>x.textContent==="Deploy vault in MetaMask"&&x.disabled));
  assert.equal(await page.locator("input[type=password]").count(),0);
  console.log("Organizer browser smoke passed: mobile layout, explicit MetaMask action, network switch, rejection, and wrong-account guard.");
} finally { await browser.close(); }
