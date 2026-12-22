import { runFolder } from "./lib/paths.mjs";
import { constants, openSync, closeSync, renameSync } from "node:fs";
import { pipeline, sonarGate, tirion } from "./lib/workflow.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const name = process.argv[2];
assert.match(name || "", /^[a-zA-Z0-9_-]+$/);
const dir = runFolder(name) + "/";
function read(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}
const state = JSON.parse(read(dir + "shift.json"));
const proof = {
  run: name,
  smoke: state.smoke,
  time: new Date().toISOString(),
  verdict: "HOLD",
};
const jobs = {
  evidence() {
    assert.ok(state.end && state.queue.length === (state.smoke ? 1 : 13));
    assert.ok(state.smoke || state.end - state.start >= 21600000);
    assert.ok(
      state.queue.every(
        (b) => b.after?.length && !b.rejected && b.investigator && b.verifier,
      ),
    );
    assert.ok(
      state.queue.every(
        (b) =>
          b.before.some((r) => r.expected !== r.actual) &&
          b.after.every(
            (r) => Number.isInteger(r.expected) && r.expected === r.actual,
          ),
      ),
    );
    assert.ok(
      state.final?.length &&
        state.final.every(
          (row) =>
            Number.isInteger(row.expected) && row.actual === row.expected,
        ),
    );
    proof.checks = state.final.length;
    proof.revision = execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
    const source = execFileSync(
      "/usr/bin/git",
      ["show", "HEAD:sample/billing.mjs"],
      {
        encoding: "utf8",
      },
    );
    assert.ok(source === read(dir + "original.mjs"));
    assert.ok(
      read(dir + "billing.mjs") ===
        source.replace(".getDate()", ".getUTCDate()"),
    );
    return { checks: proof.checks };
  },
  async sonar() {
    proof.mainGate = await sonarGate("ranjeetds_NightGuard", proof.revision);
    return proof.mainGate;
  },
  review() {
    const answer = tirion(
      "Review only this UTC calendar-day edit. No tools. Reply REVIEW if safe for human review or HOLD otherwise, followed by one sentence. Original: " +
        read(dir + "original.mjs") +
        " Candidate: " +
        read(dir + "billing.mjs"),
    );
    assert.match(answer, /^REVIEW\b/);
    return { review: "complete" };
  },
};
proof.steps = [];
try {
  await pipeline("handoff", jobs, (step, status) =>
    proof.steps.push({ step, status, time: new Date().toISOString() }),
  );
  proof.verdict = "REVIEW";
} finally {
  const temp = dir + "handoff." + process.pid + ".tmp";
  writeFileSync(temp, JSON.stringify(proof, null, 2), {
    flag: "wx",
    mode: 0o600,
  });
  renameSync(temp, dir + "handoff.json");
  console.log(proof.verdict);
}
