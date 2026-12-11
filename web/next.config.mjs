// Practice still accepts its existing NEXT_PUBLIC_COURIER_URL. Live browsers
// never receive the Courier hostname; they call the fixed same-origin routes.
const routes = [
  "organizer/config", "organizer/prepare", "organizer/publish", "campaigns", "health", "view-context", "quote/:address", "relay", "scout/stats",
  "scout/:address", "appeals", "case", "city", "city/evolution", "city/replay",
  "mayor/cases", "appeal", "appeal/ruling", "review", "review/decision",
];

export default function config() {
  if (process.env.NEXT_PUBLIC_LIVE_ONLY !== "1") return {};
  let courier;
  try { courier = new URL(process.env.COURIER_ORIGIN); } catch {}
  // The host is operator configuration, never derived from a request or URL parameter.
  if (!courier || courier.protocol !== "https:" || courier.pathname !== "/" ||
      courier.username || courier.password || courier.search || courier.hash ||
      !courier.hostname.endsWith(".vercel.app") || courier.port) {
    throw new Error("Live-only DropTown requires COURIER_ORIGIN to be the HTTPS production origin of the separate Vercel Courier project.");
  }
  return {
    env: { NEXT_PUBLIC_COURIER_URL: "/api/courier" },
    async rewrites() {
      return routes.map((route) => ({ source: "/api/courier/" + route, destination: courier.origin + "/" + route }));
    },
  };
}
