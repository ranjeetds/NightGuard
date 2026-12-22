import test from "node:test";
import assert from "node:assert/strict";
import { dates, measure, projection, propose } from "./lib/dates.mjs";
import { sonarGate, pipeline } from "./lib/workflow.mjs";
import { requireChecks } from "./lib/checks.mjs";
const input = "export function period(iso){return new Date(iso).getMonth();}";
const target = projection(input, 1);
test("the only changed span is the getter and only the getter reaches Tirion", () => {
  const replacement = propose(target, (prompt) => {
    assert.ok(!prompt.includes("period"));
    return '{"replacement":"getUTCMonth"}';
  });
  assert.equal(
    input.slice(0, target.start) + replacement + input.slice(target.end),
    input.replace("getMonth", "getUTCMonth"),
  );
});
test("comments, computed methods, shadowed Date and arbitrary expressions are rejected", () => {
  for (const sample of [
    "// " + input,
    "new Date(iso)['getMonth']()",
    "function period(Date){return new Date(x).getDate()}",
    "new Date(Date.now()).getDate()",
    "new Date(x).getDay()",
    "new Date(x).getDate(); new Date(y).getMonth()",
  ])
    assert.throws(() => projection(sample, 1));
});
test("reject invalid dates, local time and data columns", () => {
  for (const str of [
    "2025-02-29T00:00:00Z",
    "2026-01-01",
    "2026-09-01T00:00:00",
    "2026-04-01T00:00:00Z,42",
    "",
  ])
    assert.throws(() => dates(str));
});
test("year rollover and fractional zones preserve zero-based months", () => {
  const times = dates("2025-01-01T00:15:00Z\n2026-12-31T23:45:00.000Z");
  for (const getter of ["Date", "Month", "FullYear"]) {
    const results = measure(
      times,
      ["UTC", "America/Los_Angeles", "Asia/Kathmandu"],
      "get" + getter,
      "getUTC" + getter,
    );
    assert.deepEqual(
      results.map((x) => [x.mismatches, x.failures]),
      [
        [0, 0],
        [1, 0],
        [1, 0],
      ],
    );
  }
});
test("model cannot change method semantics or supply executable text", () => {
  for (const reply of ["HOLD", "getUTCDate", "getUTCMonth(); other()"])
    assert.throws(() =>
      propose(target, () => JSON.stringify({ replacement: reply })),
    );
});
test("match the analysis id and revision before accepting OK", async () => {
  const probe = (revision, status) =>
    sonarGate("project", "head", async (path) =>
      path.endsWith("analysisId=123")
        ? { projectStatus: { status } }
        : { analyses: [{ revision, key: "123" }] },
    );
  assert.equal((await probe("head", "OK")).analysis, "123");
  await assert.rejects(probe("old", "OK"));
  for (const value of ["ERROR", "NONE", undefined])
    await assert.rejects(probe("head", value));
});
test("Omega stops before authoring when a quality gate fails", async () => {
  let authored = false;
  await assert.rejects(
    pipeline(
      "negative",
      {
        gate() {
          throw Error("held");
        },
        author() {
          authored = true;
        },
      },
      () => {},
    ),
  );
  assert.equal(authored, false);
});
test("exact-head checks reject spoofed app ids, missing results and stale approvals", () => {
  const sha = "a".repeat(40);
  const runs = [
    [12526, "SonarCloud Code Analysis"],
    [15368, "offline"],
  ].map(([id, name]) => ({
    app: { id },
    name,
    head_sha: sha,
    status: "completed",
    conclusion: "success",
  }));
  assert.equal(requireChecks(sha, runs).length, 2);
  assert.throws(() => requireChecks(sha, runs.slice(1)));
  for (const change of [
    { status: "queued" },
    { conclusion: "failure" },
    { app: { id: 1 } },
    { head_sha: "b".repeat(40) },
  ])
    assert.throws(() =>
      requireChecks(sha, [{ ...runs[0], ...change }, runs[1]]),
    );
});

test("handoff refuses traversal and symlinked run directories", async () => {
  const { runFolder } = await import("./lib/paths.mjs");
  const { mkdirSync, mkdtempSync, symlinkSync, unlinkSync, rmdirSync } =
    await import("node:fs");
  mkdirSync("runs", { recursive: true });
  const temp = mkdtempSync("runs/path-");
  const link = temp + "-link";
  symlinkSync("..", link);
  try {
    assert.throws(() => runFolder("../sample"));
    assert.throws(() => runFolder(link.slice(5)));
    assert.ok(runFolder(temp.slice(5)).endsWith(temp));
  } finally {
    unlinkSync(link);
    rmdirSync(temp);
  }
});

test("replay the published billing audit without credentials", async () => {
  const { readFileSync } = await import("node:fs");
  const data = JSON.parse(readFileSync("examples/evidence/audit.json", "utf8"));
  const records = dates(readFileSync("examples/periods.txt", "utf8"));
  const billing = readFileSync("sample/billing.mjs", "utf8");
  const getter = projection(billing, data.line);
  assert.equal(data.records, records.length);
  assert.equal(getter.name, data.getter);
  const zones = data.rows.map(row => row.zone);
  assert.equal(new Set(zones).size, 6);
  const rows = measure(records, zones, getter.name, data.replacement);
  assert.deepEqual(rows, data.rows);
  assert.equal(rows.reduce((sum, row) => sum + row.mismatches, 0), 12);
  assert.ok(rows.every(row => row.failures === 0));
});
