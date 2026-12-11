"use client";
import {useEffect,useState} from "react";
import TopBar from "../../components/TopBar";
import {COURIER_URL,short,wib,addressUrl} from "../../lib/aevum";
import {validDistricts,districtLink} from "../../lib/districts.mjs";
export default function Districts(){
 const [data,setData]=useState(null),[error,setError]=useState(""),[attempt,setAttempt]=useState(0),[filter,setFilter]=useState("all");
 useEffect(()=>{let stop=false;setError("");setData(null);
 (async()=>{try{const r=await fetch(COURIER_URL+"/campaigns",{cache:"no-store"});if(!r.ok)throw Error("Campaign directory is temporarily unavailable.");const d=await r.json();if(!stop)setData(validDistricts(d));}catch(e){if(!stop)setError(e.message);}})();return()=>{stop=true}},[attempt]);
 const list=data?.filter(x=>filter==="all"||x.status===filter)??[];
 return <><TopBar active="City" walletControl={false}/><main className="body district-directory">
   <div className="row"><div><h1 className="h1">Explore districts</h1><p className="lede">Published campaigns on Aevum testnet. Explore only verified vaults.</p></div><a className="btn secondary" href="/city">Back to city</a></div>
   <div className="district-filters"><label>Show <select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All published</option><option value="open">Open</option><option value="unavailable">Unavailable</option><option value="closed">Closed</option></select></label><button className="btn secondary" onClick={()=>setAttempt(n=>n+1)}>Refresh</button></div>
   {error?<p className="card" role="alert">{error} Your eligibility has not been checked.</p>:data===null?<p role="status">Checking published campaigns…</p>:list.length===0?<div className="card"><h2 className="h2">{data.length?"No campaigns match this filter":"No published campaigns yet"}</h2><p className="text">New districts appear when a verified campaign is published. No future rewards are guaranteed.</p><a className="nav" href="/organize">Organizer workspace</a></div>:<div className="district-grid">{list.map(c=><article className="ccard" key={c.vault}><div className="district-art"><img src="/city-art.svg" alt="Drop City district map"/></div><span className="ctag" data-tone={c.status==="open"?"route":"neutral"}>{c.status==="open"?"Open for eligibility checks":c.status==="closed"?"Closed":"Temporarily unavailable"}</span><h2 className="h2">District · {short(c.vault)}</h2><p className="text">Round {c.round} · {c.token}</p>{c.roundDeadline&&<p className="hint">Claim deadline: {wib(c.roundDeadline)}</p>}<a className="nav" href={addressUrl(c.vault)} target="_blank" rel="noreferrer">Verify vault on explorer</a><a className="btn primary" href={districtLink(c.vault)}>Explore city</a></article>)}</div>}
   <p className="hint">Campaign listings are not a guarantee that your wallet is eligible. The current hosted deployment supports its configured vault.</p>
 </main></>;
}
