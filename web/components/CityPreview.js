"use client";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { loadCityArt, revealCity } from "../lib/city-intro";

export default function CityPreview({ introDone, onIntroReady }) {
  const host = useRef(null);
  const [fallback, setFallback] = useState(false);
  useEffect(() => {
    const layer = host.current;
    let stopped = false;
    let cancel = () => {};
    loadCityArt().then((art) => {
      if (stopped) return;
      layer.innerHTML = art;
      const svg = layer.querySelector("svg");
      if (!svg) { setFallback(true); return; }
      cancel = revealCity(svg, introDone.current, onIntroReady);
    }).catch(() => { if (!stopped) setFallback(true); });
    return () => { stopped = true; cancel(); };
  }, [introDone, onIntroReady]);
  return <figure className="city-map-preview" data-fallback={fallback}>
    <Image src="/city-art.svg" alt="Drop City skyline and towers, seen from above" width={976} height={560} unoptimized loading="eager" />
    <div className="city-art" ref={host} aria-hidden="true" />
    <figcaption>City map</figcaption>
  </figure>;
}
