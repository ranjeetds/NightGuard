import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

test("a hard stop after diagnosis resumes at repair exactly once", () => {
  const id = randomUUID();
  const run = (...args) =>
    spawnSync(process.execPath, ["guard.mjs", id, ...args], {
      encoding: "utf8",
      timeout: 20000,
    });
  const read = (name) => readFileSync("runs/" + id + "/" + name, "utf8");
  assert.equal(run("--crash").signal, "SIGKILL");
  assert.deepEqual(JSON.parse(read("state.json")).nextNodeIds, ["repair"]);
  const resumed = run();
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.match(read("morning.md"), /UTC fix ready for review/);
  assert.equal(resumed.stdout.trim(), "Review morning.md in the run directory.");
  const log = read("events.jsonl");
  const rows = log
    .trim()
    .split("\n")
    .map(JSON.parse)
    .filter((r) => r.stage);
  assert.deepEqual(
    rows.map((r) => r.passed),
    [true, false, false, true, true, true],
  );
  assert.ok(readFileSync("sample/billing.mjs", "utf8").includes(".getDate()"));
  const replay = run();
  assert.equal(replay.status, 0);
  assert.equal(replay.stdout.trim(), "Already finished\nReview morning.md in the run directory.");
  assert.equal(read("events.jsonl"), log);
});
test("run directory cannot escape runs", () => {
  assert.match(
    spawnSync(process.execPath, ["guard.mjs", "../outside"], {
      encoding: "utf8",
    }).stderr,
    /Invalid run name/,
  );
});
