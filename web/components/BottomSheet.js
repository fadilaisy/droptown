"use client";
// Collapsible bottom sheet for phones (decision O8). On wide screens it is a plain column;
// under 720 px it docks to the bottom above the eligibility bar and can be folded to its handle,
// so the map stays visible and the claim action stays one tap away.
import { useState } from "react";

export default function BottomSheet({ label, className = "", children, defaultOpen = true }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`sheet ${className}`} data-open={open} data-testid="bottom-sheet">
      <button type="button" className="sheet-handle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="sheet-grip" aria-hidden="true" />
        {label}
        <span className="sr-only">{open ? " (tap to fold)" : " (tap to open)"}</span>
      </button>
      <div className="sheet-body">{children}</div>
    </div>
  );
}