"use client";
// Public accountability line: how often Scout was wrong this round.
import { useEffect, useState } from "react";
import { scoutStats } from "../lib/courier";

export default function ScoutCounter() {
  const [s, setS] = useState(null);
  useEffect(() => {
    scoutStats().then(setS).catch(() => {});
  }, []);
  if (!s) return null;
  const pct = (s.falsePositiveRate * 100).toFixed(1);
  return (
    <p className="hint" data-testid="scout-counter">
      Scout this round: {s.flagged} flagged · {s.appealed} appealed · {s.overturned} overturned by Mayors ({pct}% of flags overturned) · {s.open} open
    </p>
  );
}
