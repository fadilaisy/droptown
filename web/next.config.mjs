// Next inlines NEXT_PUBLIC_* at build time. Fail early instead of publishing a practice build.
export default function config() {
  if (process.env.NEXT_PUBLIC_LIVE_ONLY !== "1") return {};

  let courier;
  try {
    courier = new URL(process.env.NEXT_PUBLIC_COURIER_URL);
  } catch {
    // Use the same actionable error for missing and malformed values.
  }
  if (!courier || courier.protocol !== "https:" ||
      courier.username || courier.password || courier.search || courier.hash ||
      ["localhost", "127.0.0.1", "[::1]"].includes(courier.hostname.toLowerCase())) {
    throw new Error("Live-only DropTown requires NEXT_PUBLIC_COURIER_URL to be the public HTTPS URL of the real Aevum Courier.");
  }
  return {};
}
