import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdirSync } from "node:fs";
import { schedule, replayBilling } from "./shift.mjs";
import { reconstruct, verifyNight } from "./lib/night-evidence.mjs";
import { render } from "./lib/morning.mjs";

// In-memory unit test input only. No log files are created.
function fixture(width = 5) {
  const start = Date.UTC(2026, 0, 1);
  const s = {
    start,
    smoke: false,
    used: 26,
    queue: schedule(start, false),
    end: start + 21602000,
  };
  const at = (ms) => new Date(ms).toISOString();
  const events = [];
  function log(time, calls, completed, extra = {}) {
    events.push({
      time: at(time),
      runStart: at(start),
      calls,
      completed,
      finished: false,
      ...extra,
    });
  }
  log(start, 0, 0);
  s.queue.forEach((b, i) => {
    Object.assign(b, {
      started: b.due,
      attempts: { investigator: 1, verifier: 1 },
      investigator: { getter: "getUTCDate", reason: "<img onerror='demo'>" },
      verifier: { leap: 1, month: -1, dst: 1, reason: "DST" },
    });
    Object.assign(b, reconstruct(b, i, width));
    log(b.due + 1, 2 * i + 1, i);
    log(b.due + 2, 2 * i + 2, i + 1, {
      attempts: b.attempts,
      zone: b.zone,
      checked: width,
      investigator: true,
      verifier: true,
    });
  });
  log(s.end, 26, 13, { finished: true });
  s.final = s.queue
    .flatMap((b) => b.after)
    .concat(s.queue.flatMap((b) => b.before.slice(0, 2)));
  return {
    s,
    events,
    summary: "Final checks passed: " + s.final.length + "/" + s.final.length,
  };
}
test("both probe versions, plus UTC controls, must match the independent calendar", () => {
  for (const width of [5, 8]) {
    const { s, events, summary } = fixture(width);
    const proof = verifyNight(s, events, summary);
    assert.equal(proof.final, 13 * width + 26);
    assert.equal(proof.retries, 0);
  }
});
test("hold on timing, trace, retry, decision, output or summary disagreement", () => {
  for (const change of [
    (x) => (x.s.smoke = true),
    (x) => (x.s.end = x.s.start + 1000),
    (x) => x.events.pop(),
    (x) => (x.events[1].calls = 4),
    (x) => (x.events[4].runStart = ""),
    (x) => (x.events[2].investigator = false),
    (x) => x.s.used++,
    (x) => (x.s.queue[0].verifier.leap = -1),
    (x) => (x.s.queue[0].investigator.getter = "abstain"),
    (x) => (x.s.queue[3].after[1].actual = 23),
    (x) => (x.s.queue[1].rejected = "failed"),
    (x) => (x.s.queue[2].before[0].expected = 8),
    (x) => x.s.final.pop(),
    (x) => (x.summary = ""),
  ]) {
    const x = fixture();
    change(x);
    assert.throws(() => verifyNight(x.s, x.events, x.summary));
  }
});
test("review needs matching main gate and Tirion decision. Escape text in HTML", () => {
  const { s, events, summary } = fixture();
  const p = {
    night: verifyNight(s, events, summary),
    rerun: { candidate: s.final.length },
    policy: { strict: true },
    revision: "a".repeat(40),
    verdict: "REVIEW",
    mainGate: { revision: "a".repeat(40), status: "OK" },
    tirion: "REVIEW",
  };
  const html = render(s, events, p);
  assert.match(html, /Review the UTC change/);
  assert.match(html, /Feb 28/);
  assert.match(html, /Mar 1/);
  assert.doesNotMatch(html, /<img/);
  assert.equal((html.match(/<details>/g) ?? []).length, 13);
  for (const item of [
    { mainGate: {} },
    { tirion: "HOLD" },
    { revision: "b".repeat(40) },
    { verdict: "HOLD" },
  ])
    assert.match(render(s, events, { ...p, ...item }), /Hold the change/);
  assert.match(render(s, events, { verdict: "PREVIEW" }), /still running/);
});

test("re-execute only trusted billing modules and reject altered observations", () => {
  mkdirSync("runs", { recursive: true });
  const original = readFileSync("sample/billing.mjs", "utf8");
  const candidate = original.replace(".getDate()", ".getUTCDate()");
  const { s } = fixture();
  const b = s.queue[0];
  const measured = replayBilling(original, candidate, b.before, b.after);
  assert.deepEqual(measured, { baseline: 4, candidate: 5 });
  assert.throws(
    () => replayBilling(original, original, b.before, b.after),
    /Untrusted/,
  );
  b.before[0].actual = 27;
  assert.throws(
    () => replayBilling(original, candidate, b.before, b.after),
    /mismatch/,
  );
});
