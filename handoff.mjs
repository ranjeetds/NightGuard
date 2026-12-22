import { replayBilling } from "./shift.mjs";
import { verifyNight } from "./lib/night-evidence.mjs";
import { render } from "./lib/morning.mjs";
import { baseline, forRepo } from "./lib/repair-github.mjs";
import { defaultScope } from "./lib/repair-lab.mjs";
import { runFolder } from "./lib/paths.mjs";
import { constants, openSync, closeSync, renameSync } from "node:fs";
import { pipeline, sonarGate, tirion } from "./lib/workflow.mjs";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const [name, mode, ...extra] = process.argv.slice(2);
assert(
  extra.length === 0 && (!mode || mode === "--preview" || mode === "--final"),
);
const preview = mode === "--preview";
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
const events = state.smoke
  ? []
  : read(dir + "events.jsonl")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
function save(file, contents) {
  const tmp = dir + file + "." + process.pid + ".tmp";
  writeFileSync(tmp, contents, { flag: "wx", mode: 0o600, flush: true });
  renameSync(tmp, dir + file);
}
const proof = {
  run: name,
  smoke: state.smoke,
  time: new Date().toISOString(),
  verdict: "HOLD",
};
if (preview) {
  assert(!state.smoke && !state.end && !events.at(-1).finished);
  save("progress.html", render(state, events, { verdict: "PREVIEW" }));
  console.log("PREVIEW");
  process.exit(0);
}
if (mode === "--final") {
  assert(!state.smoke && state.end && events.at(-1).finished);
  writeFileSync(dir + "review.lock", proof.time, {
    flag: "wx",
    mode: 0o600,
    flush: true,
  });
}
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
    if (!state.smoke)
      proof.night = verifyNight(state, events, read(dir + "morning.md"));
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
    if (!state.smoke) {
      proof.rerun = replayBilling(
        source,
        read(dir + "billing.mjs"),
        state.queue.flatMap((row) => row.before),
        state.final,
      );
    }
    return { checks: proof.checks };
  },
  async sonar() {
    if (!state.smoke)
      proof.policy = baseline(forRepo(defaultScope), proof.revision);
    proof.mainGate = await sonarGate("ranjeetds_NightGuard", proof.revision);
    return proof.mainGate;
  },
  review() {
    const answer = tirion(
      (proof.night
        ? "Omega verified " +
          proof.night.final +
          " UTC comparisons in a six-hour billing run. "
        : "") +
        "Review only this UTC calendar-day edit. No tools. Reply REVIEW if safe for human review or HOLD otherwise, followed by one sentence. Original: " +
        read(dir + "original.mjs") +
        " Candidate: " +
        read(dir + "billing.mjs"),
    );
    proof.tirion = /^REVIEW\b/.test(answer) ? "REVIEW" : "HOLD";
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
  save("handoff.json", JSON.stringify(proof, null, 2) + "\n");
  if (!state.smoke) save("morning.html", render(state, events, proof));
  console.log(proof.verdict);
}
