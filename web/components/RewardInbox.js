"use client";
import {useEffect,useState} from "react";
import {availability,historyFor,formatReward} from "../lib/rewards.mjs";
import {short,txUrl,wib} from "../lib/aevum";
import {receiptCSV} from "../lib/districts.mjs";
const labels={available:"Available to claim",claimed:"Delivered this round",closed:"Claim window closed",paused:"Delivery temporarily unavailable",unknown:"Checking current availability",review:"Eligibility under review","not-listed":"No reward on this round's list"};
export default function RewardInbox({city,me,mine,stale,onClaim,claimBlocked=false}) {
  const [watch,setWatch]=useState(null),[notice,setNotice]=useState(""),[now,setNow]=useState(()=>Math.floor(Date.now()/1000));
  const key=me&&city.vault?"dropcity:reward-watch:"+city.vault.toLowerCase()+":"+me.toLowerCase():null;
  const state=availability(city,mine,now,stale),h=historyFor(city,me);
  useEffect(()=>{const id=setInterval(()=>setNow(Math.floor(Date.now()/1000)),15000);return()=>clearInterval(id)},[]);
  useEffect(()=>{setNotice("");try{setWatch(key?JSON.parse(localStorage.getItem(key)||"null"):null)}catch{setWatch(null)}},[key]);
  useEffect(()=>{
    if(!key||watch?.key!==key||stale||state==="unknown")return;
    if(Number(city.round)>watch.round||(state==="available"&&!watch.available))setNotice(state==="available"?"A reward is available in round "+city.round+".":"Round "+city.round+" is recorded. Check your eligibility.");
    if(Number(city.round)!==watch.round||watch.available!==(state==="available")){
      const next={key,round:Number(city.round),available:state==="available"};
      try{localStorage.setItem(key,JSON.stringify(next));setWatch(next)}catch{}
    }
  },[key,watch,city.round,state,stale]);
  function toggleWatch(){
    try{
      if(watch?.key===key){localStorage.removeItem(key);setWatch(null);setNotice("")}
      else{const next={key,round:Number(city.round),available:state==="available"};localStorage.setItem(key,JSON.stringify(next));setWatch(next)}
    }catch{setNotice("Browser storage is unavailable. Watch settings could not be saved.")}
  }
  if(!me)return <section className="ccard reward-inbox" id="my-rewards" data-testid="reward-inbox" aria-label="My rewards"><h2 className="h2">Your reward inbox</h2>{claimBlocked ? <p className="text">Check back when live claims are available.</p> : <><p className="text">Connect your wallet to see current rewards and confirmed claim history. Checking is free.</p><a className="btn primary" href="/claim" onClick={onClaim}>Open my inbox</a></>}</section>;
  return <section className="ccard reward-inbox" id="my-rewards" data-testid="reward-inbox" aria-label="My rewards">
    <h2 className="h2">Your reward inbox</h2><p className="hint">{short(me)} · Current vault</p>
    <div className="reward-section" data-testid="reward-current"><span className="tag">Round {city.round}</span><h3 className="h2">{labels[state]}</h3>
      {state==="available"&&<><p className="claim-amount">{formatReward(mine.amount)} <span>tUSD8</span></p><p className="text">One signature. You pay 0 tQDAY.</p><a className="btn primary" href="/claim" onClick={onClaim}>Open claim</a></>}
      {!claimBlocked&&["paused","unknown","review","not-listed"].includes(state)&&<a className="btn secondary" href="/claim" onClick={onClaim}>Check eligibility or delivery status</a>}
      {Number(city.roundDeadline)>0&&<p className="hint">Claim deadline: {wib(city.roundDeadline)}</p>}
    </div>
    <div className="reward-section"><h3 className="h2">Your home &amp; claim history</h3>
      {h===null?<p className="text">Verified history is temporarily unavailable.</p>:<>
        <span className="tag" data-testid="citizenship-level">{h.level}</span>
        <p className="claim-amount" data-testid="lifetime-rewards">{formatReward(h.total)} <span>tUSD8 received in this vault</span></p>
        <p className="hint">{h.count} confirmed {h.count===1?"round":"rounds"}</p>
        {h.next&&<><progress max={h.next} value={h.count} aria-label="Cosmetic home progression"/><p className="hint">{h.next-h.count} more confirmed rounds to the next home level.</p></>}
        <p className="hint">Home levels are cosmetic and do not guarantee future eligibility.</p>
        {h.history.length>0 && <button className="btn secondary" type="button" onClick={()=>{const url=URL.createObjectURL(new Blob([receiptCSV(city.vault,h.history)],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="drop-town-confirmed-receipts.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}}>Download confirmed receipts</button>}
        {h.history.length?<details open={h.count<=3}><summary>Confirmed receipts ({h.count})</summary><ul className="feed">{h.history.map(r=><li key={r.tx}><div><p className="msg">Round {r.round} · +{formatReward(r.amount)} tUSD8</p><p className="meta">{r.gasless?"Courier paid gas":"Self-paid claim"} · <a href={txUrl(r.tx)} target="_blank" rel="noreferrer">View receipt</a></p></div></li>)}</ul></details>:<p className="text">Your first confirmed claim will appear here.</p>}
      </>}
    </div>
    <div className="reward-section"><h3 className="h2">Next reward</h3><p className="text">No future round is promised. Watch this vault for actual published rounds.</p>
      {notice&&<p className="text" role="status" data-testid="watch-notice">{notice}</p>}
      <button className="btn secondary" type="button" aria-pressed={watch?.key===key} onClick={toggleWatch}>{watch?.key===key?"Stop watching this vault":"Watch for new rewards"}</button>
      <p className="hint">In-app alerts appear while the page is open or when you return. No background notifications.</p>
    </div>
  </section>;
}
