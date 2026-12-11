"use client";
// Persistent eligibility action (decisions V2, O1): always on screen, never a forced tutorial.
// Disconnected: "Check my eligibility". Connected: the one next step for this wallet.
import { useEffect, useRef } from "react";
import { short } from "../lib/aevum";

export default function EligibilityBar({ me, mine, round, onConnect, onClaim, claimListCurrent = true, onRefresh, stale = false, availability }) {
  const bar = useRef(null);
  useEffect(() => {
    const h = bar.current?.offsetHeight ?? 0;
    document.documentElement.style.setProperty("--cta-h", `${h}px`);
    return () => document.documentElement.style.removeProperty("--cta-h");
  }, [me, mine, claimListCurrent]);
  let text, action;
  if (!claimListCurrent) {
    text = stale ? "Live claims are temporarily unavailable." : "This round’s recipient list is still being verified.";
    action = <button className="btn secondary" onClick={onRefresh}>Refresh live status</button>;
  } else if (!me) {
    text = "See if a wallet can claim this round. No gas needed.";
    action = <button className="btn primary" onClick={onClaim ?? onConnect}>Check my eligibility</button>;
  } else if (!mine || mine.status === "not eligible this round") {
    text = `${short(me)} is not on round ${round}'s list.`;
    action = <a className="btn secondary" href="/claim" onClick={onClaim}>See why or ask for a review</a>;
  } else if (mine.status === "eligible" && availability === "closed") {
    text = "This round has closed. Watch your inbox for future rewards.";
    action = <a className="btn secondary" href="#my-rewards">My rewards</a>;
  } else if (mine.status === "eligible" && availability === "paused") {
    text = "Eligible, but Courier delivery is temporarily unavailable.";
    action = <a className="btn secondary" href="/claim" onClick={onClaim}>Check delivery status</a>;
  } else if (mine.status === "eligible") {
    text = `${short(me)} can claim in round ${round}.`;
    action = <a className="btn primary" href="/claim" onClick={onClaim}>Claim gasless</a>;
  } else if (mine.status === "claimed") {
    text = `${short(me)} claimed in round ${round}. Your home is lit.`;
    action = <a className="btn secondary" href="#my-rewards">My rewards</a>;
  } else {
    text = `${short(me)} is under review for round ${round}.`;
    action = <a className="btn secondary" href="/claim" onClick={onClaim}>Check status</a>;
  }
  return (
    <aside className="cta-bar" ref={bar} aria-label="Eligibility" data-testid="eligibility-bar">
      <p className="text" role="status">{text}</p>
      {action}
    </aside>
  );
}
