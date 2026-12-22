import { test } from "node:test";
import assert from "node:assert/strict";
import { calibrate, controls, sites } from "./lib/detection.mjs";
import { readFileSync } from "node:fs";
import { oracle, corpus, zones } from "./lib/calendar.mjs";
test("fixed calendar boundaries and week years", () => {
  const utc = oracle("UTC");
  const sample = (iso) => utc(new Date(iso + "T00:00:00Z"));
  assert.equal(sample("2024-02-29").j, "060");
  assert.equal(sample("2025-01-01").j, "001");
  assert.equal(sample("2024-12-31").j, "366");
  assert.equal(sample("2023-01-01").G, "2022");
  assert.equal(sample("2023-01-01").V, "52");
  assert.equal(sample("2023-01-01").U, "01");
  assert.equal(sample("2023-01-01").W, "00");
  assert.equal(sample("2024-01-01").W, "01");
  assert.equal(corpus().length, 1462);
});
test("local calendar rules account for offsets on both sides of UTC", () => {
  const when = new Date("2025-01-01T00:15:00.000Z");
  assert.equal(oracle("America/New_York")(when).j, "366");
  assert.equal(oracle("Asia/Kathmandu")(when).z, "+0545");
  assert.equal(oracle("America/St_Johns")(when).z, "-0330");
});
test("calibrate implicit UTC, honor explicit UTC, and abstain on ambiguous clocks", () => {
  assert.equal(controls.length, 2);
  const utc = ["2022|02|08|06|37|29", "2023|07|19|03|27|11"];
  const local = ["2022|02|07|22|37|29", "2023|07|18|20|27|11"];
  const zone = "America/Los_Angeles";
  assert.equal(calibrate("default", [{ zone, clock: utc }]), "UTC");
  assert.equal(calibrate("default", [{ zone, clock: local }]), "local");
  assert.equal(calibrate("utcFormat", [{ zone, clock: local }]), null);
  assert.equal(calibrate("default", [{ zone: "UTC", clock: utc }]), null);
});
test("switch locations are hints only, never inferred from comments", () => {
  const src = "switch(c){\ncase 89: break;\ncase 'm':break;\n// case 100:\n}";
  assert.deepEqual(sites(src, "Y"), [[2, 2]]);
  assert.deepEqual(sites(src, "m"), [[3, 3]]);
  assert.deepEqual(sites(src, "d"), []);
  assert.deepEqual(sites("!invalid syntax", "s"), []);
});

test("published PR evidence covers every expected host, instant and UTC ordinal", () => {
  const read = (name) =>
    JSON.parse(readFileSync(new URL("./examples/discovery/" + name + ".json", import.meta.url), "utf8"));
  const before = read("before");
  const candidate = read("submitted");
  const pr = read("pull-request");
  const original = read("raw-before");
  const corrected = read("raw-after");
  const times = corpus();
  const utc = oracle("UTC");
  const expected = times.map((t) => utc(t).j);
  assert.equal(pr.headRefOid, candidate.target.revision);
  assert.equal(pr.baseRefOid, before.target.revision);
  assert.deepEqual(before.probeHashes, candidate.probeHashes);
  assert.equal(candidate.target.hashes[0], read("independent").candidate.sha256);
  assert.deepEqual(original.instants, times.map((t) => t.toISOString()));
  assert.deepEqual(original.instants, corrected.instants);
  assert.deepEqual(original.isolated.map((r) => r.zone), zones);
  assert.deepEqual(corrected.isolated.map((r) => r.zone), zones);
  for (const [i, row] of original.isolated.entries()) {
    assert.equal(row.values.length, expected.length);
    const count = row.values.filter((day, k) => day !== expected[k]).length;
    assert.equal(count, before.findings[0].byZone[row.zone]);
    assert.deepEqual(corrected.isolated[i].values, expected);
  }
  const i = original.instants.indexOf("2024-03-11T00:15:00.000Z");
  const la = zones.indexOf("America/Los_Angeles");
  assert.equal(original.isolated[la].values[i], "070");
  assert.equal(corrected.isolated[la].values[i], "071");
});
