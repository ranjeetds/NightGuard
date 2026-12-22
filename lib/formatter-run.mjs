import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { digest, revision, locate, applyRepair } from "./ordinal.mjs";
import { zones } from "./calendar.mjs";
import { runFolder } from "./paths.mjs";

export const folder = "examples/formatter";
const options = {
  encoding: "utf8",
  timeout: 90000,
  stdio: ["ignore", "pipe", "pipe"],
};
function git(dir, ...args) {
  return execFileSync("/usr/bin/git", ["-C", dir, ...args], options);
}
function scan(dir, previous) {
  const args = ["discover.mjs"];
  if (previous) args.push("--recheck", join(previous, "results.json"));
  const log = execFileSync(process.execPath, [...args, dir], options);
  const found = /→ runs\/(discovery-[A-Za-z0-9]{6})/.exec(log);
  assert(found, "No discovery trace");
  const place = runFolder(found[1]);
  const report = JSON.parse(readFileSync(join(place, "results.json"), "utf8"));
  assert.equal(report.target.revision, git(dir, "rev-parse", "HEAD").trim());
  assert.equal(report.errors.length, 0);
  assert.equal(report.findings.length, 1);
  const [hit] = report.findings;
  assert.equal(hit.checks, 20468);
  assert.equal(Object.keys(hit.byZone).length, zones.length);
  const raw = readFileSync(join(place, "isolated.json"));
  const expected = readFileSync(
    previous
      ? "examples/discovery/raw-after.json"
      : "examples/discovery/raw-before.json",
  );
  assert(
    raw.equals(expected),
    "Raw observations differ from Python-verified records",
  );
  return {
    hit,
    place,
    observation: {
      checks: hit.checks,
      wrong: hit.disagreements,
      observations: digest(raw),
    },
  };
}
function runSuites(dir) {
  for (const TZ of ["America/Vancouver", "Europe/Amsterdam"]) {
    execFileSync(process.execPath, ["test.js"], {
      ...options,
      cwd: dir,
      env: { TZ, LANG: "en_US.UTF-8" },
    });
  }
}
export function reproduce(dir) {
  git(dir, "init", "-q");
  git(
    dir,
    "fetch",
    "--no-tags",
    "--depth=1",
    "https://github.com/ranjeetds/strftime.git",
    revision,
  );
  git(dir, "checkout", "-q", "--detach", revision);
  assert.equal(git(dir, "rev-parse", "HEAD").trim(), revision);
  runSuites(dir);
  const original = scan(dir);
  assert(original.observation.wrong > 0);
  return {
    ...original,
    site: locate(readFileSync(join(dir, "strftime.js"), "utf8"), original.hit),
  };
}
export function testRepair(dir, original, expressions) {
  const source = applyRepair(original.site, expressions);
  writeFileSync(join(dir, "strftime.js"), source);
  copyFileSync(join(folder, "boundaries.cjs"), join(dir, "boundaries.cjs"));
  git(dir, "add", "--", "strftime.js", "boundaries.cjs");
  const patch = git(dir, "diff", "--cached", "--no-color", "--no-ext-diff");
  git(
    dir,
    "-c",
    "user.name=NightGuard",
    "-c",
    "user.email=local@example.invalid",
    "-c",
    "commit.gpgSign=false",
    "commit",
    "-qm",
    "Isolated ordinal repair",
  );
  runSuites(dir);
  for (const TZ of zones) {
    execFileSync(process.execPath, ["boundaries.cjs"], {
      ...options,
      cwd: dir,
      env: { TZ },
    });
  }
  const { observation } = scan(dir, original.place);
  assert.equal(observation.wrong, 0);
  return {
    patch,
    corrected: {
      ...observation,
      source: digest(source),
      extraChecks: zones.length * 5,
      projectSuites: 2,
    },
  };
}
