"use client";
// The city: the Neon Metropolis art from Figma (public/city-art.svg, node 29:72157), driven by real vault data.
// Each short window line on a tower is one wallet:
//   lit yellow = claimed this round · dashed = under review · shield = returning citizen · dim = eligible or resting.
// Ground streets are static infrastructure; confirmed Courier claims fly directly from the vault to a window.
import { useEffect, useRef, useState } from "react";

const NS = "http://www.w3.org/2000/svg";
const C = { route: "#71e0e8", window: "#f0e442", citizen: "#e69f00", sybil: "#d55e00", success: "#009e73", review: "#9db1c4" };
import { FACTORY_LAUNCH, flightPath, windowCenter } from "../lib/city-flight.mjs";

const el = (tag, attrs, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
};
const isPink = (hex) => {
  if (!hex?.startsWith("#") || hex.length < 7) return false;
  const n = parseInt(hex.slice(1, 7), 16);
  const r = n >> 16, g = (n >> 8) & 255;
  return r > 150 && r > g + 40;
};
/** Read the Figma art once: towers and their short window lines (one slot per wallet). */
function parseArt(svg) {
  const towers = [...svg.querySelectorAll('g[id^="tower-"]')].map((g, ti) => {
    const wins = [];
    g.querySelectorAll("path").forEach((p) => {
      const st = p.getAttribute("stroke"), d = p.getAttribute("d");
      if (p.getAttribute("fill") || !st || isPink(st)) return;
      const subs = d.match(/M[^M]+/g) || [], keep = [];
      subs.forEach((sp) => {
        const n = sp.match(/-?[\d.]+/g).map(Number);
        if (n.length === 4 && Math.hypot(n[2] - n[0], n[3] - n[1]) < 34) wins.push({ d: sp, stroke: st, w: p.getAttribute("stroke-width") || "1" });
        else keep.push(sp);
      });
      if (keep.length === subs.length) return;
      if (keep.length) p.setAttribute("d", keep.join("")); else p.remove();
    });
    wins.forEach((w) => { w.el = el("path", { d: w.d, stroke: w.stroke, "stroke-width": w.w, class: "win" }, g); w.t = ti; });
    g.dataset.tower = ti;
    g.setAttribute("tabindex", "0");
    g.setAttribute("role", "button");
    const name = g.id.replace(/^tower-\d+-/, "").replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    g.setAttribute("aria-label", `${name} tower`);
    const bb = g.getBBox();
    return { g, name, wins, top: [bb.x + bb.width / 2, bb.y], base: [bb.x + bb.width / 2, bb.y + bb.height] };
  });
  return { towers, slots: towers.flatMap((t) => t.wins) };
}

/**
 * Which tower each wallet lives in. Placement depends only on the property number, never on status.
 */
export function layoutWallets(wallets, slots) {
  // Each wallet keeps one window for good: `propertyIndex` comes from the Courier's durable city
  // store (agents/src/city-store.js). Status never moves a wallet, so a review, a flag or an appeal
  // does not shift anyone's home or group them into a visible block.
  // Wallets without a property yet (not on any round's list) go after the known ones, by address.
  const byTower = new Map();
  const slotOf = new Map();
  if (!slots.length) return { byTower, slotOf };
  const known = wallets.filter((w) => Number.isInteger(w.propertyIndex));
  const base = known.reduce((m, w) => Math.max(m, w.propertyIndex + 1), 0);
  const rest = wallets.filter((w) => !Number.isInteger(w.propertyIndex)).sort((a, b) => (a.address < b.address ? -1 : 1));
  const place = (w, i) => {
    const s = slots[i % slots.length];
    slotOf.set(w.address, s);
    if (!byTower.has(s.t)) byTower.set(s.t, []);
    byTower.get(s.t).push(w);
  };
  known.forEach((w) => place(w, w.propertyIndex));
  rest.forEach((w, n) => place(w, base + n));
  return { byTower, slotOf };
}

