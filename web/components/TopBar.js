import Link from "next/link";
import SoundToggle from "./SoundToggle";
import { CITY_HOME, SAMPLE_CITY_PATH, short } from "../lib/aevum";

export default function TopBar({ active, address, onConnect, sample = false, walletControl = true, walletPanel, walletBusy = false, onClaim }) {
  const city = sample ? SAMPLE_CITY_PATH : CITY_HOME;
  const keepSetup = active === "Organize" ? { target: "_blank", rel: "noopener noreferrer" } : {};
  return (
    <header className={active === "Organize" ? "topbar organizer-topbar" : "topbar"}>
      <Link className="brand" href={city} {...keepSetup}>Drop City</Link>
      <nav aria-label="Main navigation" className="main-nav">
        <Link className="nav" href={city} {...keepSetup} aria-current={active === "City" ? "page" : undefined}>City</Link>
        {!sample && <Link className="nav" href="/claim" onClick={onClaim} {...keepSetup} aria-current={active === "Claim" ? "page" : undefined}>Claim</Link>}
      </nav>
      <div className="spacer" />
      <span className="network">{sample ? "Demo mode" : "● Aevum testnet 44005"}</span>
      <SoundToggle />
      {!sample && walletControl && (address && walletPanel ? (
        <details className="topbar-wallet" onKeyDown={(event) => {
          if (event.key === "Escape" && event.currentTarget.open) {
            event.currentTarget.open = false;
            event.currentTarget.querySelector("summary")?.focus();
          }
        }}>
          <summary className="wallet" aria-label={"Wallet options for " + short(address)}>{short(address)}</summary>
          <div className="topbar-wallet-panel">{walletPanel}</div>
        </details>
      ) : <button type="button" className="wallet" onClick={onConnect} disabled={walletBusy}>{address ? short(address) : "Connect wallet"}</button>)}
    </header>
  );
}
