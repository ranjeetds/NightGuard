import { execFileSync } from "node:child_process";
import {
  existsSync,
  realpathSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
} from "node:fs";
import { join, resolve, relative, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { pipeline } from "./lib/workflow.mjs";
import { corpus, zones, oracle } from "./lib/calendar.mjs";

import { calibrate, controls, sites } from "./lib/detection.mjs";
const root = dirname(fileURLToPath(import.meta.url));
const git = (dir, ...args) =>
  execFileSync("/usr/bin/git", ["-C", dir, ...args], {
    encoding: "utf8",
  }).trim();
const read = (p) => readFileSync(p, "utf8");
const hash = (s) => createHash("sha256").update(s).digest("hex");
const cli = process.argv.slice(2);
const previous =
  cli[0] === "--recheck" ? JSON.parse(read(cli.splice(0, 2)[1])) : null;
const bank = corpus(),
  names = Object.keys(oracle("UTC")(bank[0]));
const reference = Object.fromEntries(
  zones.map((z) => [z, bank.map(oracle(z))]),
);
function inventory(dir) {
  assert.equal(git(dir, "rev-parse", "--show-toplevel"), dir);
  assert.equal(
    git(dir, "status", "--porcelain", "--untracked-files=normal"),
    "",
    "Use a clean checkout",
  );
  const tracked = git(dir, "ls-files", "-z").split("\0").filter(Boolean);
  const info = JSON.parse(read(join(dir, "package.json")));
  const primary = [info.main, info.module, "index.js", "src/index.js"]
    .filter(Boolean)
    .map((x) => x.replace(/^\.\//, ""))
    .find((x) => tracked.includes(x));
  const entries = primary
    ? [primary]
    : tracked
        .filter((f) => /^src\/[^/]*format[^/]*\.[cm]?js$/i.test(f))
        .slice(0, 8);
  assert.ok(entries.length, "No tracked package entry or formatter source");
  for (const entry of entries)
    assert.equal(realpathSync(join(dir, entry)), join(dir, entry));
  return { name: info.name, revision: git(dir, "rev-parse", "HEAD"), entries };
}
function worker(dir, meta, zone, directives = names) {
  const script = join(root, "lib/format-worker.mjs");
  const paths = [script, dir, join(dirname(dir), "node_modules")].filter(
    existsSync,
  );
  const args = [
    process.execPath,
    "--permission",
    "--disable-warning=ExperimentalWarning",
    ...paths.map((p) => "--allow-fs-read=" + p),
    "--max-old-space-size=128",
    script,
  ];
  if (process.platform === "darwin")
    args.unshift(
      "/usr/bin/sandbox-exec",
      "-p",
      "(version 1)(allow default)(deny network*)(deny file-write*)(deny process-fork)",
    );
  const response = execFileSync(args[0], args.slice(1), {
    encoding: "utf8",
    cwd: dir,
    env: { TZ: zone, LANG: "en_US.UTF-8" },
    timeout: 18000,
    maxBuffer: 16000000,
    input: JSON.stringify({
      entries: meta.entries.map((f) => join(dir, f)),
      instants: bank,
      directives,
      controls,
    }),
  });
  return JSON.parse(response);
}
const key = (r) => JSON.stringify([r.entry, r.label, r.signature]);
async function discover(dir) {
  const batches = new Map(),
    modes = new Map();
  const report = {
    started: new Date().toISOString(),
    engine: existsSync(join(root, ".git")) ? git(root, "rev-parse", "HEAD") : "source archive",
    corpus: hash(JSON.stringify(bank)),
    instants: bank.length,
    zones,
    steps: [],
    cases: [],
    errors: [],
  };
  mkdirSync(join(root, "runs"), { recursive: true });
  const out = mkdtempSync(join(root, "runs", "discovery-"));
  const save = () =>
    writeFileSync(
      join(out, "results.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
  const record = (step, status) => {
    report.steps.push({ step, status, time: new Date().toISOString() });
    save();
  };
  await pipeline(
    "discover-calendar",
    {
      inventory() {
        report.target = inventory(dir);
        report.probeHashes = Object.fromEntries(
          [
            "discover.mjs",
            "lib/calendar.mjs",
            "lib/format-worker.mjs",
            "lib/detection.mjs",
            "lib/dates.mjs",
            "lib/workflow.mjs",
          ].map((p) => [p, hash(read(join(root, p)))]),
        );
        report.target.hashes = report.target.entries.map((file) =>
          hash(read(join(dir, file))),
        );
        console.log(
          "NightGuard",
          report.target.name,
          report.target.revision,
          "→",
          relative(root, out),
        );
        return report.target;
      },
      calibrate() {
        const observed = new Map();
        for (const zone of zones) {
          const batch = worker(dir, report.target, zone);
          batches.set(zone, batch);
          for (const r of batch.results) {
            const list = observed.get(key(r)) || [];
            list.push({ zone, clock: r.clock });
            observed.set(key(r), list);
          }
        }
        for (const [k, list] of observed) {
          const mode =
            list.length === zones.length
              ? calibrate(JSON.parse(k)[1], list)
              : null;
          modes.set(k, mode);
          if (!mode)
            report.errors.push({ code: "AMBIGUOUS_CLOCK_OR_MISSING_API" });
        }
        return { interfaces: modes.size };
      },
      discover() {
        for (const zone of zones) {
          const { results, errors } = batches.get(zone);
          for (const err of errors)
            report.errors.push({ zone, code: err.code });
          for (const r of results) {
            r.mode = modes.get(key(r));
            if (!r.mode) continue;
            assert.equal(r.rows.length, bank.length);
            const expected = reference[r.mode === "UTC" ? "UTC" : zone];
            const row = {
              entry: relative(dir, r.entry),
              api: r.label,
              signature: r.signature,
              mode: r.mode,
              zone,
              fields: r.supported,
              checks: 0,
              invalid: 0,
              differences: 0,
              failures: {},
            };
            r.rows.forEach((values, i) => {
              if (!values || values.length !== r.supported.length) {
                row.invalid++;
                return;
              }
              values.forEach((value, j) => {
                row.checks++;
                const k = r.supported[j],
                  wanted = expected[i][k];
                if (wanted === value) return;
                row.differences++;
                const hit = (row.failures[k] ??= { count: 0, examples: [] });
                hit.count++;
                if (hit.examples.length < 3)
                  hit.examples.push({
                    iso: bank[i].toISOString(),
                    wanted,
                    value,
                  });
              });
            });
            report.cases.push(row);
          }
        }
        return { batches: report.cases.length };
      },
      isolate() {
        const suspects = new Map(),
          isolated = [];
        for (const row of report.cases) {
          for (const field of Object.keys(row.failures)) {
            const k = JSON.stringify([
              row.entry,
              row.api,
              row.signature,
              field,
            ]);
            suspects.set(k, {
              entry: row.entry,
              api: row.api,
              signature: row.signature,
              field,
            });
          }
        }
        if (previous) {
          assert.equal(report.corpus, previous.corpus);
          assert.equal(report.target.name, previous.target.name);
          report.recheckOf = previous.target.revision;
          for (const { entry, api, signature, field } of previous.findings) {
            assert.ok(names.includes(field));
            const k = JSON.stringify([entry, api, signature, field]);
            suspects.set(k, { entry, api, signature, field });
          }
        }
        report.findings = [];
        for (const s of [...suspects.values()].slice(0, 8)) {
          const filtered = report.cases.filter(
            (r) =>
              r.api === s.api &&
              r.entry === s.entry &&
              r.signature === s.signature,
          );
          assert.equal(filtered.length, zones.length);
          const finding = {
            ...s,
            mode: filtered[0].mode,
            possibleLines: sites(read(join(dir, s.entry)), s.field),
            checks: 0,
            disagreements: 0,
            byZone: {},
          };
          for (const row of filtered) {
            const { results } = worker(dir, report.target, row.zone, [s.field]);
            const test = results.find(
              (r) =>
                r.label === s.api &&
                r.signature === s.signature &&
                relative(dir, r.entry) === s.entry,
            );
            assert.deepEqual(test.supported, [s.field]);
            assert.equal(test.rows.length, bank.length);
            const expected = reference[row.mode === "UTC" ? "UTC" : row.zone];
            const values = test.rows.map((x) => {
              assert.equal(x?.length, 1);
              return x[0];
            });
            let n = 0;
            values.forEach((actual, i) => {
              finding.checks++;
              const wanted = expected[i][s.field];
              if (actual !== wanted) {
                n++;
                finding.disagreements++;
                if (!finding.example) {
                  finding.example = {
                    zone: row.zone,
                    iso: bank[i].toISOString(),
                    wanted,
                    actual,
                  };
                  const j = bank.findIndex((b) => +b === +bank[i] - 86400000);
                  if (j >= 0)
                    finding.previousDay = {
                      iso: bank[j].toISOString(),
                      wanted: expected[j][s.field],
                      actual: values[j],
                    };
                }
              }
            });
            finding.byZone[row.zone] = n;
            isolated.push({ ...s, zone: row.zone, values });
            if (n !== (row.failures[s.field]?.count || 0))
              report.errors.push({ code: "UNSTABLE_COMBINED_FORMAT" });
          }
          report.findings.push(finding);
        }
        if (suspects.size > 8)
          report.errors.push({ code: "EXCESS_DIFFERENCES" });
        if (isolated.length)
          writeFileSync(
            join(out, "isolated.json"),
            JSON.stringify({ instants: bank, isolated }),
          );
        return { verified: report.findings.length };
      },
      check() {
        const again = inventory(dir);
        again.hashes = again.entries.map((file) => hash(read(join(dir, file))));
        assert.deepEqual(again, report.target);
        const sums = {};
        for (const r of report.cases)
          for (const [k, x] of Object.entries(r.failures)) {
            const key = r.api + " %" + k;
            const item = (sums[key] ??= {
              n: 0,
              first: x.examples[0],
              zone: r.zone,
            });
            item.n += x.count;
          }
        report.summary = sums;
        report.status =
          report.errors.length ||
          !report.cases.length ||
          report.cases.some((c) => c.invalid)
            ? "INCOMPLETE"
            : Object.keys(sums).length
              ? "REVIEW"
              : "NO DIFFERENCES IN TESTED FIELDS";
        console.log(
          report.status,
          report.cases.length,
          "batches",
          report.errors.slice(0, 1),
        );
        for (const hit of report.findings)
          console.log(
            hit.api,
            "%" + hit.field,
            hit.disagreements + "/" + hit.checks,
            hit.example ?? "no remaining mismatches",
            hit.entry,
            hit.possibleLines,
          );
        return { status: report.status };
      },
    },
    record,
  );
  save();
}
assert.ok(
  cli.length,
  "Usage: node discover.mjs [--recheck REPORT] REPOSITORY ...",
);
for (const dir of cli) {
  const repo = realpathSync(resolve(dir));
  assert.ok(existsSync(join(repo, ".git")), "Expected a local Git checkout");
  await discover(repo);
}
