import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  lstatSync,
} from "node:fs";
import { parse } from "acorn";
import { defaultScope } from "./lib/repair-lab.mjs";
import { forRepo, results } from "./lib/repair-github.mjs";
import { status, finding, propose, recover } from "./lib/gate-recovery.mjs";
import { services } from "./lib/gate-services.mjs";
import { pipeline } from "./lib/workflow.mjs";
const [mode, number, head, ...extra] = process.argv.slice(2);
const replay = mode === "--replay";
assert(
  extra.length === 0 &&
    (replay
      ? !number && !head
      : mode === "--watch" &&
        /^[1-9]\d*$/.test(number) &&
        /^[a-f0-9]{40}$/.test(head)),
  "Use --replay or --watch PR_NUMBER HEAD_SHA",
);
mkdirSync("runs", { recursive: true, mode: 0o700 });
assert(lstatSync("runs").isDirectory());
const dir = mkdtempSync("runs/gate-");
console.log(dir);
const api = forRepo(defaultScope),
  io = services(api);
const proof = { mode, verdict: "HOLD", steps: [] };
function record(step, status) {
  proof.steps.push({ time: new Date().toISOString(), step, status });
  writeFileSync(dir + "/report.tmp", JSON.stringify(proof, null, 2) + "\n", {
    mode: 0o600,
    flush: true,
  });
  renameSync(dir + "/report.tmp", dir + "/review.json");
  console.log(step, status);
}
function syntax(text) {
  const tree = parse(text, { sourceType: "module", ecmaVersion: 2022 });
  return JSON.stringify(tree, (key, v) =>
    ["start", "end", "raw"].includes(key) ? undefined : v,
  );
}
// Historical evidence only. Never create or modify a PR on this path.
async function replayFive() {
  const before = "8495acc998792b38f62b8c753d8b233f595da371",
    after = "1f3ccd442b0aae03992a0ba2a0c34f7c96787be1";
  proof.pr = { number: 5, before, after };
  let source, edit;
  await pipeline(
    "gate-history",
    {
      readGate() {
        const observed = status(before, results(api, before));
        assert.equal(observed.state, "HOLD");
        const note = JSON.parse(
          readFileSync("examples/formatter/sonar-finding.json", "utf8"),
        );
        proof.finding = finding(
          observed.failure,
          api("check-runs/" + observed.failure.id + "/annotations"),
          note,
          5,
        );
        source = io.read(before, proof.finding.path);
        return proof.finding;
      },
      tirionCorrection() {
        edit = propose(source, proof.finding.line, io.ask);
        proof.comparator = edit.comparator;
        return { comparator: proof.comparator };
      },
      compare() {
        const target = io.read(after, proof.finding.path);
        assert(
          syntax(edit.content) === syntax(target),
          "Proposal differs from reviewed code",
        );
        const file = "examples/formatter/candidate.patch";
        assert(
          io.read(before, file) === io.read(after, file),
          "Date patch changed",
        );
        proof.patchUnchanged = true;
        return { matched: true };
      },
      recheck() {
        const end = status(after, results(api, after));
        assert.equal(end.state, "REVIEW");
        proof.checks = end.checks;
        return end;
      },
    },
    record,
  );
  proof.verdict = "REPLAY_VERIFIED";
}
try {
  if (replay) await replayFive();
  else {
    const base = api("git/ref/heads/main").object.sha;
    proof.base = base;
    proof.pr = { number: Number(number), head };
    await recover({ api, base, ticket: proof.pr, record, proof, services: io });
    proof.verdict = "REVIEW";
  }
} finally {
  record("result", proof.verdict);
}
