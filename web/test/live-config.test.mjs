import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

function readConfig(flag, courier) {
  const env = { ...process.env };
  delete env.COURIER_ORIGIN;
  delete env.NEXT_PUBLIC_LIVE_ONLY;
  if (flag !== undefined) env.NEXT_PUBLIC_LIVE_ONLY = flag;
  if (courier !== undefined) env.COURIER_ORIGIN = courier;
  const config = new URL("../next.config.mjs", import.meta.url);
  return spawnSync(process.execPath, ["--input-type=module", "-e", `import config from ${JSON.stringify(config.href)}; const c = config(); console.log(JSON.stringify({env:c.env, routes:await c.rewrites?.()}));`], { env, encoding: "utf8" });
}

test("practice build stays available without a Courier", () => {
  const result = readConfig(undefined, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {});
});

test("live-only build rejects missing and invalid Courier origins", () => {
  for (const url of [undefined, "", "not-a-url", "http://courier.vercel.app", "https://localhost", "https://127.0.0.1", "https://[::1]", "https://user:secret@courier.vercel.app", "https://courier.vercel.app?x=1", "https://courier.vercel.app#city", "https://courier.vercel.app/api", "https://courier.vercel.app:1234", "https://vercel.app.attacker.example"]) {
    const result = readConfig("1", url);
    assert.notEqual(result.status, 0, String(url));
    assert.match(result.stderr, /Live-only DropTown requires COURIER_ORIGIN/);
  }
});

test("live uses a same-origin path and an explicit fixed upstream allowlist", () => {
  const result = readConfig("1", "https://courier.vercel.app");
  assert.equal(result.status, 0, result.stderr);
  const c = JSON.parse(result.stdout);
  assert.equal(c.env.NEXT_PUBLIC_COURIER_URL, "/api/courier");
  assert.deepEqual(c.routes.find((r) => r.source === "/api/courier/city/evolution"), { source: "/api/courier/city/evolution", destination: "https://courier.vercel.app/city/evolution" });
  assert.equal(c.routes.some((r) => r.source.includes("*")), false);
});
