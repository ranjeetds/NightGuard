import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  renameSync,
  lstatSync,
  readFileSync,
} from "node:fs";
import { join } from "node:path";
import { pipeline, tirion } from "./lib/workflow.mjs";
import { runFolder } from "./lib/paths.mjs";
import { dates } from "./lib/dates.mjs";
import { requestFix, usesUTC } from "./lib/repair-contract.mjs";
import { measureProjection, defaultScope, scope } from "./lib/repair-lab.mjs";
import { forRepo, baseline, publish, verifyPR } from "./lib/repair-github.mjs";

const args = process.argv.slice(2);
const spec =
  args[1] === "--target" ? scope(...args.splice(1, 3).slice(1)) : defaultScope;
const github = forRepo(spec);
const { path: target, test: regression } = spec;
const resume =
  args.length === 4 &&
  args[2] === "--resume" &&
  /^repair-[a-zA-Z0-9]{6}$/.test(args[3]);
const live = (args.length === 2 || resume) && args[1] === "--publish";
assert.ok(
  args[0] === "--utc" && (live || args.length === 1),
  "Usage: node repair.mjs --utc [--target OWNER/REPO FILE] [--publish [--resume RUN]]",
);
const git = (...params) =>
  execFileSync("/usr/bin/git", ["--no-replace-objects", ...params], {
    encoding: "utf8",
  });
// Only committed data from the protected branch can enter a public repair.
const base = github("git/ref/heads/main").object.sha;
assert.match(base, /^[a-f0-9]{40}$/);
function cachedEdit(name) {
  const file = join(runFolder(name), "review.json");
  assert(lstatSync(file).isFile());
  const previous = JSON.parse(readFileSync(file, "utf8"));
  assert(
    previous.base === base &&
      previous.target === target &&
      (previous.repo ?? defaultScope.repo) === spec.repo &&
      previous.mode === "draft" &&
      previous.edit?.after,
    "No matching repair checkpoint",
  );
  return previous.edit.after;
}
const cached = resume ? cachedEdit(args[3]) : undefined;
const entry = git("ls-tree", base, "--", target);
assert(
  entry.startsWith("100644 blob ") && entry.trim().endsWith("\t" + target),
  "Expected a regular tracked module at repository root or below",
);
const source = git("show", base + ":" + target);
assert(
  !source.includes("\uFFFD") && source.length < 64000,
  "Expected a small UTF-8 module",
);
const clean = usesUTC(source);
if (!clean)
  assert.equal(
    git("ls-tree", base, "--", regression),
    "",
    "Regression test already exists",
  );
const inputs = dates(
  readFileSync(new URL("./examples/periods.txt", import.meta.url), "utf8"),
).map((d) => d.toISOString());
mkdirSync("runs", { recursive: true });
assert(lstatSync("runs").isDirectory());
const dir = mkdtempSync("runs/repair-");
const proof = {
  target,
  repo: spec.repo,
  base,
  resumedFrom: resume ? args[3] : undefined,
  mode: live ? "draft" : "local",
  verdict: "HOLD",
  steps: [],
};
const save = (name, text) => {
  writeFileSync(join(dir, name + ".tmp"), text, { mode: 0o600, flush: true });
  renameSync(join(dir, name + ".tmp"), join(dir, name));
};
function record(step, status) {
  proof.steps.push({ time: new Date().toISOString(), step, status });
  save("review.json", JSON.stringify(proof, null, 2) + "\n");
  console.log(step, status);
}
let candidate;
const jobs = {
  reproduce() {
    proof.original = measureProjection(source, inputs, clean, spec);
    if (clean) {
      assert.equal(proof.original.wrong, 0);
      return proof.original;
    }
    assert(proof.original.wrong > 0, "No failing observation");
    return proof.original;
  },
  baseGate() {
    proof.policy = baseline(github, base);
    return proof.policy;
  },
};
if (!clean)
  Object.assign(jobs, {
    [resume ? "restoreEdit" : "tirionRepair"]() {
      const {
        before,
        after,
        source: fixed,
      } = requestFix(
        source,
        proof.original.first,
        resume ? () => JSON.stringify({ expression: cached }) : tirion,
      );
      proof.edit = { before, after };
      candidate = fixed;
      return proof.edit;
    },
    testCandidate() {
      proof.corrected = measureProjection(candidate, inputs, true, spec);
      assert.equal(proof.corrected.wrong, 0);
      assert.equal(proof.corrected.checks, proof.original.checks);
      save("candidate.mjs", candidate);
      return proof.corrected;
    },
  });
if (live && !clean) {
  jobs.draft = () => {
    proof.pr = publish(github, proof, candidate);
    return proof.pr;
  };
  jobs.checks = async () => {
    proof.checks = await verifyPR(github, base, proof.pr, record);
    return proof.checks;
  };
}
console.log(dir);
try {
  await pipeline("repair-utc", jobs, record);
  proof.verdict = clean ? "CLEAN" : live ? "REVIEW" : "LOCAL";
} finally {
  const last = proof.steps.at(-1)?.step;
  record("result", proof.verdict);
  const action = {
    REVIEW: "Confirm the UTC contract before merging.",
    LOCAL: "Local checks passed. No PR was requested.",
    CLEAN:
      "The module already uses UTC and passed verification. No repair needed.",
    HOLD: "Inspect the failure at " + last + " before retrying.",
  }[proof.verdict];
  save(
    "morning.md",
    [
      "# " + proof.verdict + " · " + target,
      "",
      action,
      "",
      ...(proof.pr ? [proof.pr.url, proof.pr.head] : []),
      "Baseline mismatches " + (proof.original?.wrong ?? "unknown"),
      ...(proof.corrected
        ? ["Candidate mismatches " + proof.corrected.wrong]
        : []),
      ...(proof.checks ?? []).map((c) => "- [" + c.name + "](" + c.url + ")"),
    ].join("\n"),
  );
}
