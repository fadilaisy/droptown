"use client";
import { useEffect, useRef, useState } from "react";
import { formatUnits, getAddress } from "viem";
import { addresses, parseRecipients } from "../../lib/organizer.mjs";
import styles from "./organize.module.css";

const blank={ mayor2:"",mayor3:"",recipients:"" };
const clip = a => a.slice(0,6)+"…"+a.slice(-4);
const titles=["Choose a roster","Add Mayor B","Add Mayor C","Add recipients","Review the roster"];
export default function RosterWizard({ owner, busy, onPrepare, canPrepare, walletAction, walletHint }) {
  const [step, setStep]=useState(0), [input,setInput]=useState(blank), [demo,setDemo]=useState(null), [saved,setSaved]=useState(null), [storeTeam,setStoreTeam]=useState(false),[issue,setIssue]=useState("");
  const heading=useRef(null);
  const storage="droptown:team:v1:"+owner.toLowerCase();
  useEffect(()=>{
    try {
      const parts=new URLSearchParams(location.hash.slice(1)).get("demo")?.split(",");
      if(parts?.length===4){
        const [mayor2,mayor3,claimer,amount]=parts;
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
      if(step===1){const b=getAddress(input.mayor2);if(b.toLowerCase()===owner.toLowerCase() || /^0x0{40}$/i.test(b)) throw Error("Mayor B needs a different, nonzero public wallet address.");}
      if(step===2)addresses([owner,input.mayor2,input.mayor3]);
      if(step===3)parseRecipients(input.recipients);
      transition(step+1);
    }catch(e){setIssue(step===1 ? "Enter a valid wallet address different from Mayor A." : e.shortMessage ?? e.message);}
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
    <div className={styles.eyebrow}>{step===0?"SETUP / START":"SETUP / "+String(step).padStart(2,"0")+" OF 04"}</div>
    <h2 tabIndex={-1} ref={heading}>{titles[step]}</h2>
    {issue&&<p className={styles.error} role="alert">{issue}</p>}
    {step===0 ? <div>
      <p>Pick a starting point. Your organizer wallet will be Mayor A when you connect.</p>
      {demo && <button type="button" onClick={()=>select(demo,4)}>Load demo round</button>}
      {saved && <button type="button" className={demo?styles.secondary:""} onClick={()=>select({...saved,recipients:""},3)}>Use saved Mayor team</button>}
      <button type="button" className={demo || saved ? styles.secondary : ""} onClick={()=>select(blank,1)}>Set up manually</button>
    </div>
    : step===4 ? <div>
      <p className={styles.payout}><strong>{formatUnits(total,6)}</strong><span>tUSD8 total</span></p>
      <p>{entries.length} {entries.length===1?"recipient":"recipients"} · two Mayor approvals required</p>
      <details className={styles.fold}><summary>Mayor wallets</summary>
        <dl><dt>Mayor A · you</dt><dd><code>{owner}</code></dd><dt>Mayor B</dt><dd><code>{input.mayor2}</code></dd><dt>Mayor C</dt><dd><code>{input.mayor3}</code></dd></dl>
      </details>
      <details className={styles.fold}><summary>Recipient allocations</summary><ul>{entries.map(e=><li key={e.address}><code title={e.address}>{clip(e.address)}</code> <span>{formatUnits(BigInt(e.amount),6)} tUSD8</span><details><summary>Full address</summary><code>{e.address}</code></details></li>)}</ul></details>
      <label className={styles.check}><input type="checkbox" checked={storeTeam} onChange={e=>setStoreTeam(e.target.checked)} /> Remember these Mayors in this browser</label>
      {walletHint && <p role="status">{walletHint}</p>}
      {!canPrepare ? walletAction : <button type="button" disabled={!!busy || !entries.length} onClick={async()=>{
        if(await onPrepare(input) && storeTeam){try{localStorage.setItem(storage,JSON.stringify({mayor2:input.mayor2,mayor3:input.mayor3}));}catch{}}
      }}>Review round</button>}
      <button type="button" className={styles.secondary} disabled={!!busy} onClick={()=>transition(1)}>Edit roster</button>
    </div> : <form onSubmit={next}>
      {step===1 || step===2 ? <>
        <p>{step===1?"This Mayor can approve the drop from their own wallet.":"Choose a backup Mayor. Only one of the other two Mayors needs to approve."}</p>
        <label>Mayor {step===1?"B":"C"}’s public address<input required autoComplete="off" spellCheck="false" placeholder="0x…" value={step===1?input.mayor2:input.mayor3} onChange={e=>change(e,step===1?"mayor2":"mayor3")}/></label>
      </> : <>
        <p>One wallet address and tUSD8 amount per line. DropTown builds the proofs for you.</p>
        <label>Approved recipients and amounts<textarea required rows={4} spellCheck="false" placeholder="0x… , 0.1" value={input.recipients} onChange={e=>change(e,"recipients")}/></label>
        <label className={styles.import}>Or import a CSV<input type="file" accept=".csv,text/csv" onChange={importList}/></label>
      </>}
      <button type="submit">Continue</button>
      <button type="button" className={styles.secondary} onClick={()=>transition(step-1)}>Back</button>
    </form>}
  </div>;
}
