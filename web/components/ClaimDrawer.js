"use client";
import { useEffect, useRef } from "react";
import ClaimFlow from "./ClaimFlow";

export default function ClaimDrawer({ open, onClose, onConfirmed }) {
  const heading = useRef(null);
  useEffect(() => {
    if (open) heading.current?.focus({ preventScroll: true });
  }, [open]);
  return (
    <aside className="claim-drawer" hidden={!open} role="dialog" aria-modal="false"
      aria-labelledby="claim-drawer-title" data-testid="claim-drawer"
      onKeyDown={event => { if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); onClose(); } }}>
      <header className="claim-drawer-header">
        <h2 id="claim-drawer-title" ref={heading} tabIndex={-1}>Claim your tUSD8</h2>
        <button type="button" className="btn secondary" aria-label="Close claim panel" onClick={onClose}>Close</button>
      </header>
      <div className="claim-drawer-content">
        <ClaimFlow embedded onClose={onClose} onConfirmed={onConfirmed} />
      </div>
    </aside>
  );
}
