"use client";
// Screen 02 "Wallet claim (gasless)" from the Figma wireframe.
// Flow: connect -> check eligibility (Courier /quote) -> preview + sign EIP-712 Claim -> Courier relays -> confirmed.
import { useCallback, useEffect, useState } from "react";
import TopBar from "./TopBar";
import MiniHouse from "./MiniHouse";
import Appeal from "./Appeal";
import ScoutCounter from "./ScoutCounter";
import { CITY_HOME, short, tusd8, txUrl, wib, clock } from "../lib/aevum";
import { hasWallet, connect, switchToAevum, signClaim, onWalletChange } from "../lib/wallet";
import { playSuccess } from "../lib/city-sound";
import { quote as getQuote, relay, reviveTypedData, savePending, loadPending, clearPending } from "../lib/courier";

const AEVUM = 44005;

function KV({ k, v, testid }) {
  return (
    <div className="kv">
      <span className="k">{k}</span>
      <span className="v" data-testid={testid}>{v}</span>
    </div>
  );
}

function Step({ done, label, meta }) {
  return (
    <div className="step" data-done={String(!!done)}>
      <span className="dot" data-done={String(!!done)} />
      <span className="label">{label}</span>
      <span className="meta">{meta}</span>
    </div>
  );
}

export default function ClaimFlow({ embedded = false, onClose, onConfirmed }) {
  const [wallet, setWallet] = useState(null); // { address, chainId }
  const [q, setQ] = useState(null); // Courier quote
  const [phase, setPhase] = useState("idle"); // idle | ready | review | signing | relaying | done | not-eligible | claimed | paused | expired | error
  const [err, setErr] = useState("");
  const [retryQuote, setRetryQuote] = useState(0);
  const [t, setT] = useState({}); // timeline: signedAt, pickedAt, hash, block

  const refresh = useCallback(async () => {
    if (!hasWallet()) return;
    const accounts = await window.ethereum.request({ method: "eth_accounts" });
    if (!accounts.length) return setWallet(null);
    const chainId = Number(await window.ethereum.request({ method: "eth_chainId" }));
    setWallet({ address: accounts[0], chainId });
  }, []);

  useEffect(() => {
    refresh();
    return onWalletChange(refresh);
  }, [refresh]);

  // Check eligibility whenever the wallet or network changes.
  useEffect(() => {
    if (!wallet || wallet.chainId !== AEVUM) return;
    setPhase("checking");
    setT({});
    setQ(null);
    let stop = false;
    (async () => {
      setErr("");
      try {
        const res = await getQuote(wallet.address);
        if (stop) return;
        setQ(res);
        if (!res.eligible) return setPhase("not-eligible");
        if (res.claimed) return setPhase("claimed");
        const pending = loadPending();
        if (pending?.account?.toLowerCase() === wallet.address.toLowerCase()) return setPhase("paused");
        setPhase("ready");
      } catch (e) {
        if (!stop) {
          setErr(`Can't reach the Courier: ${e.message}`);
          setPhase("error");
        }
      }
    })();
    return () => {
      stop = true;
    };
  }, [wallet, retryQuote]);

  async function onConnect() {
    if (!hasWallet()) return setErr("No wallet found. Install MetaMask or another EVM wallet.");
    try {
      const next = await connect();
      if (!next.address) return setErr("No wallet connected.");
      setWallet(next);
      if (next.chainId !== AEVUM) {
        await switchToAevum();
        await refresh();
      }
      playSuccess("wallet");
    } catch (e) {
      setErr(e.shortMessage ?? e.message);
    }
  }

  async function deliver(payload) {
    setErr("");
    setPhase("relaying");
    try {
      const res = await relay(payload);
      clearPending();
      setT((x) => ({ ...x, pickedAt: clock(), hash: res.hash, block: res.blockNumber }));
      setPhase("done");
      if (/^0x[0-9a-f]{64}$/i.test(res.hash ?? "") && res.blockNumber != null) playSuccess("claim");
      onConfirmed?.();
    } catch (e) {
      if (e.status === 503 || e.status === 429) {
        savePending(payload);
        setErr(e.status === 429 ? "Courier is busy. Retry delivery shortly; no new signature is needed." : "");
        return setPhase("paused");
      }
      if (/expired/i.test(e.message)) { clearPending(); return setPhase("expired"); }
      // An "already in progress" response is not a confirmed payout. Re-read
      // the authoritative claim state before ever showing Already claimed.
      if (/already|claimed/i.test(e.message)) {
        const latest = await getQuote(payload.account).catch(() => null);
        if (latest?.claimed) {
          clearPending();
          onConfirmed?.();
          return setPhase("claimed");
        }
      }
      setErr(e.message);
      setPhase("error");
    }
  }

  async function onSign() {
    setErr("");
    setPhase("signing");
    try {
      // Fresh quote so the deadline is new (covers "Sign again" too).
      const fresh = await getQuote(wallet.address);
      const quoteKeys = x => [x?.amount ?? x?.typedData?.message?.amount, x?.typedData?.message?.round, x?.typedData?.domain?.verifyingContract, x?.typedData?.message?.courier].map(v=>String(v ?? "").toLowerCase()).join("|");
      setQ(fresh);
      if (!fresh.typedData || quoteKeys(q) !== quoteKeys(fresh)) {
        setPhase("ready");
        setErr("The claim details changed. Review the updated amount before signing.");
        return;
      }
      const signature = await signClaim(wallet.address, reviveTypedData(fresh.typedData));
      setT({ signedAt: clock() });
      await deliver({ account: wallet.address, deadline: fresh.deadline, signature });
    } catch (e) {
      if (e.code === 4001 || /reject|denied/i.test(e.message)) {
        setPhase("review");
        return setErr("You rejected the signature. Nothing was sent.");
      }
      setErr(e.shortMessage ?? e.message);
      setPhase("review");
    }
  }

  async function onRetryPending() {
    const p = loadPending();
    if (!p || p.account?.toLowerCase() !== wallet?.address.toLowerCase()) return setRetryQuote((n) => n + 1);
    if (Number(p.deadline) < Date.now() / 1000) {
      clearPending();
      return setPhase("expired");
    }
    await deliver(p);
  }

  const wrongNetwork = wallet && wallet.chainId !== AEVUM;
  const msg = q?.typedData?.message;
  const amount = q?.amount ?? msg?.amount;
  const visiblePhase = !wallet ? "idle" : wrongNetwork ? "wrong-network" : phase;
  const review = ["review", "signing"].includes(visiblePhase);
  const delivery = ["relaying", "done"].includes(visiblePhase);
  const step = delivery ? 3 : review ? 2 : 1;
  const txHash = typeof t.hash === "string" && /^0x[0-9a-f]{64}$/i.test(t.hash) ? t.hash : null;

  const Container = embedded ? "div" : "main";
  return (
    <>
      {!embedded && <TopBar active="Claim" walletControl={false} />}
      <Container className={`body claim-flow${embedded ? " claim-flow-embedded" : ""}`}>
        <div>
          {!embedded && <h1 className="h1">Claim your tUSD8</h1>}
          <p className="lede">You sign a message. The Courier sends the transaction and pays the gas. You need 0 tQDAY.</p>
        </div>

        {["idle", "wrong-network", "checking", "ready"].includes(visiblePhase) && (
          <section className="card" aria-label="Step 1: Check eligibility">
            <span className="tag">Step 1 of 3</span>
            <h2 className="h2">Check eligibility</h2>
            {visiblePhase === "idle" && <>
              <p className="text">Connect the wallet registered for this drop. DropTown looks up your amount automatically.</p>
              <button className="btn primary" onClick={onConnect}>Connect wallet</button>
            </>}
            {visiblePhase === "wrong-network" && <>
              <p className="text">Your wallet is on another network. Switch to QDay Aevum to continue.</p>
              <button className="btn primary" onClick={() => switchToAevum().then(refresh).then(() => playSuccess("step")).catch((e) => setErr(e.message))}>Switch to Aevum testnet</button>
            </>}
            {visiblePhase === "checking" && <p role="status">Checking eligibility…</p>}
            {visiblePhase === "ready" && <>
              <KV k="Your wallet" v={short(wallet.address)} testid="wallet" />
              <KV k="Eligibility" v="✓ Eligible" testid="eligibility" />
              <KV k="You receive" v={`${tusd8(amount)} tUSD8`} testid="amount" />
              <button className="btn primary" onClick={onSign}>Claim with MetaMask</button>
              <button className="btn secondary" onClick={() => setPhase("review")}>View signature details</button>
            </>}
            {err && <p className="error" role="alert">{err}</p>}
          </section>
        )}

        {review && <section className="card" aria-label="Step 2: Review and sign">
          <span className="tag">Step {step} of 3</span>
          <h2 className="h2">Review and sign</h2>
          {amount && <p className="plain" data-testid="plain-line">
            This lets the Courier deliver {Number(tusd8(amount))} tUSD8 to you. You pay no gas.
          </p>}
          <details className="request">
            <summary>Signature details</summary>
            <KV k="Type" v="Claim (EIP-712 typed data)" />
            <KV k="Contract" v={q?.typedData ? `AirdropVault ${short(q.typedData.domain.verifyingContract)}` : "AirdropVault"} />
            {msg && <>
              <KV k="Wallet" v={`${short(msg.account)} (you)`} />
              <KV k="Amount" v={`${tusd8(msg.amount)} tUSD8`} />
              <KV k="Courier" v={short(msg.courier)} />
              <KV k="Deadline" v={wib(msg.deadline)} />
              <KV k="Round" v={String(msg.round)} />
            </>}
          </details>
          <p className="hint">Signing is free and doesn't send a transaction from your wallet.</p>
          {err && <p className="error" role="alert">{err}</p>}
          <div className="btns">
            <button className="btn primary" onClick={onSign} disabled={visiblePhase === "signing"}>
              {visiblePhase === "signing" ? "Check your wallet…" : "Sign in wallet"}
            </button>
            <button className="btn secondary" onClick={() => { setErr(""); setPhase("ready"); }} disabled={visiblePhase === "signing"}>Back to eligibility</button>
          </div>
        </section>}

        {delivery && <section className="card" aria-label="Step 3: Courier delivers">
          <span className="tag">Step 3 of 3</span>
          <h2 className="h2">{visiblePhase === "done" ? "Claim confirmed" : "Courier is sending your claim"}</h2>
          {visiblePhase === "done" && amount != null && (
            <p className="claim-amount" data-testid="claim-receipt-amount">{tusd8(amount)} <span>tUSD8 claimed</span></p>
          )}
          <Step done={t.signedAt} label="Signed" meta={t.signedAt} />
          <Step done={t.block} label="Confirmed" meta={t.block && `block ${Number(t.block).toLocaleString("en-US")}`} />
          <div className="mini-city">
            <span className="caption">Your house in the city</span>
            <MiniHouse lit={visiblePhase === "done"} />
          </div>
          {visiblePhase === "done" && (embedded ? <button className="btn secondary" onClick={onClose}>See your home in the city</button> : <a className="btn secondary" href="/city">See your home in the city</a>)}
          {txHash && <a className="btn secondary" href={txUrl(txHash)} target="_blank" rel="noreferrer">View transaction in explorer ↗</a>}
        </section>}

        {visiblePhase === "not-eligible" && <Appeal key={wallet.address} address={wallet.address} />}
        {visiblePhase === "claimed" && <section className="card state" data-testid="state-claimed">
          <h2 className="h2">Already claimed</h2>
          <p className="text">This wallet has already received its tokens for this round.</p>
          <MiniHouse lit />
        </section>}
        {visiblePhase === "paused" && <section className="card state" data-testid="state-paused">
          <h2 className="h2">Courier unavailable</h2>
          <p className="text" role="status">{err || "Your signature is saved. Retry when Courier is available."}</p>
          <button className="btn primary" onClick={onRetryPending}>Retry delivery</button>
        </section>}
        {visiblePhase === "expired" && <section className="card state" data-testid="state-expired">
          <h2 className="h2">Signature expired</h2>
          <p className="text">The deadline passed. Check eligibility again to get a fresh claim.</p>
          <button className="btn primary" onClick={() => setRetryQuote((n) => n + 1)}>Check eligibility again</button>
        </section>}
        {visiblePhase === "error" && <section className="card state" data-testid="state-error">
          <h2 className="h2">Couldn’t check your claim</h2>
          <p className="error" role="alert">{err}</p>
          <button className="btn primary" onClick={() => setRetryQuote((n) => n + 1)}>Check eligibility again</button>
        </section>}

        {!embedded && <a className="btn secondary" href={CITY_HOME}>Back to city</a>}
        <ScoutCounter />
      </Container>
    </>
  );
}
