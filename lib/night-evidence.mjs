import assert from "node:assert/strict";
import { boundaries, schedule } from "../shift.mjs";

function observation(zone, iso, patched) {
  const date = new Date(iso);
  const expected = Number(iso.slice(8, 10));
  const actual = patched
    ? date.getUTCDate()
    : Number(
        new Intl.DateTimeFormat("en-US", {
          day: "numeric",
          timeZone: zone,
        }).format(date),
      );
  return { zone, iso, expected, actual };
}
export function reconstruct(row, index, width) {
  assert([5, 8].includes(width), "Unexpected probe count");
  const before = ["UTC", row.zone].flatMap((zone) =>
    row.cases.map((iso) => observation(zone, iso, false)),
  );
  const after = row.cases.map((iso) => observation(row.zone, iso, true));
  for (const [key, edge] of Object.entries(boundaries(index))) {
    const sign = row.verifier[key];
    assert([-1, 1].includes(sign), "Missing verifier decision");
    const zone = key === "dst" ? "America/New_York" : row.zone;
    if (width === 8) after.push(observation(zone, edge, true));
    after.push(
      observation(
        zone,
        new Date(Date.parse(edge) + sign * 1000).toISOString(),
        true,
      ),
    );
  }
  return { before, after };
}
function validateBatch(row, i, plan, events, width) {
  assert.equal(row.zone, plan.zone);
  assert.equal(row.due, plan.due);
  assert.deepEqual(row.cases, plan.cases);
  assert(row.started >= row.due && !row.rejected, "Unverified batch");
  assert.equal(row.investigator.getter, "getUTCDate");
  assert(Object.keys(row.attempts).length === 2);
  const tries = [row.attempts.investigator, row.attempts.verifier];
  assert(tries.every((n) => n === 1 || n === 2));
  const { before, after } = reconstruct(row, i, width);
  assert.deepEqual(row.before, before);
  assert.deepEqual(row.after, after);
  assert(
    before.some((r) => r.expected !== r.actual),
    "Missing failure",
  );
  const done = events.find(
    (e) => e.completed === i + 1 && e.zone === row.zone && e.checked === width,
  );
  assert(
    done &&
      done.investigator &&
      done.verifier &&
      !done.rejected &&
      Date.parse(done.time) >= row.started,
    "Incomplete log",
  );
  assert.deepEqual(done.attempts, row.attempts);
  return tries[0] + tries[1];
}
function validateLog(s, events) {
  assert(
    events.length >= 2 && events[0].calls === 0 && events[0].completed === 0,
  );
  let prior = s.start,
    calls = 0,
    completed = 0;
  for (const e of events) {
    const t = Date.parse(e.time);
    assert(
      Date.parse(e.runStart) === s.start && t >= prior,
      "Wrong run or non-monotonic timestamps",
    );
    assert(Number.isInteger(e.calls) && [calls, calls + 1].includes(e.calls));
    assert([completed, completed + 1].includes(e.completed) && !e.rejected);
    assert(!e.finished || e === events.at(-1));
    prior = t;
    calls = e.calls;
    completed = e.completed;
  }
  assert(
    calls === s.used &&
      completed === 13 &&
      events.at(-1).finished === true &&
      prior >= s.end,
  );
  const elapsed = prior - Date.parse(events[0].time);
  assert(elapsed >= 21600000, "Event log shorter than six hours");
  return elapsed;
}
export function verifyNight(s, events, summary) {
  assert(
    s.smoke === false && s.queue.length === 13 && s.end - s.start >= 21600000,
    "Incomplete shift",
  );
  const elapsed = validateLog(s, events);
  const plan = schedule(s.start, false);
  const width = s.queue[0].after.length;
  const calls = s.queue.reduce(
    (n, row, i) => n + validateBatch(row, i, plan[i], events, width),
    0,
  );
  assert(calls === s.used && calls <= 52, "Call budget mismatch");
  const checks = s.queue.flatMap((b) => b.after);
  const controls = plan.flatMap((b) =>
    b.cases.map((iso) => observation("UTC", iso, true)),
  );
  assert.deepEqual(s.final, [...checks, ...controls]);
  assert(
    summary.includes(
      "Final checks passed: " + s.final.length + "/" + s.final.length,
    ),
    "Report disagrees with replay",
  );
  return {
    elapsed,
    calls,
    retries: calls - 26,
    checks: checks.length,
    controls: controls.length,
    final: s.final.length,
  };
}
