# NightGuard

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=ranjeetds_NightGuard&metric=alert_status)](https://sonarcloud.io/project/overview?id=ranjeetds_NightGuard)
[![NightGuard tests](https://github.com/ranjeetds/NightGuard/actions/workflows/test.yml/badge.svg)](https://github.com/ranjeetds/NightGuard/actions/workflows/test.yml)

Reproduce a timezone-sensitive billing failure, isolate the change and test it before a human reviews it. The sample bills on UTC calendar days. A local date getter can silently bill the previous or next day.

Built for [Night Shift](https://wemakedevs.org/hackathons/nightshift). Tirion generated the live workflow and recovery tests. Omega coordinates two Codex agents. One investigates the failure and the other picks independent boundary cases. NightGuard runs those checks against an isolated candidate before recommending it.

## Discover formatter errors from a checkout

The discovery command [found an unfixed UTC day-of-year error](examples/discovery/README.md) in strftime 0.10.3. March 10 and 11, 2024 both returned day 70 on a Los Angeles host. The fix in [upstream PR #92](https://github.com/samsonjs/strftime/pull/92) reduced the discrepancy count from 2,926 to zero in 20,468 UTC day checks on the submitted revision. [Inspect the evidence](examples/discovery/) or run the independent check below.

```sh
npm ci --ignore-scripts
python3 examples/discovery/verify.py
node discover.mjs /path/to/trusted/formatter-checkout
bash examples/discovery/reproduce.sh
```

Give discovery one or more clean Git checkouts. It probes common strftime-style JavaScript APIs and records the package revision, source hashes, clock calibration, zone results and isolated failures in runs/. Omega coordinates discovery and verification. No model credentials, per-project adapter, file name, target line or preselected directive are required. The script never applies a fix.

This mode imports target JavaScript. Use reviewed projects in an isolated environment. Each zone gets a separate process, a limited environment, a timeout and Node file permissions. The macOS runner also restricts network access, subprocesses and file writes. These limits do not make arbitrary code safe. A result covers only the supported directives and instants examined. An incomplete scan or an ambiguous clock needs review. The original static audit below remains available for private code that should never be executed.

## Run locally

Use Node 22 on macOS or Linux. Run these commands from this directory.

```sh
npm ci
npm test
node guard.mjs first
cat runs/first/morning.md
diff -u sample/billing.mjs runs/first/billing.mjs
```

A diff exit status of 1 means the candidate changed. The original stays in sample/. No keys or external model calls are needed.

## Audit a UTC contract in a real repository

NightGuard can also check one date projection against timestamps from a service you maintain. Use a tracked JavaScript module with a direct call such as `new Date(iso).getMonth()`. Confirm first that the business rule really uses UTC. Local calendar contracts should stay local.

Run from this checkout with Git, POSIX diff, a configured Tirion CLI and a public SonarQube Cloud project. The clean source file must match HEAD and SonarQube must have passed that revision on the default branch.

```sh
node audit.mjs examples/ledger.mjs 3 examples/periods.txt ranjeetds_NightGuard --utc
# Your own project, with an explicit set of deployment zones
node audit.mjs ../service/ledger.mjs 42 ../timestamps.txt YOUR_SONAR_KEY --utc UTC Asia/Kolkata America/New_York
```

Supply one UTC timestamp per line, such as `2026-03-01T00:15:00Z`, optionally with three millisecond digits. Limit the file to 10,000 rows and select up to 32 zones. Strip all identifiers. Use day-of-month, zero-based month or full-year getters. Other expressions require manual inspection.

1. Omega parses the selected expression with Acorn. It models the local calendar using the Node runtime's time zone data. It never imports your application.
2. When drift is reproducible, Omega checks the SonarQube analysis ID and revision. A missing, stale or failed scan stops the workflow before a model call.
3. Tirion receives only a generic getter expression as the prompt. The timestamp file stays local. Tirion selects a replacement and the runner accepts only the matching UTC getter.
4. The runner compares each UTC result with the ISO date and creates a local patch only after all comparisons pass. Review `morning.md`, `audit.json` and `candidate.patch` in the printed run folder. The diff can include private source context. Keep it local.

For the six sample timestamps, the day-of-month audit found 12 mismatches in 36 zone comparisons. The proposed change reduced that to zero. A single timestamp may fail in several zones. This measures calendar projections, not the full application or customer impact.

### Verify changes before merging

Run `git apply --check /absolute/path/to/candidate.patch` from the target repository. Inspect the patch, test the actual application and submit it on a branch. The earlier base scan cannot certify a candidate. For NightGuard itself, check out the pull request head and run `node check-head.mjs` with GitHub CLI signed in. Omega requires successful GitHub Actions and SonarQube checks from the expected apps on that exact commit. A stale or missing check exits with an error. This command never merges or changes branch protection.

## Demonstrate recovery

Choose a fresh name for each experiment. The first command intentionally terminates its own Node process with SIGKILL after Omega saves the failing baseline.

```sh
node guard.mjs outage --crash
node guard.mjs outage
cat runs/outage/events.jsonl
```

Expect three baseline rows, then three verification rows. Restarting a completed run only prints the report. Use one process per run name. A crash inside a tool can repeat that unfinished tool and its log entries. The checkpoint covers step boundaries.

## Live shift (separate from `npm test` and `guard.mjs`)

Use a current Codex CLI on PATH with an **existing ChatGPT login**. Check `codex login status` for `Logged in using ChatGPT`. No API keys, dotenv loader or paid API fallback. See `.env.example` for the optional login location. Live commands consume ChatGPT plan usage; `npm test` substitutes offline responses, including for the mid-batch SIGKILL test.

```sh
node shift.mjs quickcheck --smoke   # one live batch, not a six-hour result
node shift.mjs overnight       # full live shift
```

Run one process per fresh name. Repeat the same command to resume. The 13 deadlines are anchored to the saved start (0, 30, …, 360 minutes); missed batches run in order without resetting the clock. Final verification replays the candidate after the last batch. Each batch reserves up to two attempts per agent, including interrupted calls (52 total, four for smoke). A completed run only returns its report.

The two Omega agent steps use ephemeral, read-only Codex with bounded stdin and separate last-message files. The investigator sees actual assertions; the verifier independently picks offsets around previously unseen leap, month and New York DST boundaries. Only the exact UTC fixture and a fixed getter substitution are executable. Unsupported contracts, abstentions, exhausted attempts or failed checks block recommendation.

Under `runs/<name>/`, inspect `shift.json` for deadlines, budget, decisions and evidence, `events.jsonl` for progress and `morning.md` for elapsed wall time and the review diff when verified. The sample is never patched.

## Review a completed shift

Run `node handoff.mjs quickcheck` after the live smoke example, or replace `quickcheck` with a completed shift name. This optional command requires a Git checkout, network access to SonarQube Cloud and an authenticated Tirion CLI. It makes a model request through Tirion. The separate Omega workflow checks saved assertions, verifies the SonarQube analysis against the local HEAD and requests a read-only review of the isolated candidate. A missing or stale gate blocks review. Inspect `runs/<name>/handoff.json`. The gate covers main, not the unmerged candidate. No merge is performed.

Tirion built the live shift and its initial tests. Codex provided the model for Tirion and the runtime agents, and assisted with the initial prototype, integration, handoff, testing, CI and documentation.

## Inspect a recorded review

[Audit log](examples/evidence/audit.json) · [Per-zone results](examples/evidence/morning.md) · [Proposed diff](examples/evidence/candidate.patch) · [Recovery handoff](examples/evidence/recovery-review.json)

These are two separate live demonstrations using the public billing sample at commit `3dcedc4`. The audit used the six rows in `examples/periods.txt` against `sample/billing.mjs` line 3. The recovery handoff used a single interrupted smoke run. Neither log represents the six-hour shift.

The audit and handoff assume Git and diff in `/usr/bin`. They locate Tirion and GitHub CLI in standard system, Homebrew or user-local bin directories and reject group-writable or world-writable binaries. Keep the run directory private. A failed workflow leaves a HOLD result. Inspect the last started step, resolve it, then rerun the command.
