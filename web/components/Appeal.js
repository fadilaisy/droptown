"use client";
// "Not eligible" card with Scout's reason and a free, signed appeal (Figma screen 02 "Not eligible").
import { useEffect, useState } from "react";
import { scoutInfo, sendAppeal, appealTypedData } from "../lib/courier";
import { signClaim as signTyped } from "../lib/wallet";

const STATUS = {
  open: "Appeal sent. A Mayor will review it before the next round.",
  overturned: "A Mayor overturned Scout's flag. You'll be on the next round's list.",
  upheld: "A Mayor reviewed your appeal and kept the flag.",
};

export default function Appeal({ address }) {
  const [info, setInfo] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let cancelled = false;
    setInfo(null);
    setLoadFailed(false);
    scoutInfo(address)
      .then((data) => { if (!cancelled) setInfo(data); })
      .catch(() => { if (!cancelled) setLoadFailed(true); });
    return () => { cancelled = true; };
  }, [address, attempt]);

  async function submit() {
    setErr("");
    setBusy(true);
    try {
      const deadline = Math.floor(Date.now() / 1000) + 600;
      const td = appealTypedData({ wallet: address, round: info.round, reason, deadline });
      const signature = await signTyped(address, td);
      const appeal = await sendAppeal({ wallet: address, round: info.round, reason, deadline, signature });
      setInfo({ ...info, appeal });
      setOpen(false);
    } catch (e) {
      setErr(e.code === 4001 ? "You rejected the signature. Nothing was sent." : e.shortMessage ?? e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card state" data-testid="state-not-eligible">
      <h2 className="h2">Not eligible</h2>
      <p className="text">This wallet is not in the approved list.</p>
      {!info && !loadFailed && <p role="status">Checking whether Scout flagged this wallet…</p>}
      {loadFailed && <>
        <p className="error" role="alert">Couldn’t load Scout’s reason or check whether you can appeal.</p>
        <button className="btn secondary" onClick={() => setAttempt((n) => n + 1)}>Retry Scout details</button>
      </>}
      {info?.flagged && (
        <p className="text" data-testid="scout-reason"><strong>Scout's reason:</strong> {info.reason}</p>
      )}
      {info?.appeal ? (
        <p className="text" data-testid="appeal-status"><span className="tag light">{info.appeal.status}</span> {STATUS[info.appeal.status]}</p>
      ) : info?.flagged && !open ? (
        <button className="btn secondary" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(true)}>Appeal this flag →</button>
      ) : null}
      {open && (
        <div className="request">
          <label className="title" htmlFor="appeal-reason">Why should this wallet be reconsidered? A Mayor will read your explanation.</label>
          <textarea id="appeal-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} style={{ font: "inherit", fontSize: 13, padding: 8, borderRadius: 8, border: "1px solid var(--line)" }} />
          <p className="hint">Signing is free and proves you own this wallet. 10 to 500 characters.</p>
          <div className="btns">
            <button className="btn secondary" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
            <button className="btn primary" onClick={submit} disabled={busy || reason.trim().length < 10}>{busy ? "Check your wallet…" : "Sign appeal (free)"}</button>
          </div>
        </div>
      )}
      {err && <p className="error" role="alert">{err}</p>}
    </section>
  );
}
