"use client";
// City screen, built from Figma page "6 · City screen" (frame 38:190) on the Foundation tokens.
// Data: GET /city (public, neutral statuses) and GET /city/evolution (durable store: stages,
// stable homes, confirmed deliveries) on the Courier, polled every 4 s.
// /city?sample=1 shows a sample town with a visible "Sample data" banner, for rehearsal without a chain.
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Image from "next/image";
import TopBar from "../../components/TopBar";
import CityCanvas from "../../components/CityCanvas";
import { short, tusd8, txUrl, addressUrl, wib, LIVE_ONLY, SAMPLE_CITY_PATH } from "../../lib/aevum";
import { hasWallet, connect, onWalletChange } from "../../lib/wallet";
import { fetchCity, sampleCity, describe, AGENT_COLOR, POLL_MS } from "../../lib/city";
import CityProgress from "../../components/CityProgress";
import Deliveries from "../../components/Deliveries";
import RewardInbox from "../../components/RewardInbox";
import { availability } from "../../lib/rewards.mjs";
import EligibilityBar from "../../components/EligibilityBar";
import BottomSheet from "../../components/BottomSheet";
import ClaimDrawer from "../../components/ClaimDrawer";

const fmt = (u) => Number(tusd8(u ?? 0)).toLocaleString("en-US", { maximumFractionDigits: 2 });
// Public statuses from the Courier (agents/src/privacy.js). Neutral words; no public restriction marks.
const STATUS = {
  claimed: { glyph: "▮", label: "Claimed", tone: "claimed" },
  eligible: { glyph: "⌂", label: "Can claim", tone: "route" },
  "under review": { glyph: "…", label: "Under review", tone: "neutral" },
  "not eligible this round": { glyph: "⌂", label: "Not on this round's list", tone: "neutral" },
};
const statusOf = (s) => STATUS[s] ?? STATUS["not eligible this round"];
const MISSION = [
  { title: "Run a sample airdrop", copy: "Your goal: send 0.1 tUSD8 to one eligible wallet without asking them to pay gas.", action: "Fund the vault" },
  { title: "Vault funded", copy: "The Factory puts 0.1 tUSD8 in the vault. Nothing has been paid out yet.", action: "Approve the round" },
  { title: "Round approved", copy: "Two of three Mayors approved the recipient list. The Courier can now deliver the payout and cover the gas.", action: "Send the demo payout" },
  { title: "Sample payout delivered", copy: "The Courier delivered 0.1 tUSD8 to the marked wallet in this simulation. No real tokens were sent." },
];
const markerPosition = (x, y) => ({ "--house-x": `${x / 976 * 100}%`, "--house-y": `${y / 560 * 100}%` });
const hhmm = (t) => (t ? new Date(t * 1000).toLocaleTimeString("en-GB", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" }) : null);

function Stat({ label, value, detail, tone }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value" data-tone={tone}>{value}</span>
      <span className="stat-detail">{detail}</span>
    </div>
  );
}

function Tag({ tone = "neutral", children, testid }) {
  return <span className="ctag" data-tone={tone} data-testid={testid}>{children}</span>;
}

function WalletLine({ w, sample, example }) {
  const s = statusOf(w.status);
  return (
    <li className="wline" data-status={w.status} data-example={example || undefined}>
      <div className="wline-head">
        {sample ? <span className="mono">{example ? "Example claimer" : short(w.address)}</span> : <a href={addressUrl(w.address)} target="_blank" rel="noreferrer" className="mono">{short(w.address)}</a>}
        <Tag tone={s.tone}>{s.glyph} {s.label}</Tag>
        {w.citizen && <Tag tone="citizen">★ Citizen</Tag>}
      </div>
      {w.claimTx && (sample ? <span className="wline-tx">tx {short(w.claimTx)} (sample)</span> : <a className="wline-tx" href={txUrl(w.claimTx)} target="_blank" rel="noreferrer">tx {short(w.claimTx)} ↗</a>)}
    </li>
  );
}

function CityScreen({ sample, onClaim, refreshToken, onRefresh, expectedVault }) {
  const [city, setCity] = useState(sample ? sampleCity() : null);
  const [err, setErr] = useState("");
  const [noRound, setNoRound] = useState(false);
  const [scopeMismatch, setScopeMismatch] = useState(false);
  const [walletError, setWalletError] = useState("");
  const towerPanel = useRef(null);
  const mapPanel = useRef(null);
  const resultHeading = useRef(null);
  const focusTower = useRef(false);
  const towerTrigger = useRef(null);
  const [me, setMe] = useState(null);
  const [selected, setSelected] = useState(null);
  const [replay, setReplay] = useState(null);
  const [guide, setGuide] = useState(false);
  const [missionStep, setMissionStep] = useState(0);
  const [towers, setTowers] = useState({ byTower: new Map(), names: [] });

  // Poll the Courier's /city snapshot (HTTP only; Aevum has no WebSocket RPC).
  useEffect(() => {
    if (sample) return;
    let stop = false, timer;
    const tick = async () => {
      try {
        const c = await fetchCity();
        if (!stop) {
          if (expectedVault && c.vault?.toLowerCase() !== expectedVault.toLowerCase()) {
            setCity(null); setScopeMismatch(true); setNoRound(false); setErr("Requested campaign is not active.");
          } else {
            setCity(c); setErr(""); setNoRound(false); setScopeMismatch(false);
          }
        }
      } catch (e) {
        if (!stop) {
          const unpublished = e.code === "NO_PUBLISHED_ROUND";
          setErr(e.message);
          setNoRound(unpublished);
          setScopeMismatch(false);
          if (unpublished) setCity(null);
        }
      }
      if (!stop) timer = setTimeout(tick, POLL_MS);
    };
    tick();
    return () => { stop = true; clearTimeout(timer); };
  }, [sample, refreshToken, expectedVault]);

  const refresh = useCallback(async () => {
    if (sample || !hasWallet()) return;
    const [a] = await window.ethereum.request({ method: "eth_accounts" });
    setMe(a ?? null);
  }, [sample]);
  useEffect(() => { if (!sample) { refresh(); return onWalletChange(refresh); } }, [refresh, sample]);
  const onConnect = async () => {
    setWalletError("");
    if (!hasWallet()) return setWalletError("No wallet found. Open Drop City in an EVM wallet browser to connect.");
    try { setMe((await connect()).address); } catch (e) { setWalletError(e.shortMessage ?? e.message); }
  };

  const onSelect = useCallback((ti, trigger, moveFocus = true) => {
    setGuide(false);
    if (ti == null) { focusTower.current = false; return setSelected(null); }
    towerTrigger.current = trigger;
    if (moveFocus && towerPanel.current) towerPanel.current.focus();
    else focusTower.current = moveFocus;
    setSelected(ti);
  }, []);
  const onLayout = useCallback((byTower, names) => setTowers({ byTower, names }), []);
  const mine = useMemo(() => me && city?.wallets.find((w) => w.address === me.toLowerCase()), [me, city]);

  useEffect(() => {
    if (selected != null && focusTower.current) {
      towerPanel.current?.focus();
      focusTower.current = false;
    }
  }, [selected]);

  useEffect(() => {
    if (missionStep) resultHeading.current?.focus({ preventScroll: true });
  }, [missionStep]);

  if (!city) {
    return (
      <>
        <TopBar active="City" sample={sample} hideClaim walletControl={false} />
        <main className="body">
          {walletError && <p className="error" role="alert">{walletError}</p>}
          <section className="city-before-round" aria-label="City map and round status">
            <figure className="city-map-preview">
              <Image src="/city-art.svg" alt="Drop City skyline and towers, seen from above" width={976} height={560} unoptimized loading="eager" />
              <figcaption>City map</figcaption>
            </figure>
            <div className="card city-round-status">
              <h1 className="h1">Drop City</h1>
              <p role="status">{scopeMismatch ? "This campaign is not available on the current service." : noRound ? "No round has been published yet." : err ? "No live round details are available right now." : "Checking for a live round..."}</p>
              <p className="lede">{scopeMismatch ? "Return to verified districts to choose a published campaign. No claim will be submitted for a different vault." : err && !noRound ? "Live data is temporarily unavailable. No payment is shown as confirmed." : "When a round opens, the map shows deliveries as they reach recipients."}</p>
              <div className="btns">
                <a className="btn secondary" href="/organize">Set up a drop</a>
                {err && <button type="button" className="btn secondary" onClick={onRefresh}>Refresh live status</button>}
                <a className="nav" href="/districts">Explore districts</a>
              </div>
              {err && !LIVE_ONLY && <a className="nav" href={SAMPLE_CITY_PATH}>Open the sample town</a>}
            </div>
          </section>
        </main>
      </>
    );
  }

  const claimBlocked = !sample && (Boolean(err) || city.claimListCurrent === false);
  const rewardState = availability(city, mine, undefined, Boolean(err));
  const t = city.totals;
  const cap = BigInt(city.courier.cap || 0), spent = BigInt(city.courier.spent || 0);
  const pct = cap > 0n ? Number((spent * 1000n) / cap) / 10 : 0;
  // Funded = Funded events (EIP-3009 fund); a vault minted to directly (local chain) falls back to the live round's total.
  const funded = BigInt(t.refilled || 0) > 0n ? t.refilled : t.roundTotal ?? "0";
  const example = sample ? city.wallets.find((w) => w.status === "eligible") : null;
  const exampleTower = [...towers.byTower].find(([, wallets]) => wallets.some((w) => w.address === example?.address))?.[0];
  function advanceMission() {
    focusTower.current = false;
    setSelected(null);
    setGuide(missionStep < 3);
    setMissionStep((step) => (step + 1) % MISSION.length);
  }
  function locateExample() {
    focusTower.current = false;
    setSelected(null);
    setGuide(true);
    mapPanel.current?.focus();
  }
  function closeTower() {
    onSelect(null);
    towerTrigger.current?.focus();
  }
  const towerWallets = selected != null ? towers.byTower.get(selected) ?? [] : [];
  const selWallets = selected === exampleTower && example
    ? [example, ...towerWallets.filter((wallet) => wallet.address !== example.address)]
    : towerWallets;

  const activeStage = guide ? missionStep : 0;
  const mission = MISSION[missionStep];
  const mayorTower = towers.names.indexOf("Central Civic");
  const guided = activeStage === 3 && exampleTower != null;
  const mapSelection = guided ? exampleTower : activeStage === 2 && mayorTower >= 0 ? mayorTower : selected;

  return (
    <>
      <TopBar active="City" address={me} onConnect={onConnect} onClaim={onClaim} sample={sample} hideClaim={claimBlocked} walletControl={!claimBlocked} />
      {city.sample && (
        <div className="banner" role="note" data-testid="sample-banner">
          Sample data · Simulation only. No wallet or on-chain transactions.
        </div>
      )}
      {err && !city.sample && <div className="banner warn" role="alert">Courier is unavailable. Showing the last city snapshot.</div>}
      <main className="city-layout">
        <BottomSheet className="city-status" label="Your house">
          {walletError && <p className="error" role="alert">{walletError}</p>}
          {example && <section className="ccard example-claimer" aria-labelledby="example-status" data-testid="example-payout">
            <p className="text">Builder demo · Simulation</p>
            <h1 className={missionStep ? "h2 payout-result" : "h2"} id="example-status" ref={resultHeading} tabIndex={-1}>{mission.title}</h1>
            <p className="text">{mission.copy}</p>
            <ol className="mission-progress" aria-label="Demo milestones">
              {["Fund", "Approve", "Deliver"].map((label, index) => (
                <li key={label} data-done={index < missionStep} aria-current={index === missionStep ? "step" : undefined}>
                  <span aria-hidden="true">{index < missionStep ? "✓" : index + 1}</span> {label}
                </li>
              ))}
            </ol>
            <button className={`btn ${missionStep < 3 ? "primary" : "secondary"}`} onClick={advanceMission}>{mission.action ?? "Replay mission"}</button>
            {missionStep === 3 && exampleTower != null && (
              <button className="btn secondary" onClick={locateExample}>Find recipient on the map</button>
            )}
          </section>}
          {!sample && <section className="ccard" aria-label="Your house" data-testid="your-house">
            <h1 className="h2">{me ? `Your house · ${short(me)}` : "Your house"}</h1>
            {claimBlocked ? (
              <p className="text">{err ? "Live claims are temporarily unavailable. Refresh to check again." : "The recipient list is still being verified. Check back shortly."}</p>
            ) : !me ? (
              <>
                <p className="text">Connect a wallet to find your window in the city. Check eligibility for free, sign once if eligible, and watch the Courier deliver.</p>
                <button className="btn primary" onClick={onConnect}>Connect wallet</button>
              </>
            ) : !mine ? (
              <p className="text">This wallet is not in round {city.round}. <a href="/claim" onClick={onClaim}>Check eligibility</a></p>
            ) : (
              <>
                {mine.status === "eligible" && <p className="claim-amount">{fmt(mine.amount)} <span>tUSD8</span></p>}
                <p className="text">
                  {mine.status === "claimed" && `${fmt(mine.amount)} tUSD8 claimed this round. Your window is lit ▮.`}
                  {mine.status === "eligible" && (rewardState === "available" ? "Sign once; the Courier pays the gas." : rewardState === "closed" ? "This round has closed." : "Check delivery availability before signing.")}
                  {mine.status === "under review" && "Your wallet is being reviewed before the list is final."}
                  {mine.status === "not eligible this round" && (mine.citizen ? "Your home and past claims stay. This wallet is not on this round's list." : "This wallet is not on this round's list. Your home stays.")}
                </p>
                <div className="btns">
                  <Tag tone={statusOf(mine.status).tone}>{statusOf(mine.status).glyph} {statusOf(mine.status).label}</Tag>
                  {mine.citizen && <Tag tone="citizen">★ Citizen</Tag>}
                </div>
                {mine.status === "eligible" && rewardState === "available" && <a className="btn primary" href="/claim" onClick={onClaim}>Claim gasless</a>}
                {mine.status === "eligible" && rewardState !== "available" && rewardState !== "closed" && <a className="btn secondary" href="/claim" onClick={onClaim}>Check delivery status</a>}
                {mine.status === "not eligible this round" && <a className="btn secondary" href="/claim" onClick={onClaim}>See why or ask for a review</a>}
                {mine.claimTx && <a className="wline-tx" href={txUrl(mine.claimTx)} target="_blank" rel="noreferrer">tx {short(mine.claimTx)} ↗</a>}
              </>
            )}
            {me && <a className="btn secondary" href="#my-rewards">My rewards &amp; history</a>}
          </section>}
        </BottomSheet>
        <div className="city-main">
          {city.evolution && <CityProgress evolution={city.evolution} sample={sample} />}
          <div className="city" data-testid="city">
            <div className="city-map" ref={mapPanel} tabIndex={-1} role="region" aria-label="City map" data-guided={guided} data-stage={activeStage} data-city-stage={city.evolution?.stage ?? "settlement"} data-sample={sample}>
              <CityCanvas city={city} guided={guided} demoDelivery={guided} replay={replay} me={sample ? example?.address : me} selected={mapSelection} onSelect={onSelect} onLayout={onLayout} />
              {activeStage === 1 && <span className="house-marker" style={markerPosition(150, 256)} data-testid="mission-map-marker">Factory · Funded</span>}
              {activeStage === 2 && <span className="house-marker" style={markerPosition(483, 109)} data-testid="mission-map-marker">Mayor Hall · Approved</span>}
              <span className="city-round ctag" data-testid="round-tag">Round {city.round} · {sample ? "Sample" : city.paused ? "Paused" : "Live"}</span>
            </div>
            <ul className="legend" aria-label="Map legend">
              <li><span className="legend-house" aria-hidden="true">⌂</span> House = wallet</li>
              <li><span className="legend-lit" aria-hidden="true">▮</span> Lit window = claimed</li>
              <li><span className="legend-ground" aria-hidden="true">━</span> Ground roads · city infrastructure</li>
              <li><span className="legend-route" aria-hidden="true">⌒</span> Air route · gasless Courier payout</li>
              <li><span className="legend-citizen" aria-hidden="true">★</span> Citizen (next round)</li>
              <li><span className="legend-review" aria-hidden="true">┄</span> Under review</li>
            </ul>
          </div>
          {!sample && <div className="district-switch"><span>Campaign district · {short(city.vault)}</span><a href="/districts" className="nav">Explore districts</a></div>}
          <p className="text city-map-hint">Factory / vault, Mayor Hall (Central Civic), and Scout HQ (East Observatory) are connected by ground streets. Courier flights go directly to recipient windows. Select a tower to see its wallets and their statuses. {!sample && <>Updates every {POLL_MS / 1000} s.</>}</p>
          <label className="city-picker">
            <span>Browse towers</span>
            <select
              value={mapSelection ?? ""}
              disabled={!towers.names.length}
              onChange={(event) => {
                const { value } = event.currentTarget;
                onSelect(value === "" ? null : Number(value), event.currentTarget, false);
              }}
            >
              <option value="">{towers.names.length ? "Choose a tower" : "Loading towers…"}</option>
              {towers.names.map((name, index) => <option key={name} value={index}>{name}</option>)}
            </select>
          </label>
        </div>
        {selected != null && (
          <section className="ccard city-tower sheet-panel" aria-labelledby="tower-title" data-testid="tower-panel" ref={towerPanel} tabIndex={-1} onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                closeTower();
              }
            }}>
            <h2 className="h2 row">
              <span id="tower-title">{towers.names[selected]} tower</span>
              <button className="x" onClick={closeTower} aria-label="Close tower details">
                <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="m6 6 8 8m0-8-8 8" />
                </svg>
              </button>
            </h2>
            {selWallets.length === 0 ? (
              <p className="text">No wallets live here this round.</p>
            ) : (
              <ul className="wlist">{selWallets.map((w) => <WalletLine key={w.address} w={w} sample={sample} example={w.address === example?.address} />)}</ul>
            )}
          </section>
        )}

        <section className="city-extra" aria-label="Round details">
          {!sample && <RewardInbox city={city} me={me} mine={mine} stale={Boolean(err)} onClaim={onClaim} claimBlocked={claimBlocked} />}
          {sample && <h2 className="h2 round-details-title">Sample round totals</h2>}
          <div className="stats">
            <Stat label={`WALLETS IN ROUND ${city.round}`} value={t.wallets} detail={`${t.citizens} are citizens ★`} />
            <Stat label="UNDER REVIEW" value={t.underReview ?? 0} detail="private case review" />
            <Stat label="CLAIMED" value={`${t.claimed} / ${t.eligible}`} detail="lit windows ▮" tone="lit" />
            <Stat label="DELIVERED" value={`${fmt(t.delivered)} tUSD8`} detail="by Courier →" tone="route" />
            <Stat label="FACTORY FUNDED" value={`${fmt(funded)} tUSD8`} detail={city.round > 0 ? "Mayor gate opened (2 of 3)" : "Waiting for Mayor approval"} tone="route" />
          </div>

          <section className="ccard" aria-label="Courier role" data-testid="courier-role">
            <h2 className="h2 row">Courier role {city.courier.revoked && <Tag tone="sybil">✕ Revoked</Tag>}</h2>
            <div className="meter-head"><span>Spend cap used</span><b>{fmt(spent)} / {fmt(cap)} tUSD8</b></div>
            <div className="meter" role="meter" aria-label="Courier spend cap used" aria-valuenow={Math.min(100, pct)} aria-valuemin={0} aria-valuemax={100}><b style={{ width: `${Math.min(100, pct)}%` }} /></div>
            <p className="hint">
              Max {fmt(city.courier.perClaimCap)} per claim{city.courier.expiry ? ` · expires ${wib(city.courier.expiry)}` : ""} · any Mayor can revoke
            </p>
          </section>

          <Deliveries deliveries={city.evolution?.deliveries ?? []} sample={sample}
            canReplay={d => city.wallets.some(w => w.address.toLowerCase() === d.wallet?.toLowerCase())}
            onReplay={sample ? undefined : d => {
              setReplay({ tx: d.tx, wallet: d.wallet });
              mapPanel.current?.scrollIntoView({ block: "center", behavior: "instant" });
              mapPanel.current?.focus({ preventScroll: true });
            }} />

          <section className="ccard" aria-label="Agent activity" data-testid="feed">
            <h2 className="h2">Agent activity</h2>
            <ul className="feed">
              {city.feed.slice(0, 8).map((e) => {
                const d = describe(e, city.courier.address);
                return (
                  <li key={`${e.tx}-${e.kind}-${e.block}`}>
                    <span className="av" style={{ "--c": AGENT_COLOR[d.agent] }}>{d.agent[0]}</span>
                    <div>
                      <p className="msg">{sample ? d.text.replace("list is live", "opened in this simulation") : d.text}</p>
                      <p className="meta">
                        {d.agent}{hhmm(e.time) ? ` · ${hhmm(e.time)}` : ""} ·{" "}
                        {city.sample ? <span>tx {short(e.tx)} (sample)</span> : <a href={txUrl(e.tx)} target="_blank" rel="noreferrer">tx {short(e.tx)} ↗</a>}
                      </p>
                    </div>
                  </li>
                );
              })}
              {city.feed.length === 0 && <li className="text">No vault events yet.</li>}
            </ul>
          </section>
        </section>
      </main>
      {!sample && <EligibilityBar me={me} mine={mine} round={city.round} onConnect={onConnect} onClaim={onClaim} claimListCurrent={!claimBlocked} onRefresh={onRefresh} stale={Boolean(err)} availability={rewardState} />}
      <footer className="foot">
        Only tUSD8 on QDay Aevum testnet (chain 44005). Citizen ★ is list status for the next round, not a token.
        {city.vault && !city.sample && <> Vault <a href={addressUrl(city.vault)} target="_blank" rel="noreferrer">{short(city.vault)} ↗</a></>}
      </footer>
    </>
  );
}

