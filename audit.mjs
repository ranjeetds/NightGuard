import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { resolve, dirname, relative, join } from "node:path";
import assert from "node:assert/strict";
import { dates, measure, projection, propose } from "./lib/dates.mjs";
import { pipeline, sonarGate, tirion } from "./lib/workflow.mjs";

const [file, line, data, project, contract, ...custom] = process.argv.slice(2);
assert.ok(
  file && data && project && contract === "--utc",
  "Usage: node audit.mjs FILE LINE TIMESTAMPS SONAR_KEY --utc [ZONE ...]",
);
const zones = custom.length
  ? [...new Set(custom)]
  : [
      "UTC",
      "America/Los_Angeles",
      "Asia/Kolkata",
      "Pacific/Kiritimati",
      "America/New_York",
      "Europe/Berlin",
    ];
assert.ok(zones.length <= 32);
const git = (...args) =>
  execFileSync("/usr/bin/git", args, { cwd: dirname(resolve(file)), encoding: "utf8" });
const path = relative(
  git("rev-parse", "--show-toplevel").trim(),
  resolve(file),
);
assert.match(path, /^[a-zA-Z0-9_][a-zA-Z0-9_.\/-]*$/);
const revision = git("rev-parse", "HEAD").trim();
const source = git("show", revision + ":" + path);
assert.equal(
  source === readFileSync(file, "utf8"),
  true,
  "Use a clean, tracked file",
);
const times = dates(readFileSync(data, "utf8"));
const target = projection(source, Number(line));
mkdirSync("runs", { recursive: true });
const dir = mkdtempSync("runs/audit-");
const save = (name, value) =>
  writeFileSync(join(dir, name), value, { mode: 0o600 });
const proof = {
  revision,
  project,
  path,
  line: Number(line),
  getter: target.name,
  records: times.length,
  verdict: "HOLD",
  steps: [],
};
const record = (step, status) => {
  proof.steps.push({ step, status, time: new Date().toISOString() });
  save("audit.json", JSON.stringify(proof, null, 2));
};
const jobs = {
  reproduce() {
    proof.rows = measure(times, zones, target.name);
    proof.drift = proof.rows.reduce((n, r) => n + r.mismatches, 0);
    assert.ok(proof.drift, "No observed drift");
    return { drift: proof.drift };
  },
  async gate() {
    proof.base = await sonarGate(project, revision);
    return proof.base;
  },
  author() {
    proof.replacement = propose(target, tirion);
    return { replacement: proof.replacement };
  },
  verify() {
    proof.rows = measure(times, zones, target.name, proof.replacement);
    assert.ok(proof.rows.every((r) => r.failures === 0));
    const candidate =
      source.slice(0, target.start) +
      proof.replacement +
      source.slice(target.end);
    const patch = spawnSync(
      "/usr/bin/diff",
      ["-u", "-L", "a/" + path, "-L", "b/" + path, resolve(file), "-"],
      { input: candidate, encoding: "utf8" },
    );
    assert.ok(
      patch.status === 1 &&
        !patch.error &&
        readFileSync(file, "utf8") === source &&
        git("rev-parse", "HEAD").trim() === revision,
    );
    save("candidate.patch", patch.stdout);
    return { checks: times.length * zones.length };
  },
};
try {
  await pipeline("calendar-audit", jobs, record);
  proof.verdict = "REVIEW";
} finally {
  const reason = proof.steps.at(-1)?.step;
  record("result", proof.verdict);
  const heading =
    proof.verdict === "HOLD"
      ? "Hold at " + reason
      : "Review " + proof.getter + " → " + proof.replacement;
  save(
    "morning.md",
    [
      "# " + heading,
      "",
      path + " · line " + line + " · " + revision.slice(0, 8),
      "",
      times.length +
        " input rows × " +
        zones.length +
        " zones. Counts are per zone and may overlap.",
      "",
      "| Zone | Original mismatches | Candidate mismatches |",
      "|---|---:|---:|",
      ...(proof.rows ?? []).map(
        (r) =>
          "| " +
          r.zone +
          " | " +
          r.mismatches +
          " | " +
          (r.failures ?? "—") +
          " |",
      ),
      "",
      "Base gate " +
        (proof.base?.status ?? "unverified") +
        ". No merge or deployment.",
      proof.verdict === "REVIEW"
        ? "Check the UTC contract, run application tests and require a fresh SonarQube check on the patch."
        : "Inspect audit.json before retrying.",
    ].join("\n"),
  );
  console.log(dir, proof.verdict);
}
