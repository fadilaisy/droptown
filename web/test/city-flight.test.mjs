import test from "node:test";
import assert from "node:assert/strict";
import { FACTORY_LAUNCH, flightPath, windowCenter } from "../lib/city-flight.mjs";

test("flight starts on factory roof and ends at exact wallet window", () => {
  assert.deepEqual(FACTORY_LAUNCH, [190, 284]);
  const end = windowCenter("M288 143L307 150");
  assert.deepEqual(end, [297.5, 146.5]);
  const d = flightPath(end);
  assert.match(d, /^M190 284 C/);
  assert.ok(d.endsWith("297.5 146.5"));
  assert.equal((d.match(/C/g) ?? []).length, 1);
});
test("raised control points remain in the map for distant and nearby windows", () => {
  for (const end of [[480, 43], [820, 340], [191, 284], [100, 450]]) {
    const n = flightPath(end).match(/-?[\d.]+/g).map(Number);
    assert.equal(n.length, 8);
    assert.ok(n[3] >= 12 && n[3] < Math.min(284, end[1]));
    assert.equal(n[3], n[5]);
    assert.deepEqual(n.slice(-2), end);
  }
});
