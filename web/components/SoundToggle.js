"use client";
import { useEffect, useState } from "react";
import { playSuccess, setSound, soundEnabled, unlockSound } from "../lib/city-sound";

export default function SoundToggle() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    setEnabled(soundEnabled());
    const unlock = () => { if (soundEnabled()) void unlockSound(); };
    window.addEventListener("click", unlock, true);
    return () => window.removeEventListener("click", unlock, true);
  }, []);
  async function toggle() {
    const next = !soundEnabled();
    setSound(next);
    setEnabled(next);
    if (next && await unlockSound() && !document.querySelector('[data-intro="playing"]')) {
      playSuccess(document.querySelector('[data-intro="ready"]') ? "city" : "step");
    }
  }
  return (
    <button type="button" className="city-sound-toggle" aria-label="Sound effects" aria-pressed={enabled} onClick={toggle}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 9h4l5-4v14l-5-4H4z" />
        {enabled ? <><path d="M16 9a4 4 0 0 1 0 6" /><path d="M19 6a8 8 0 0 1 0 12" /></> : <path d="m16 10 4 4m0-4-4 4" />}
      </svg>
    </button>
  );
}
