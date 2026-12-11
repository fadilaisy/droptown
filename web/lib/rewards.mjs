const lc = x => String(x ?? "").toLowerCase();
const units = v => { try { const n = BigInt(v ?? 0); return n >= 0n ? n : 0n; } catch { return 0n; } };
export function availability(city, wallet, now = Math.floor(Date.now()/1000), stale = false) {
  if (!city || stale || city.claimListCurrent === false) return "unknown";
  if (!wallet) return "not-listed";
  if (wallet.status === "claimed") return "claimed";
  if (wallet.status !== "eligible") return wallet.status === "under review" ? "review" : "not-listed";
  if (Number(city.roundDeadline)>0 && now>Number(city.roundDeadline)) return "closed";
  const c=city.courier??{};
  if (city.paused || c.revoked || (Number(c.expiry)>0 && now>Number(c.expiry))) return "paused";
  if (units(wallet.amount)>units(c.perClaimCap) || units(c.spent)+units(wallet.amount)>units(c.cap)) return "paused";
  return "available";
}
export function historyFor(city,address) {
  const e=city?.evolution;
  if (!e || e.mode!=="live" || e.simulated || Number(e.round)!==Number(city.round) || lc(e.vault)!==lc(city.vault) || !Array.isArray(e.properties)) return null;
  const p=e.properties.find(x=>lc(x.wallet)===lc(address)), rounds=new Map();
  for(const h of p?.claims??[]) {
    if (!/^0x[0-9a-f]{64}$/i.test(h.tx??"") || !Number.isSafeInteger(Number(h.round)) || Number(h.round)<1 || Number(h.round)>Number(city.round) || !/^\d+$/.test(String(h.amount??"")) || units(h.amount)===0n) continue;
    if(!rounds.has(Number(h.round))) rounds.set(Number(h.round),h);
  }
  const history=[...rounds.values()].sort((a,b)=>Number(b.round)-Number(a.round)), count=history.length;
  const level=count>=25?"Veteran":count>=10?"Established citizen":count>=3?"Citizen":count>=1?"Resident":"New resident";
  const next=count<1?1:count<3?3:count<10?10:count<25?25:null;
  return {history,count,level,next,total:history.reduce((n,h)=>n+units(h.amount),0n)};
}
export function formatReward(v) { const n=units(v); return (n/1000000n).toString()+"."+(n%1000000n).toString().padStart(6,"0"); }
