"use client";
import { useEffect, useRef, useState } from "react";
import { formatUnits } from "viem";
import { addresses, parseRecipients } from "../../lib/organizer.mjs";
import styles from "./organize.module.css";

const blank={ mayor2:"",mayor3:"",recipients:"" };
const clip = a => a.slice(0,6)+"…"+a.slice(-4);
const titles=["Choose a roster","Add a co-approver","Add a backup approver","Add recipients","Review the roster"];
const stages=["START","APPROVALS","OPTIONAL BACKUP","RECIPIENTS","REVIEW"];
export default function RosterWizard({ owner, busy, onPrepare, canPrepare, walletAction, walletHelp }) {
  const [step, setStep]=useState(0), [input,setInput]=useState(blank), [demo,setDemo]=useState(null), [saved,setSaved]=useState(null), [storeTeam,setStoreTeam]=useState(false),[issue,setIssue]=useState("");
  const heading=useRef(null);
  const storage="droptown:team:v1:"+owner.toLowerCase();
  const rosterKey="droptown:roster:v1:"+owner.toLowerCase();
  const [restored,setRestored]=useState(false);
  useEffect(()=>{
    try {
      const record=JSON.parse(sessionStorage.getItem(rosterKey)||"null");
      if (Number.isInteger(record?.step) && record.step>=1 && record.step<=4 &&
          Object.keys(blank).every(k=>typeof record.input?.[k]==="string")) {
        setInput(record.input);
        setStep(record.step);
        setStoreTeam(record.storeTeam===true);
      }
    } catch {}
    setRestored(true);
  },[rosterKey]);
  useEffect(()=>{
    if (!restored) return;
    try {
      if (step===0) sessionStorage.removeItem(rosterKey);
      else sessionStorage.setItem(rosterKey,JSON.stringify({step,input,storeTeam}));
    } catch {}
  },[restored,rosterKey,step,input,storeTeam]);
  useEffect(()=>{
    try {
      const parts=new URLSearchParams(location.hash.slice(1)).get("demo")?.split(",");
      if(parts?.length===3 || parts?.length===4){
        const [mayor2,mayor3,claimer,amount]=parts.length===3 ? [parts[0],"",parts[1],parts[2]] : parts;
        const recipients=claimer+", "+amount;
        addresses([owner,mayor2,mayor3]); parseRecipients(recipients);
        setDemo({mayor2,mayor3,recipients});
      }
      const record=JSON.parse(localStorage.getItem(storage)||"null");
      if(record && typeof record.mayor2==="string" && typeof record.mayor3==="string"){
        addresses([owner,record.mayor2,record.mayor3]); setSaved(record);
      }
    } catch {}
  },[owner,storage]);
  useEffect(()=>{if(step)heading.current?.focus();},[step]);
  function transition(n) {setIssue("");setStep(n);}
  function change(e,k){setInput({...input,[k]:e.target.value});setIssue("");}
  function select(record,to){setInput(record);transition(to);}
  function next(e){
    e.preventDefault();
    try{
      if(step===1 || step===2) addresses([owner,input.mayor2,input.mayor3]);
      if(step===3)parseRecipients(input.recipients);
      transition(step===1 ? 3 : step+1);
    }catch(e){setIssue(e.shortMessage ?? e.message);}
  }
  function addBackup() {
    try { addresses([owner,input.mayor2]); transition(2); }
    catch(e) { setIssue(e.message); }
  }
  async function importList(e){
    const f=e.target.files?.[0]; if(!f)return;
    try{
      if(f.size>8192)throw Error("Choose a small CSV with up to 20 wallets.");
      const raw=(await f.text()).replace(/^\uFEFF/,"").replace(/^\s*(?:address|wallet)\s*,\s*amount\s*\r?\n/i,"").replace(/"/g,"").trim();
      parseRecipients(raw);setInput(x=>({...x,recipients:raw}));setIssue("");
    }catch(e){setIssue(e.message);}
    finally{e.target.value="";}
  }
  let entries=[];
  if(step===4){try{entries=parseRecipients(input.recipients);}catch{}}
  const total=entries.reduce((n,e)=>n+BigInt(e.amount),0n);
  return <div className={styles.wizard}>
    <div className={styles.eyebrow}>SETUP / {stages[step]}</div>
    <h2 tabIndex={-1} ref={heading}>{titles[step]}</h2>
    {issue&&<p className={styles.error} role="alert">{issue}</p>}
    {step===0 ? <div>
      <p>Start with a recipient list. You and one co-approver will sign off on the drop.</p>
      {demo && <button type="button" onClick={()=>select(demo,4)}>Load demo round</button>}
      {saved && <button type="button" className={demo?styles.secondary:""} onClick={()=>select({...saved,recipients:""},3)}>Use saved approvers</button>}
      <button type="button" className={demo || saved ? styles.secondary : ""} onClick={()=>select(blank,1)}>Set up manually</button>
    </div>
    : step===4 ? <div>
      <p className={styles.payout}><strong>{formatUnits(total,6)}</strong><span>tUSD8 total</span></p>
      <p>{entries.length} {entries.length===1?"recipient":"recipients"} · you and one co-approver sign</p>
      <details className={styles.fold}><summary>Approver wallets</summary>
        <dl><dt>You (organizer)</dt><dd><code>{owner}</code></dd><dt>Co-approver</dt><dd><code>{input.mayor2}</code></dd>{input.mayor3.trim() && <><dt>Backup approver</dt><dd><code>{input.mayor3}</code></dd></>}</dl>
      </details>
      <details className={styles.fold}><summary>Recipient allocations</summary><ul>{entries.map(e=><li key={e.address}><code title={e.address}>{clip(e.address)}</code> <span>{formatUnits(BigInt(e.amount),6)} tUSD8</span><details><summary>Full address</summary><code>{e.address}</code></details></li>)}</ul></details>
      <label className={styles.check}><input type="checkbox" checked={storeTeam} onChange={e=>setStoreTeam(e.target.checked)} /> Remember these approvers in this browser</label>
      {walletHelp}
      {!canPrepare ? walletAction : <button type="button" disabled={!!busy || !entries.length} onClick={async()=>{
        if(await onPrepare(input)){
          try{sessionStorage.removeItem(rosterKey);}catch{}
          if(storeTeam){try{localStorage.setItem(storage,JSON.stringify({mayor2:input.mayor2,mayor3:input.mayor3}));}catch{}}
        }
      }}>Review round</button>}
      <button type="button" className={styles.secondary} disabled={!!busy} onClick={()=>transition(1)}>Edit roster</button>
    </div> : <form onSubmit={next}>
      {step===1 || step===2 ? <>
        <p>{step===1 ? "This wallet approves the drop alongside yours. You don't need a third wallet." : "Use a different wallet. Your backup can sign instead of your co-approver."}</p>
        <label>{step===1 ? "Co-approver’s public address" : "Backup approver’s public address"}<input required={step===1} autoComplete="off" spellCheck="false" placeholder="0x…" value={step===1?input.mayor2:input.mayor3} onChange={e=>change(e,step===1?"mayor2":"mayor3")}/></label>
      </> : <>
        <p>One wallet address and tUSD8 amount per line. DropTown builds the proofs for you.</p>
        <label>Approved recipients and amounts<textarea required rows={4} spellCheck="false" placeholder="0x… , 0.1" value={input.recipients} onChange={e=>change(e,"recipients")}/></label>
        <label className={styles.import}>Or import a CSV<input type="file" accept=".csv,text/csv" onChange={importList}/></label>
      </>}
      <button type="submit">Continue</button>
      {step===1 && <button type="button" className={styles.secondary} onClick={addBackup}>{input.mayor3.trim() ? "Edit backup approver" : "Add backup approver (optional)"}</button>}
      <button type="button" className={styles.secondary} onClick={()=>transition(step===3 ? 1 : step-1)}>Back</button>
    </form>}
  </div>;
}