function CityRoute() {
  const params = useSearchParams();
  const sample = !LIVE_ONLY && params.get("sample") === "1";
  const requested = params.get("vault");
  const expectedVault = requested && /^0x[0-9a-f]{40}$/i.test(requested) ? requested : requested ? "invalid" : null;
  return <CityExperience key={sample ? "sample" : expectedVault ?? "live"} sample={sample} expectedVault={sample ? null : expectedVault} />;
}

function CityExperience({ sample, expectedVault }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);
  const trigger = useRef(null);
  const onClaim = useCallback(event => {
    if (sample || event?.metaKey || event?.ctrlKey || event?.shiftKey || event?.altKey || (event?.button != null && event.button !== 0)) return;
    event?.preventDefault();
    trigger.current = event?.currentTarget ?? document.activeElement;
    setMounted(true);
    setOpen(true);
  }, [sample]);
  const onClose = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => {
      if (trigger.current?.isConnected) trigger.current.focus();
      else document.querySelector('[aria-label="City map"]')?.focus();
    });
  }, []);
  const onConfirmed = useCallback(() => setRefreshToken(n => n + 1), []);
  return (
    <>
      <CityScreen sample={sample} expectedVault={expectedVault} onClaim={sample ? undefined : onClaim} refreshToken={refreshToken} onRefresh={onConfirmed} />
      {!sample && mounted && <ClaimDrawer open={open} onClose={onClose} onConfirmed={onConfirmed} />}
    </>
  );
}

export default function CityPage() {
  return (
    <Suspense fallback={null}>
      <CityRoute />
    </Suspense>
  );
}
