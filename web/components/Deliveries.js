"use client";
// Confirmed Courier deliveries this round (decision O2). A list, not a pop-up: it never covers the
// map or the claim button, stays after the animation ends, and works with reduced motion.
// Only chain events with a tx hash reach this list (agents/src/evolution.js `deliveries`).
import { useEffect, useRef, useState } from "react";
import { short, txUrl } from "../lib/aevum";

export default function Deliveries({ deliveries, sample, limit = 6, onReplay, canReplay }) {
  const seen = useRef(null);
  const [fresh, setFresh] = useState(new Set());
  useEffect(() => {
    const ids = deliveries.map((d) => d.eventId);
    if (seen.current) {
      const added = ids.filter((id) => !seen.current.has(id));
      if (added.length) {
        setFresh(new Set(added));
        const t = setTimeout(() => setFresh(new Set()), 4000);
        seen.current = new Set(ids);
        return () => clearTimeout(t);
      }
    }
    seen.current = new Set(ids);
  }, [deliveries]);
  const list = [...deliveries].reverse().slice(0, limit);
  return (
    <section className="ccard deliveries" aria-label="Confirmed deliveries" data-testid="deliveries">
      <h2 className="h2">Confirmed deliveries</h2>
      <ul aria-live="polite" className="feed">
        {list.map((d) => (
          <li key={d.eventId} data-new={fresh.has(d.eventId) || undefined} data-testid="delivery">
            <span className="av" style={{ "--c": "var(--route)" }}>C</span>
            <div>
              <p className="msg">Delivered to {short(d.wallet)}{d.gasless ? " · gas paid by Courier" : ""}</p>
              <p className="meta">
                {sample ? <span>tx {short(d.tx)} (sample, not real)</span> : <a href={txUrl(d.tx)} target="_blank" rel="noopener noreferrer">confirmed · tx {short(d.tx)}</a>}
              </p>
              {!sample && d.gasless && onReplay && canReplay?.(d) && <button type="button" className="flight-replay" onClick={() => onReplay(d)}>Replay flight</button>}
            </div>
          </li>
        ))}
        {list.length === 0 && <li className="text">No confirmed deliveries this round yet.</li>}
      </ul>
    </section>
  );
}