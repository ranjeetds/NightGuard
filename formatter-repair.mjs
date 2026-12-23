// Replay a pinned public library in a fresh clone. The integration PR is
// opened against NightGuard. Never write to the library or upstream PR.
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  lstatSync,
} from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { defaultScope } from "./lib/repair-lab.mjs";
import { forRepo, baseline, publishChange } from "./lib/repair-github.mjs";
import { recover } from "./lib/gate-recovery.mjs";
import { services } from "./lib/gate-services.mjs";
import { tirion, pipeline } from "./lib/workflow.mjs";
import {
  decode,
  helper,
  revision,
  promptFor,
  upstream,
} from "./lib/ordinal.mjs";
import { reproduce, testRepair, folder } from "./lib/formatter-run.mjs";

const [mode, ...extra] = process.argv.slice(2);
assert(
  extra.length === 0 && ["--verify", "--local", "--publish"].includes(mode),
);
const verify = mode === "--verify",
  publish = mode === "--publish";
mkdirSync("runs", { recursive: true });
assert(lstatSync("runs").isDirectory());
const dir = mkdtempSync("runs/ordinal-");
const src = join(dir, "target");
mkdirSync(src);
const api = forRepo(defaultScope);
const read = (file) => readFileSync(file, "utf8");
const saved = verify ? JSON.parse(read(join(folder, "result.json"))) : null;
const base = verify
  ? saved.base
  : execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
const proof = { mode, upstream, revision, base, verdict: "HOLD", steps: [] };
const record = (step, status) => {
  proof.steps.push({ time: new Date().toISOString(), step, status });
  writeFileSync(
    join(dir, "review.json"),
    JSON.stringify(proof, null, 2) + "\n",
    { mode: 0o600, flush: true },
  );
  console.log(step, status);
};
const artifacts = ["result.json", "candidate.patch", "ordinal.cjs"];
const files = [
  "formatter-repair.mjs",
  "lib/repair-github.mjs",
  "lib/gate-recovery.mjs",
  "lib/gate-intent.mjs",
  "lib/gate-services.mjs",
  "lib/ordinal.mjs",
  "lib/formatter-run.mjs",
  "ordinal.test.mjs",
  "examples/formatter/boundaries.cjs",
  "examples/formatter/README.md",
  ".github/workflows/test.yml",
];
function proposal() {
  return {
    key: "strftime-integration",
    title: "Replay a Tirion repair on the released strftime formatter",
    files: [
      ...files.map((name) => [name, read(name)]),
      ...artifacts.map((name) => [folder + "/" + name, read(join(dir, name))]),
    ],
    body: [
      "This is a NightGuard integration test on the pinned strftime 0.10.3 module. The public fork carries the Vancouver test compatibility fix. Its formatter matches upstream at " +
        upstream +
        ".",
      "Omega reproduced " +
        proof.original.wrong +
        " wrong UTC day numbers. Tirion supplied calendar expressions. The patched library passed " +
        proof.corrected.checks +
        " comparisons, 70 extra boundary checks and both upstream test zones.",
      "CI runs the actual library again from a clean checkout. The required GitHub and SonarQube checks cover this NightGuard PR, including its repair helper and replay. No PR was sent to the source project by this run.",
      "Run `node formatter-repair.mjs --verify` after installing dependencies. The replay uses a public Git fetch and needs no model login.",
    ].join("\n\n"),
  };
}
let first;
const jobs = {
  reproduce() {
    first = reproduce(src);
    proof.original = first.observation;
    proof.example = first.hit.example;
    return proof.original;
  },
};
if (!verify)
  jobs.baseGate = () => {
    proof.policy = baseline(api, base);
    return proof.policy;
  };
jobs[verify ? "restore" : "tirionRepair"] = () => {
  const raw = verify
    ? JSON.stringify(saved.edit)
    : tirion(promptFor(first.site, proof.example));
  proof.edit = decode(raw);
  return proof.edit;
};
jobs.testCandidate = () => {
  const { patch, corrected } = testRepair(src, first, proof.edit);
  proof.corrected = corrected;
  const { original, example, edit } = proof;
  const result =
    JSON.stringify(
      { base, upstream, revision, original, example, edit, corrected },
      null,
      2,
    ) + "\n";
  const contents = [
    result,
    patch,
    helper(edit) + "\nmodule.exports = calendarOrdinal;\n",
  ];
  for (const [i, name] of artifacts.entries()) {
    if (verify)
      assert.equal(
        contents[i],
        read(join(folder, name)),
        "Replay mismatch in " + name,
      );
    writeFileSync(join(dir, name), contents[i]);
  }
  return corrected;
};
if (publish) {
  jobs.draft = () => {
    proof.pr = publishChange(api, base, proposal());
    return proof.pr;
  };
  jobs.checks = async () => {
    proof.checks = await recover({
      api,
      base,
      ticket: proof.pr,
      record,
      proof,
      services: services(api),
    });
    return proof.checks;
  };
}
console.log(dir);
try {
  await pipeline("strftime-integration", jobs, record);
  proof.verdict = publish ? "REVIEW" : verify ? "VERIFIED" : "LOCAL";
} finally {
  record("result", proof.verdict);
}
