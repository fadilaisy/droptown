import Link from "next/link";
import { CITY_HOME, SAMPLE_CITY_PATH, short } from "../lib/aevum";

export default function TopBar({ active, address, onConnect, sample = false, walletControl = true, hideClaim = false }) {
  const city = sample ? SAMPLE_CITY_PATH : CITY_HOME;
  return (
    <header className="topbar">
      <Link className="brand" href={city}>Drop City</Link>
      <nav aria-label="Main navigation" className="main-nav">
        <Link className="nav" href={city} aria-current={active === "City" ? "page" : undefined}>City</Link>
        {!sample && !hideClaim && <Link className="nav" href="/claim" aria-current={active === "Claim" ? "page" : undefined}>Claim</Link>}
        {!sample && <Link className="nav" href="/organize" aria-current={active === "Organize" ? "page" : undefined}>Organize</Link>}
      </nav>
      <div className="spacer" />
      <span className="network">{sample ? "Demo mode" : "● Aevum testnet 44005"}</span>
      {!sample && walletControl && <button className="wallet" onClick={onConnect}>{address ? short(address) : "Connect wallet"}</button>}
    </header>
  );
}
