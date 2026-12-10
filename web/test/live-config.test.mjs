import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

function readConfig(flag, courier) {
  const env = { ...process.env };
  delete env.NEXT_PUBLIC_COURIER_URL;
  delete env.NEXT_PUBLIC_LIVE_ONLY;
  if (flag !== undefined) env.NEXT_PUBLIC_LIVE_ONLY = flag;
  if (courier !== undefined) env.NEXT_PUBLIC_COURIER_URL = courier;
  const config = new URL("../next.config.mjs", import.meta.url);
  return spawnSync(process.execPath, ["--input-type=module", "-e", `import config from ${JSON.stringify(config.href)}; config();`], { env, encoding: "utf8" });
}

test("practice build stays available without a Courier", () => {
  const result = readConfig(undefined, undefined);
  assert.equal(result.status, 0, result.stderr);
});

test("live-only build rejects missing and invalid Courier configuration", () => {
  for (const url of [undefined, "", "not-a-url", "http://courier.example.test", "https://localhost:8787", "https://127.0.0.1", "https://[::1]", "https://user:secret@courier.example.test", "https://courier.example.test?x=1", "https://courier.example.test#city"]) {
    const result = readConfig("1", url);
    assert.notEqual(result.status, 0, String(url));
    assert.match(result.stderr, /Live-only DropTown requires NEXT_PUBLIC_COURIER_URL/);
  }
});

test("a correctly shaped HTTPS Courier URL passes config validation", () => {
  const result = readConfig("1", "https://courier.example.test");
  assert.equal(result.status, 0, result.stderr);
});
