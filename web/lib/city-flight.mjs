// Shared 976 x 560 map-space geometry for live and simulated flights.
// Factory rooftop launch pad, not its street entrance.
export const FACTORY_LAUNCH = Object.freeze([190, 284]);

export function windowCenter(path) {
  const n = path.match(/-?[\d.]+/g).map(Number);
  return [(n[0] + n[2]) / 2, (n[1] + n[3]) / 2];
}

export function flightPath([x, y]) {
  const [sx, sy] = FACTORY_LAUNCH;
  // A single raised cubic from the vault to the recipient. No street
  // intersections or Mayor Hall waypoints; clamp the apex inside the map.
  const lift = Math.min(110, Math.max(38, Math.hypot(x - sx, y - sy) * .23));
  const apex = Math.max(12, Math.min(sy, y) - lift);
  const c1 = sx + (x - sx) * .28;
  const c2 = sx + (x - sx) * .72;
  return `M${sx} ${sy} C${c1.toFixed(2)} ${apex.toFixed(2)} ${c2.toFixed(2)} ${apex.toFixed(2)} ${x} ${y}`;
}
