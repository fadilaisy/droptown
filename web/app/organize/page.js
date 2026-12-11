"use client";
import { useEffect, useRef, useState } from "react";
import { formatUnits, getAddress, isAddress, zeroAddress } from "viem";
import { COURIER_URL, txUrl, addressUrl } from "../../lib/aevum";
import { addresses, parseRecipients, walletProvider, connect, switchToAevum, sendDeploy, sendFund, sendProposal, proposal, approve, receipt, proposalId, signOperator, verifyApprovalVault, courierFunded, sendCourierGas } from "../../lib/organizer.mjs";
import styles from "./organize.module.css";
import RosterWizard from "./roster";
import TopBar from "../../components/TopBar";

const empty = { receipts: [], approveHashes: {} };
const KEY = "droptown:organizer:v1";
const hexHash = x => /^0x[0-9a-f]{64}$/i.test(x ?? "");
const matches = (a,b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
async function api(path, body) {
  const r = await fetch(COURIER_URL + "/organizer/" + path, body === undefined ? { cache: "no-store" } : {
    method: "POST", cache: "no-store", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) throw Error(data?.error || "The organizer service isn’t available. No wallet action was requested.");
  return data;
}
function readable(e) {
  if (e.code === 4001 || e.name === "UserRejectedRequestError" || e.cause?.code === 4001) return "You declined the MetaMask prompt. You can continue when ready.";
  if (e.name === "WaitForTransactionReceiptTimeoutError" || /timed out/i.test(e.shortMessage || e.message)) return "The network hasn’t confirmed yet. Check the existing transaction before trying again.";
  return e.shortMessage || e.message || "This step could not complete.";
}
const stages = ["Plan", "Vault and funding", "Approvals", "Publish"];
const titles = { "courier-gas":"Fund Courier gas", deploy: "Create vault", fund: "Fund vault", round: "Propose round", courier: "Propose Courier", "approve-round": "Approve round", "approve-courier": "Approve Courier", external: "Approve proposal" };

export default function Organizer() {
  const [mode,setMode]=useState(null),[config,setConfig]=useState(null),[account,setAccount]=useState(""),[chain,setChain]=useState(0);
  const [draft,setDraft]=useState(empty),[issue,setIssue]=useState(""),[busy,setBusy]=useState(""),[notice,setNotice]=useState("");
  const [external,setExternal]=useState(null),[proposalData,setProposalData]=useState(null);
  const lock=useRef(false), wallet=useRef(null);
  const [manualSwitch,setManualSwitch]=useState(false);
  function save(next) {
    setDraft(next);
    try { localStorage.setItem(KEY,JSON.stringify(next)); } catch {}
  }
  function getWallet() { return wallet.current || (wallet.current=walletProvider()); }
  useEffect(()=>{
    const q=new URLSearchParams(location.search);
    const v=q.get("vault"), i=q.get("proposal"), h=q.get("deployment");
    const externalMode = v && isAddress(v) && /^\d{1,12}$/.test(i || "");
    if (externalMode) { setMode("approve"); setExternal({ vault:getAddress(v), id:i, deployHash:h }); }
    else { setMode("organize"); api("config").then(setConfig).catch(e=>setIssue(readable(e))); }
    try {
      const current=JSON.parse(localStorage.getItem(KEY) || "null");
      if (current && typeof current==="object" && Array.isArray(current.receipts)) setDraft(current);
      const w=getWallet();
      const update=a=>setAccount(a?.[0] || "");
      const network=c=>setChain(Number(c));
      const refresh=()=>{
        w.request({method:"eth_accounts"}).then(update).catch(()=>{});
        w.request({method:"eth_chainId"}).then(network).catch(()=>{});
      };
      refresh();
      window.addEventListener("focus",refresh);
      w.on?.("accountsChanged",update); w.on?.("chainChanged",network);
      return ()=>{
        window.removeEventListener("focus",refresh);
        w.removeListener?.("accountsChanged",update); w.removeListener?.("chainChanged",network);
      };
    } catch {}
  },[]);
  useEffect(()=>{
    if (!external) return;
    api("config").then(async c=>{
      await verifyApprovalVault(external.vault,external.deployHash,c.owner);
      setProposalData(await proposal(external.vault,external.id));
    }).catch(e=>setIssue(readable(e)));
  },[external]);
  async function act(label, fn) {
    if(lock.current) return;
    lock.current=true; setBusy(label);setIssue("");setNotice("");
    try { await fn(); } catch(e){setIssue(readable(e));}
    finally {lock.current=false;setBusy("");}
  }
  async function dryPrepare(input) {
    let prepared=false; await act("Reviewing your setup",async()=>{
      const mayors=addresses([config.owner,input.mayor2,input.mayor3]);
      const entries=parseRecipients(input.recipients);
      const bundle=await api("prepare",{ entries });
      const courierReady=await courierFunded(config.courier); save({...empty, ...bundle, mayors, entries, owner:config.owner, courierAddress:config.courier, courierReady }); prepared=true;
    }); return prepared;
  }
  async function settle(snapshot, kind, pending) {
    if (!hexHash(pending.hash)) throw Error("Invalid tracked transaction. Do not send another until you check MetaMask.");
    const r=await receipt(pending.hash);
    if (r.status !== "success") {
      save({...snapshot,pending:null});
      throw Error("Transaction reverted. Review the explorer receipt before retrying.");
    }
    const next={...snapshot,pending:null,receipts:[...snapshot.receipts,{title:titles[kind],hash:pending.hash}]};
    if (kind==="deploy") {
      if(!r.contractAddress) throw Error("Unexpected deployment receipt. Don’t deploy again.");
      Object.assign(next,{vault:r.contractAddress, deployHash:pending.hash, block:r.blockNumber.toString()});
    } else if (kind==="courier-gas") next.courierReady=true;
    else if (kind==="fund") next.funded=true;
    else if (kind==="round" || kind==="courier") next[kind]=proposalId(r,snapshot.vault);
    else if (kind.startsWith("approve-")) {
      const key=kind.slice(8);
      next.approveHashes={...next.approveHashes,[key]:pending.hash};
    } else if (kind==="external") {
      next.approveHashes={...next.approveHashes,[pending.id]:pending.hash};
      setProposalData(await proposal(pending.vault,pending.id));
    }
    save(next);
  }
  async function tx(kind, request, details={}) {
    await act(titles[kind], async()=>{
      if(draft.pending) throw Error("Check the existing transaction first.");
      const hash=await request();
      const pending={hash,kind,...details};
      const current={...draft,pending};
      save(current);
      await settle(current,kind,pending);
    });
  }
  async function checkApprovals() {
    await act("Checking approvals",async()=>{
      const [round,courier]=await Promise.all([proposal(draft.vault,draft.round),proposal(draft.vault,draft.courier)]);
      if(!round.executed || !courier.executed) {
        save({...draft,roundApproved:round.executed,courierApproved:courier.executed}); setNotice(!round.executed && !courier.executed ? "Both proposals still need a co-approver." : !round.executed ? "The round still needs a co-approver." : "The Courier grant still needs a co-approver.");
        return;
      }
      save({...draft,approved:true});
    });
  }
  function doPublish() {
    return act("Publishing the verified round",async()=>{
      const expires=Math.floor(Date.now()/1000)+600;
      const message=["DropTown: publish the first testnet round","Aevum chain: 44005","Organizer: "+getAddress(draft.owner),"Vault: "+getAddress(draft.vault),"Deployment: "+draft.deployHash.toLowerCase(),"Approved root: "+draft.root.toLowerCase(),"Expires: "+expires].join("\n");
      const signature=await signOperator(getWallet(),draft.owner,message);
      const confirmed=await api("publish",{vault:draft.vault,deployHash:draft.deployHash,entries:draft.entries,signature,expires});
      save({...draft,published:confirmed});
    });
  }
  const join = () => act("Connecting", async()=>{
    const w=getWallet();
    const connected=await connect(w);
    setAccount(connected);
    const network=Number(await w.request({method:"eth_chainId"}));
    setChain(network);
    if (mode==="organize" && config && !matches(connected,config.owner)) return;
    if(network!==44005){await switchToAevum(w);setChain(Number(await w.request({method:"eth_chainId"})));}
  });
  const chooseWallet=()=>act("Opening MetaMask",async()=>{
    setManualSwitch(false);
    const w=getWallet();
    try {
      await w.request({method:"wallet_requestPermissions",params:[{eth_accounts:{}}]});
    } catch(e) {
      setManualSwitch(true);
      if(e.code===4001) throw e;
      setNotice("Open MetaMask to switch wallets, then return to this tab.");
      return;
    }
    const [selected]=await w.request({method:"eth_accounts"});
    setAccount(selected || "");
    setChain(Number(await w.request({method:"eth_chainId"})));
    if (config && !matches(selected,config.owner)) setManualSwitch(true);
  });
  const active = account && chain === 44005;
  const ready = active && config && matches(account, config.owner);
  const mayApprove=active && draft.mayors?.some(a=>a.toLowerCase()!==zeroAddress && matches(a,account)) && !matches(draft.owner,account);
  const amount=units=>formatUnits(BigInt(units),6)+" tUSD8";
  const b=(text,onClick,disabled=false)=> <button type="button" onClick={onClick} disabled={!!busy || disabled}>{text}</button>;
  function approveLink(id) { return "/organize?vault="+draft.vault+"&proposal="+id+"&deployment="+draft.deployHash; }
  const pending=draft.pending && (!external || draft.pending.kind==="external" && draft.pending.id===external.id && matches(draft.pending.vault,external.vault)) ? draft.pending : null;
  const isOrganizer=mode==="organize";
  const wrongOrganizer=isOrganizer && config && account && !matches(account,config.owner) && !draft.published && (draft.approved || draft.round==null || draft.courier==null);
  const walletHelp=wrongOrganizer && <div role="status">
    <p>The connected wallet is not the one funding this drop. Choose the organizer wallet in MetaMask.</p>
    {manualSwitch ? <p>Open MetaMask and select the account ending in <code>{config.owner.slice(-6)}</code>. Then return to this tab. Your roster stays here.</p> :
      <details className={styles.fold}><summary>Which wallet should I choose?</summary><p>Choose the account ending in <code>{config.owner.slice(-6)}</code>. If MetaMask does not open, switch from the wallet app, then come back.</p></details>}
  </div>;
  const walletButton=wrongOrganizer ? b("Switch wallet",chooseWallet) : !account ? b("Connect MetaMask",join) : chain!==44005 ? b("Switch to Aevum Testnet",()=>act("Switching networks",async()=>{const w=getWallet();await switchToAevum(w);setChain(Number(await w.request({method:"eth_chainId"})));})) : null;
  const next=!draft.root?"review":!draft.vault&&!draft.courierReady?"gas":!draft.vault?"deploy":!draft.funded?"fund":draft.round==null?"round":draft.courier==null?"courier":!draft.approved?"approval":!draft.published?"publish":"done";

  const stage = next==="review" ? 0 : ["gas","deploy","fund"].includes(next) ? 1 :
    ["round","courier","approval"].includes(next) ? 2 : next==="publish" ? 3 : 4;

  return <>
    <TopBar active="Organize" address={account} onConnect={join} walletBusy={!!busy} walletPanel={<>
      <p>Connected wallet</p>
      <code>{account}</code>
      <button type="button" className="btn secondary" disabled={!!busy} onClick={event=>{
        const menu=event.currentTarget.closest("details");
        if (menu) { menu.open=false; menu.querySelector("summary")?.focus(); }
        chooseWallet();
      }}>Switch wallet</button>
    </>} />
    <main className={styles.wrap}>
    <header><p>DROP TOWN / ORGANIZER</p><h1>{mode==="approve" ? "Review a drop approval" : "Set up a drop"}</h1>
      <p>Approve each action in MetaMask. DropTown never asks for your private key or recovery phrase.</p></header>
    <section className={styles.card}>
      {(!isOrganizer || next!=="review") && account && walletButton && <div className={styles.walletAction}>{walletButton}</div>}
      {issue && <p className={styles.error} role="alert">{issue}</p>}
      {busy && <p role="status">{busy}…</p>}
      {notice && <p role="status">{notice}</p>}
      {pending ? <div><h2>Waiting for confirmation</h2><p><a target="_blank" rel="noreferrer" href={txUrl(pending.hash)}>View the existing transaction</a>. Don’t send another while this is pending.</p>{b("Check confirmation",()=>act("Checking confirmation",()=>settle(draft,pending.kind,pending)))}</div>
      : mode==="approve" ? proposalData && <div>
        <h2>{proposalData.action===0 ? "Activate round" : proposalData.action===1 ? "Authorize Courier" : "Unsupported proposal"}</h2>
        <p>Vault: <a href={addressUrl(external.vault)} target="_blank" rel="noreferrer"><code>{external.vault}</code></a></p>
        <p>Proposal #{external.id} · {amount(proposalData.b)} {proposalData.action===1 ? "total relay cap" : "round total"}</p>
        <p>{proposalData.action===0 ? "Approved recipient root: " : "Courier address: "}<code>{proposalData.action===0 ? proposalData.a : "0x"+proposalData.a.slice(-40)}</code></p>
        {proposalData.action===1 && <p>Per claim: {amount(proposalData.d)}</p>}
        <p>{proposalData.action===0 ? "Claims close" : "Grant expires"}: {new Date(Number(proposalData.c)*1000).toLocaleString()}</p>
        {proposalData.executed ? <strong>This proposal is already approved.</strong> :
          b("Review approval in MetaMask",()=>tx("external",()=>approve(getWallet(),account,external.vault,external.id),external),!active || ![0,1].includes(proposalData.action))}
      </div>
      : isOrganizer && config && <div>
        <ol className={styles.track} aria-label="Setup stages">
          {stages.map((label,index)=><li key={label} aria-current={index===stage?"step":undefined} data-done={index<stage}>
            {label}{index<stage && <span className={styles.srOnly}> (completed)</span>}
          </li>)}
        </ol>
        {next!=="review" && walletHelp}
        {next==="review" ? <RosterWizard key={config.owner} owner={config.owner} busy={busy} onPrepare={dryPrepare} canPrepare={ready} walletAction={walletButton} walletHelp={walletHelp}/> : <>
          <p className={styles.summary}><strong>{amount(draft.total)}</strong><span>{draft.entries.length} {draft.entries.length===1 ? "recipient" : "recipients"} · 7-day claim window</span></p>
          {draft.vault && <details className={styles.fold}><summary>Vault details</summary><a target="_blank" rel="noreferrer" href={addressUrl(draft.vault)}><code>{draft.vault}</code></a></details>}
          {next==="gas" && <><h2>Fund the Courier’s testnet gas</h2><p>This is a one-time 0.01 tQDAY transfer to the hosted service wallet. Courier uses this gas so claimers don’t have to pay.</p>
            <p>Service wallet: <a href={addressUrl(draft.courierAddress)} target="_blank" rel="noreferrer"><code>{draft.courierAddress}</code></a></p>
            {b("Send 0.01 tQDAY in MetaMask",()=>tx("courier-gas",()=>sendCourierGas(getWallet(),draft.owner,draft.courierAddress)),!ready)}{" "}
            {b("Check gas balance",()=>act("Checking Courier gas",async()=>{if(await courierFunded(draft.courierAddress)) save({...draft,courierReady:true}); else setNotice("Courier still needs at least 0.001 tQDAY.");}))}</>}
          {next==="deploy" && <><h2>Create the vault</h2><p>One testnet transaction creates the vault. It does not move tUSD8.</p>{b("Deploy vault in MetaMask",()=>tx("deploy",()=>sendDeploy(getWallet(),draft.owner,draft.mayors,draft.total)),!ready)} {b("Edit plan",()=>save(empty))}</>}
          {next==="fund" && <><h2>Fund the vault</h2><p>MetaMask asks for one authorization limited to this vault and this amount, then one transaction. No open-ended spending allowance.</p>{b("Fund "+amount(draft.total),()=>tx("fund",()=>sendFund(getWallet(),draft.owner,draft.vault,draft.total)),!ready)}</>}
          {next==="round" && <><h2>Next: Propose the round</h2><p>Your vault is funded. This transaction records the recipient list and claim window. It does not pay anyone.</p>{b("Propose round in MetaMask",()=>tx("round",()=>sendProposal(getWallet(),draft.owner,draft,"round",draft.courierAddress)),!ready)}</>}
          {next==="courier" && <><h2>Next: Let Courier pay claim gas</h2><p>This sets Courier’s spending limits. Courier pays claim gas. Total cap: {amount(draft.total)}. Per-claim cap: {amount(draft.max)}. The grant expires after 8 days.</p>{b("Propose Courier grant",()=>tx("courier",()=>sendProposal(getWallet(),draft.owner,draft,"courier",draft.courierAddress)),!ready)}</>}
          {next==="approval" && <><h2>Next: Get your co-approver’s sign-off</h2><p>{draft.mayors?.[2] && !matches(draft.mayors[2],zeroAddress) ? "Send this link to your co-approver or backup. Only one needs to sign." : "Send this link to your co-approver to sign."} Then check the approval to continue.</p>
            {[draft.roundApproved ? "courier" : "round"].map(kind=><div className={styles.approval} key={kind}><a href={approveLink(draft[kind])} target="_blank" rel="noreferrer">Review {kind} proposal #{draft[kind]}</a>
              {b("Copy link",()=>act("Copying",async()=>{await navigator.clipboard.writeText(new URL(approveLink(draft[kind]),location.origin).href);setNotice("Approval link copied.");}))}
              {mayApprove && !draft.approveHashes[kind] && b("Approve here",()=>tx("approve-"+kind,()=>approve(getWallet(),account,draft.vault,draft[kind])))}</div>)}
            {b("Check approval",checkApprovals)}</>}
          {next==="publish" && <><h2>Next: Open the round</h2><p>Sign a message as the organizer. Courier verifies the on-chain approvals and saves the approved list. This step doesn’t send a transaction.</p>{b("Sign and publish",doPublish,!ready)}</>}
          {next==="done" && <><h2>Round published</h2><p>Share the verified city district with recipients. They check eligibility, sign once, and Courier pays the gas. Confirm the live service before distributing the link.</p>{b("Copy claim link",()=>act("Copying",async()=>{await navigator.clipboard.writeText(new URL("/claim",location.origin).href);setNotice("Claim link copied.");}))}<p><a href="/claim">Open claim page</a> · <a href={"/city?vault="+encodeURIComponent(draft.vault)}>View the verified city</a> · <a href="/districts">Campaign directory</a></p></>}
        </>}
      </div>}
      {draft.receipts.length>0 && <details><summary>Confirmed transactions</summary><ul>{draft.receipts.map(x=><li key={x.hash}><a href={txUrl(x.hash)} target="_blank" rel="noreferrer">{x.title}</a></li>)}</ul></details>}
    </section>
    </main>
  </>;
}