export default function CityCanvas({ city, me, selected, guided, demoDelivery, replay, onSelect, onLayout }) {
  const host = useRef(null);
  const model = useRef(null);
  const seen = useRef(null);
  const [ready, setReady] = useState(false);
  const [house, setHouse] = useState(null);

  // Load the art and set up animation once.
  useEffect(() => {
    let stop = false, raf = 0;
    (async () => {
      const text = await (await fetch("/city-art.svg")).text();
      if (stop || !host.current) return;
      host.current.innerHTML = text;
      const svg = host.current.querySelector("svg");
      svg.setAttribute("role", "group");
      svg.setAttribute("aria-label", "Drop City: one tower window per wallet");
      const { towers, slots } = parseArt(svg);
      const fx = el("g", { id: "fx" }, svg);
      const pins = el("g", { id: "pins" }, fx);
      const flights = el("g", { id: "air-routes", "aria-hidden": "true", "data-layer": "elevated-flight" }, fx);
      const m = { svg, towers, slots, pins, flights, slotOf: new Map(), couriers: [], motion: matchMedia("(prefers-reduced-motion: reduce)") };
      model.current = m;
      towers.forEach((t, ti) => {
        t.g.addEventListener("click", (e) => { e.stopPropagation(); onSelect?.(ti, t.g); });
        t.g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect?.(ti, t.g); } });
      });
      svg.addEventListener("click", () => onSelect?.(null));

      // Only a new Courier delivery starts motion.
      let prev = 0;
      const frame = (now) => {
        raf = 0;
        const dt = Math.min(0.1, (now - prev) / 1000);
        prev = now;
        if (m.motion.matches) {
          m.couriers.forEach(({ group }) => group.remove());
          m.couriers = [];
          return;
        }
        for (const c of m.couriers) {
          c.elapsed += dt;
          const t = Math.min(1, c.elapsed / c.duration);
          const distance = c.len * Math.min(1, t * 1.2);
          const p = c.path.getPointAtLength(distance);
          const ahead = c.path.getPointAtLength(Math.min(c.len, distance + 1));
          const angle = distance < c.len ? Math.atan2(ahead.y - p.y, ahead.x - p.x) * 180 / Math.PI : c.angle;
          c.angle = angle;
          c.pod.setAttribute("transform", `translate(${p.x.toFixed(1)},${p.y.toFixed(1)}) rotate(${angle.toFixed(1)})`);
          if (t >= 1) { c.group.remove(); c.done = true; }
        }
        m.couriers = m.couriers.filter((c) => !c.done);
        if (m.couriers.length) raf = requestAnimationFrame(frame);
      };
      m.startCourierMotion = () => {
        if (raf || !m.couriers.length) return;
        prev = performance.now();
        raf = requestAnimationFrame(frame);
      };
      m.fly = e => {
        const s = m.slotOf.get(String(e.account ?? "").toLowerCase());
        if (!s || m.motion.matches || m.couriers.some(c => c.group.dataset.flight === e.tx)) return;
        const end = windowCenter(s.d);
        const d = flightPath(end);
        const group = el("g", { "data-flight": e.tx }, m.flights);
        el("path", { d, class: "air-route-halo", fill: "none" }, group);
        const path = el("path", { d, class: "air-route-core", fill: "none", "data-flight-path": "" }, group);
        el("circle", { cx: end[0], cy: end[1], r: 5, class: "air-route-arrival", fill: "none" }, group);
        const pod = el("g", { "data-pod": e.tx, transform: `translate(${FACTORY_LAUNCH.join(",")})` }, group);
        el("ellipse", { cx: -3, cy: 5, rx: 8, ry: 2.5, fill: "#56b4e9", opacity: .35 }, pod);
        el("path", { d: "M-8 0L-2 -5L6 -4L10 0L6 4L-2 5Z", fill: "#83eaf0", stroke: "#10202e" }, pod);
        el("path", { d: "M-1 -3L5 -2L7 0L-1 1Z", fill: "#25465c" }, pod);
        const len = path.getTotalLength();
        m.couriers.push({ group, pod, path, len, elapsed: 0, duration: Math.max(1.4, Math.min(3.2, len / 190)), angle: 0 });
        m.startCourierMotion();
      };
      setReady(true);
    })();
    return () => { stop = true; cancelAnimationFrame(raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Paint wallets onto windows whenever the snapshot changes.
  useEffect(() => {
    const m = model.current;
    if (!ready || !m || !city) return;
    const { byTower, slotOf } = layoutWallets(city.wallets, m.slots);
    m.slotOf = slotOf;
    onLayout?.(byTower, m.towers.map((t) => t.name));

    const bySlot = new Map();
    for (const w of city.wallets) {
      const s = slotOf.get(w.address);
      if (!bySlot.has(s)) bySlot.set(s, []);
      bySlot.get(s).push(w);
    }
    for (const s of m.slots) {
      const ws = bySlot.get(s) ?? [];
      let stroke = s.stroke, filter = null, dash = null, state = "empty";
      // Public statuses only (agents/src/privacy.js). A wallet that is not eligible this round is
      // drawn like any unlit window: no colour or pin marks it out in public.
      if (ws.some((w) => w.status === "claimed")) { stroke = C.window; filter = "url(#glow)"; state = "claimed"; }
      else if (ws.some((w) => w.status === "under review")) { stroke = C.review; dash = "2 2"; state = "review"; }
      else if (ws.some((w) => w.status === "eligible")) state = "waiting";
      else if (ws.length) state = "resting";
      s.el.setAttribute("stroke", stroke);
      s.el.dataset.state = state;
      filter ? s.el.setAttribute("filter", filter) : s.el.removeAttribute("filter");
      dash ? s.el.setAttribute("stroke-dasharray", dash) : s.el.removeAttribute("stroke-dasharray");
    }

    // Pins: ★ on towers with returning citizens, ⌂ on your own window. No public restriction pins.
    m.pins.innerHTML = "";
    m.towers.forEach((tw, ti) => {
      const ws = byTower.get(ti) ?? [];
      if (ws.some((w) => w.citizen)) {
        const [x, y] = tw.base, p = el("g", { transform: `translate(${x + 16},${y - 6})`, "data-pin": "citizen" }, m.pins);
        el("path", { d: "M-5 -10L0 -13L5 -10V-3L0 3L-5 -3Z", fill: "#E5BC77", stroke: "#F5D8A0", "stroke-linejoin": "round" }, p);
        el("path", { d: "M0 -10.4l1.1 2.3 2.4.3-1.8 1.6.5 2.4L0 -5l-2.2 1.2.5-2.4-1.8-1.6 2.4-.3z", fill: "#806748" }, p);
      }
    });
    const mine = me && slotOf.get(me.toLowerCase());
    if (mine) {
      const [x, y] = windowCenter(mine.d);
      const p = el("g", { transform: `translate(${x},${y})`, "data-pin": "you" }, m.pins);
      if (city.sample) {
        el("circle", { r: 11, class: "house-pulse", fill: "none", stroke: C.route, "stroke-width": 2, "vector-effect": "non-scaling-stroke" }, p);
      }
      el("circle", { r: 10, fill: "none", stroke: C.route, "stroke-width": 1.7, "vector-effect": "non-scaling-stroke" }, p);
      el("path", { d: mine.d, transform: `translate(${-x},${-y})`, fill: "none", stroke: C.route, "stroke-width": 2, "stroke-linecap": "round", "vector-effect": "non-scaling-stroke", class: "house-window-outline" }, p);
      setHouse((last) => last?.x === x && last?.y === y ? last : { x, y });
    } else {
      setHouse(null);
    }

    // Courier pods for deliveries we have not seen yet (none on first load).
    const txs = city.feed.filter((e) => e.kind === "courier-delivery").map((e) => e);
    if (seen.current && !city.sample && !m.motion.matches) {
      for (const e of txs) {
        if (seen.current.has(e.tx)) continue;
        m.fly(e);
      }
    }
    m.startCourierMotion();
    // Retain seen transaction IDs for this mount, even if an event falls out of the feed.
    if (!seen.current) seen.current = new Set();
    for (const e of txs) seen.current.add(e.tx);
  }, [city, ready, me, onLayout]);

  // Explicit replays are presentation-only and never submit a transaction.
  useEffect(() => {
    if (ready && replay && !city.sample) model.current?.fly({ tx: replay.tx, account: replay.wallet });
  }, [ready, replay]);

  // Selection is immediate and independent of repainting the wallet and Courier layers.
  useEffect(() => {
    if (!ready || !model.current) return;
    model.current.towers.forEach(({ g }, index) => {
      g.classList.toggle("sel", index === selected);
      g.setAttribute("aria-pressed", String(index === selected));
    });
  }, [ready, selected]);

  const demoPath = demoDelivery && house
    ? flightPath([house.x, house.y])
    : null;
  return <>
    <div className="city-art" ref={host} data-ready={ready} />
    {demoPath && <svg className="demo-delivery" viewBox="0 0 976 560" aria-hidden="true">
      <path className="air-route-halo" d={demoPath} fill="none" />
      <path className="air-route-core" data-demo-flight-path="" d={demoPath} fill="none" />
      <circle className="demo-delivery-runner" r="7">
        <animateMotion dur="1.8s" path={demoPath} fill="freeze" />
      </circle>
    </svg>}
    {guided && house && <span className="house-marker" data-testid="house-marker" style={{ "--house-x": `${house.x / 976 * 100}%`, "--house-y": `${house.y / 560 * 100}%` }}>Demo payout · Recipient</span>}
  </>;
}
