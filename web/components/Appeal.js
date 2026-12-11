"use client";
import { playSuccess } from "../lib/city-sound";
// "Not eligible this round" card (Figma screen 02), formal review (decision V3).
// Public: a neutral status and whether this wallet can ask for a review.
// Private: Scout's finding is shown only to the wallet's owner, after a free CaseView signature.
// A won review applies from the next round; it never pays the round that was restricted.
import { useEffect, useState } from "react";
import { scoutInfo, sendAppeal, appealTypedData, caseView, caseViewTypedData, viewContext, newNonce } from "../lib/courier";
import { signClaim as signTyped } from "../lib/wallet";

const when = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : null);

export function appealOutcome(status, round) {
  if (status === "open") return "Review requested. A Mayor will decide before the next round.";
  if (status === "overturned") return `Reinstated from round ${Number(round) + 1}. Round ${round} is not paid retroactively.`;
  if (status === "upheld") return `A Mayor reviewed your request. The restriction stays for round ${round}.`;
  return null;
}

export default function Appeal({ address }) {
  const [info, setInfo] = useState(null);
  const [details, setDetails] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let cancelled = false;
    setInfo(null);
    setDetails(null);
    setLoadFailed(false);
    scoutInfo(address)
      .then((data) => { if (!cancelled) setInfo(data); })
      .catch(() => { if (!cancelled) setLoadFailed(true); });
    return () => { cancelled = true; };
  }, [address, attempt]);

  const sigError = (e) => (e.code === 4001 ? "You rejected the signature. Nothing was sent." : e.shortMessage ?? e.message);

  async function showDetails() {
    setErr("");
    setBusy(true);
    try {
      const deadline = Math.floor(Date.now() / 1000) + 300;
      const ctx = await viewContext();
      const nonce = newNonce();
      const signature = await signTyped(address, caseViewTypedData({ ctx, wallet: address, nonce, deadline }));
      setDetails(await caseView({ wallet: address, campaign: ctx.campaign, round: ctx.round, nonce, deadline, signature }));
    } catch (e) {
      setErr(sigError(e));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    setErr("");
    setBusy(true);
    try {
      const deadline = Math.floor(Date.now() / 1000) + 600;
      const td = appealTypedData({ wallet: address, round: info.round, reason, deadline });
      const signature = await signTyped(address, td);
      const appeal = await sendAppeal({ wallet: address, round: info.round, reason, deadline, signature });
      setDetails({ ...details, appealStatus: appeal.status, canAppeal: false, appeal });
      playSuccess("step");
      setOpen(false);
    } catch (e) {
      setErr(sigError(e));
    } finally {
      setBusy(false);
    }
  }

  const outcome = details?.appealStatus ? appealOutcome(details.appealStatus, details.round) : null;
  return (
    <section className="card state" data-testid="state-not-eligible">
      <h2 className="h2">Not eligible this round</h2>
      <p className="text">This wallet is not on round {info?.round ?? "…"}'s approved list. Past claims stay in your history.</p>
      {!info && !loadFailed && <p role="status">Checking whether you can ask for a review…</p>}
      {loadFailed && <>
        <p className="error" role="alert">Couldn’t check whether you can ask for a review.</p>
        <button className="btn secondary" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
      </>}
      {outcome && <p className="text" data-testid="appeal-status"><span className="tag light">{details.appealStatus}</span> {outcome}</p>}
      {details?.appealWindowClosesAt && !details.appealStatus && <p className="hint">You can ask for a review until {when(details.appealWindowClosesAt)}.</p>}
      {info && info.status === "not eligible this round" && !details && (
        <button className="btn secondary" style={{ alignSelf: "flex-start" }} onClick={showDetails} disabled={busy} data-testid="show-case">
          {busy ? "Check your wallet…" : "See my case (private, free signature)"}
        </button>
      )}
      {details && (
        <div className="request" data-testid="case-details">
          {details.reason ? <p className="text"><strong>Scout's finding (only you can see this):</strong> <span data-testid="scout-reason">{details.reason}</span></p> : <p className="text" data-testid="no-finding">{details.pending ?? "Scout has no finding for this wallet. It is simply not on this round's list."}</p>}
          <p className="hint">{details.note}</p>
        </div>
      )}
      {details?.canAppeal && !open && (
        <button className="btn secondary" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(true)}>Ask for a review →</button>
      )}
      {open && (
        <div className="request">
          <label className="title" htmlFor="appeal-reason">Why should this wallet be reconsidered? A Mayor will read your explanation.</label>
          <textarea id="appeal-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} style={{ font: "inherit", fontSize: 13, padding: 8, borderRadius: 8, border: "1px solid var(--line)" }} />
          <p className="hint">Signing is free and proves you own this wallet. 10 to 500 characters. Your text is private to you and the Mayors.</p>
          <div className="btns">
            <button className="btn secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
            <button className="btn primary" onClick={submit} disabled={busy || reason.trim().length < 10}>{busy ? "Check your wallet…" : "Sign review request (free)"}</button>
          </div>
        </div>
      )}
      {err && <p className="error" role="alert">{err}</p>}
    </section>
  );
}