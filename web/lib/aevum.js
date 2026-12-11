// Chain + app config for the browser. Aevum testnet 44005 only.
import { defineChain } from "viem";

export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL ?? "https://rpc-test.qday.info";
export const EXPLORER = process.env.NEXT_PUBLIC_EXPLORER ?? "https://explorer-test.qday.info";
export const SAMPLE_CITY_PATH = "/city?sample=1";
export const LIVE_ONLY = process.env.NEXT_PUBLIC_LIVE_ONLY === "1";
export const SAMPLE_ENABLED = !LIVE_ONLY || process.env.NEXT_PUBLIC_ENABLE_SAMPLE === "1";
// Only practice deployments can default to the sample city.
export const CITY_HOME = LIVE_ONLY || process.env.NEXT_PUBLIC_COURIER_URL || process.env.NODE_ENV === "development" ? "/city" : SAMPLE_CITY_PATH;
export const COURIER_URL = (process.env.NEXT_PUBLIC_COURIER_URL ?? "http://localhost:8787").replace(/\/+$/, "");

export const aevum = defineChain({
  id: 44005,
  name: "QDay Aevum testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
  blockExplorers: { default: { name: "QDay Explorer", url: EXPLORER } },
});

export const short = (a, head = 4, tail = 4) => (a ? `${a.slice(0, 2 + head)}…${a.slice(-tail)}` : "");
export const tusd8 = (units) => (Number(units) / 1e6).toFixed(6);
export const txUrl = (hash) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (a) => `${EXPLORER}/address/${a}`;

/** Format a unix time in WIB (UTC+7), e.g. "Dec 15, 23:59 WIB". */
export function wib(unix) {
  const d = new Date(Number(unix) * 1000);
  const s = d.toLocaleString("en-US", { timeZone: "Asia/Jakarta", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  return `${s} WIB`;
}

export const clock = (d = new Date()) => d.toLocaleTimeString("en-GB", { hour12: false });
