export const validVault = v => /^0x[0-9a-f]{40}$/i.test(v??"");
export function validDistricts(data) {
 if(Number(data?.chainId)!==44005||!Array.isArray(data.campaigns))throw Error("Unable to verify the campaign directory.");
 const seen=new Set();
 return data.campaigns.filter(c=>{
  const v=String(c.vault??"").toLowerCase();
  if(!validVault(v)||seen.has(v)||!Number.isSafeInteger(c.round)||c.round<1||c.token!=="tUSD8"||!["open","closed","unavailable"].includes(c.status))return false;
  seen.add(v);return true;
 });
}
export function districtLink(vault){if(!validVault(vault))throw Error("Invalid vault");return "/city?vault="+encodeURIComponent(vault)}
export function receiptCSV(vault,history) {
 if(!validVault(vault))throw Error("Invalid vault");
 const rows=[["chain_id","vault","round","amount_base_units","token","transaction_hash","gasless"]];
 for(const h of history??[]){
  if(!Number.isSafeInteger(Number(h.round))||Number(h.round)<1||!/^\d+$/.test(String(h.amount))||!/^0x[0-9a-f]{64}$/i.test(h.tx??""))continue;
  rows.push([44005,vault,Number(h.round),h.amount,"tUSD8",h.tx,h.gasless===true?"yes":"no"]);
 }
 return rows.map(r=>r.join(",")).join("\r\n")+"\r\n";
}
