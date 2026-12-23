# NightGuard

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=ranjeetds_NightGuard&metric=alert_status)](https://sonarcloud.io/project/overview?id=ranjeetds_NightGuard)
[![NightGuard tests](https://github.com/ranjeetds/NightGuard/actions/workflows/test.yml/badge.svg)](https://github.com/ranjeetds/NightGuard/actions/workflows/test.yml)

Reproduce a timezone-sensitive billing failure, isolate the change and test it before a human reviews it. The sample bills on UTC calendar days. A local date getter can silently bill the previous or next day.

Built for [Night Shift](https://wemakedevs.org/hackathons/nightshift). Tirion generated the live workflow and recovery tests. Omega coordinates two Codex agents. One investigates the failure and the other picks independent boundary cases. NightGuard runs those checks against an isolated candidate before recommending it.

**[Judge verification guide](JUDGES.md)** · Trace Tirion’s build, reproduce the restart and test a lost GitHub response.

## Explore the morning report

[Open the dashboard](https://ranjeetds.github.io/NightGuard/) · [Inspect gate recovery](https://ranjeetds.github.io/NightGuard/recovery.html) · [Recorded checks and diff](docs/gate.json)

**13 zones in 6h 00m 15s.** The sample returned 13 incorrect invoice dates. All 91 final comparisons passed on the isolated UTC candidate. Tirion left a human decision on the billing calendar. [Read the original log](runs/2026-12-22/events.jsonl) or [verify the results offline](runs/2026-12-22/).

The first screenshot shows the ninth checkpoint during the run. The dashboard now includes every batch.

| [Morning report](https://ranjeetds.github.io/NightGuard/) | [SonarQube recovery](https://ranjeetds.github.io/NightGuard/recovery.html) |
| --- | --- |
| [![Sample invoice shifting from February 28 to March 1 and the nine-zone checkpoint](docs/images/morning.png)](docs/images/morning.png) | [![Actual failed and corrected revisions on PR 8 with the workflow timeline](docs/images/recovery.png)](docs/images/recovery.png) |

## Verify the repair and crash recovery

On a Los Angeles host, strftime 0.10.3 returned UTC day **070** for both March 10 and March 11. NightGuard found the mismatch while scanning three libraries. In [NightGuard PR #5](https://github.com/ranjeetds/NightGuard/pull/5), Omega reproduced it in a fresh clone of a pinned fork. Tirion supplied a calendar calculation. NightGuard validated the expressions, patched the temporary copy and reran the same 20,468 checks across 14 time zones. **2,926 wrong results fell to zero.** All 70 additional boundary checks and both project suites passed.

| NightGuard revision | What happened |
| --- | --- |
| [8495acc](examples/formatter/first-run.json) | Omega returned **HOLD**. The [CI replay passed](https://github.com/ranjeetds/NightGuard/actions/runs/51110766175), but SonarQube flagged an implicit sort in NightGuard’s validator. |
| [1f3ccd4](https://github.com/ranjeetds/NightGuard/compare/8495acc998792b38f62b8c753d8b233f595da371...1f3ccd442b0aae03992a0ba2a0c34f7c96787be1) | In a separate run, Omega asked Tirion for [an explicit comparator](examples/formatter/gate-fix.json). The formatter patch stayed unchanged. Omega returned **REVIEW** after the replay and both required checks passed. |
| [390930e](https://github.com/ranjeetds/NightGuard/commit/390930ed388617422b585d1e5450fa82bbac1a6f) | We reviewed and merged the integration. [CI](https://github.com/ranjeetds/NightGuard/actions/runs/51112649468) and SonarQube passed on this main commit. |

The gate covers NightGuard. The [upstream contribution](https://github.com/samsonjs/strftime/pull/92) is a separate change. See the [pinned source and replay instructions](examples/formatter/) and [candidate patch](examples/formatter/candidate.patch).

From a clean checkout with Node 22, Git and Python 3, run the following commands. Package installation and the formatter replay need network access. No model credentials are required.

```sh
npm ci --ignore-scripts
node --test --test-name-pattern='SIGKILL during verifier' shift.test.mjs
python3 examples/discovery/verify.py
node formatter-repair.mjs --verify
```

The recovery test uses stand-in model responses and kills only its own child process. It checks that the saved diagnosis and deadline survive and that only the interrupted verifier retries. The Python check independently counts the recorded day numbers. The formatter replay uses Tirion’s saved expressions and should end with `result VERIFIED`. The [live shift](#live-shift-separate-from-npm-test-and-guardmjs) runs separately.

## Recover from a failed SonarQube check

**Live test on [draft PR #8](https://github.com/ranjeetds/NightGuard/pull/8).** We deliberately restored the S2871 warning from #5 on an isolated branch and added tests for missing and reordered keys. Both CI jobs passed while SonarQube failed. Omega matched the finding, asked Tirion for the comparator and applied [one conditional commit](https://github.com/ranjeetds/NightGuard/commit/9acaa9097bbadc7cba0d2dfc8f4cc903cb6dd5b1). Both required checks passed on the corrected revision. The workflow returned **REVIEW** in 114 seconds, including CI wait time. The validator matched the base again, all 44 tests passed on the draft and the date patch stayed unchanged. The test did not merge the draft.

In [PR #5](https://github.com/ranjeetds/NightGuard/pull/5), CI passed and SonarQube failed. That correction took a separate run. The formatter publisher now routes a draft through an Omega recovery workflow automatically. For an existing NightGuard draft you can start the same watcher explicitly.

- `node recover-gate.mjs --replay` reads the original GitHub checks and annotation, verifies the [saved SonarQube issue](examples/formatter/sonar-finding.json) and asks Tirion for a fresh edit. It compares parsed code with the reviewed commit and checks the formatter patch byte for byte. [Recorded replay](examples/formatter/gate-replay.json). This command makes no remote changes.
- `node recover-gate.mjs --watch PR_NUMBER FULL_HEAD_SHA` can write one correction to an open, owner-authored `codex/utc-*` draft in this repository. Use the full 40-character SHA from GitHub. Both commands need a configured Tirion CLI and signed-in GitHub CLI. The watcher needs write access.

A green draft skips Tirion. A failing draft is eligible only when all required test runs pass and the SonarQube app reports one matching open S2871 finding. The only edit allowed is an explicit ascending comparator for a simple `Object.keys` sort in a validator assertion with ordered lowercase ASCII keys under `lib/`. Omega checks the proposed expression, parses the changed module and checks key ordering without executing code from the branch. GitHub must still have the expected head when it accepts the commit. Both app-bound checks must pass on the new revision before **REVIEW**. Changed branches, unsupported findings, failed tests and a second failed gate stop the workflow at **HOLD**. Nothing merges automatically.

Inspect `review.json` in the printed run directory. A local reservation prevents a duplicate attempt on the same head. Before sending the one conditional commit, NightGuard also saves the draft number, base, branch, parent, finding and intended file fingerprint under `runs/`. Keep this private directory across restarts.

If the commit reply disappears, the watcher reads the draft up to three times. It requires a verified commit by the expected account, the exact parent and message, one modified line in one file, and the expected file contents. Both required checks must pass on that revision. An absent or conflicting edit stays on HOLD.

After a process interruption, repeat the original `--watch` command with the **original** head in the same checkout. A saved intent makes recovery read-only. It reconstructs the permitted edit from the parent and verifies the current head without another model call or mutation. If no matching commit can be proven, inspect the draft manually. Keep the reservation and intent in place. This protection covers the validator correction, not arbitrary tool calls or draft creation.

Run `node --test gate-recovery.test.mjs` to exercise the [recorded PR #8 replay](JUDGES.md), missing replies and restarts without network access.

## Morning report for a full shift

Use a **private copy** of the run in a separate clean checkout of current main. Keep the folder under `runs/`, for example `runs/night-copy/`. Copy only `shift.json`, `events.jsonl`, `original.mjs`, `billing.mjs` and the completed `morning.md`. Exclude model response files. Do not publish raw local reports without reviewing them.

- During the shift, `node handoff.mjs night-copy --preview` builds a local `progress.html` from a consistent snapshot without calling a model.
- After completion, `node handoff.mjs night-copy --final` reserves one review and checks the 13 deadlines, elapsed event span, call accounting, agent selections and all UTC comparisons against the recorded data. It supports five-probe and eight-probe batches and independently checks the UTC controls. The candidate must match the approved getter change against the committed sample. A fresh Node process for each host zone reruns the original and corrected modules against the recorded timestamps. Omega verifies the protected base and its SonarQube analysis before requesting a Tirion decision. A missing or stale gate blocks review.

Open `morning.html` in the copy and inspect `handoff.json`. The gate covers the base. The candidate stays local for a reviewer to confirm the billing contract. If a completed review stops unexpectedly, inspect the saved artifacts and the reservation before any retry. No run data is uploaded by the report generator.

## Follow a repair from failing example to checked PR

Midnight UTC on January 1 landed in December on a Los Angeles host. Omega reproduced **11 wrong months in 36 comparisons**, handed a failing observation to Tirion and tested its replacement on the actual ledger module. The candidate passed all 36 checks and a New Year regression test. Omega opened [draft PR #3](https://github.com/ranjeetds/NightGuard/pull/3), waited for the required scans on `f5bf0dd` and returned **REVIEW**. The ledger specifies UTC and zero-based months. PR #3 has since merged. Both live commands now verify the ledger and return **CLEAN** without a model call or a new PR.

[Run trace](examples/repair/review.json) · [Morning decision](examples/repair/morning.md) · [Resume trace](examples/repair/resume.json) · [Active main rules](https://github.com/ranjeetds/NightGuard/rules/30229514) · [Failed and corrected revisions](examples/repair/gate-replay.json)

This is a separate run on the monthly ledger example, independent of the overnight billing shift. The earlier [strftime fix and follow-up](examples/repair/upstream/) used a manually applied patch. The default publisher targets the monthly ledger. A [second live run](examples/repair/day.json) selected the billing module and reduced 12 incorrect day numbers to zero in local mode.

### Reproduce locally

After installing dependencies, run the offline ledger tests.

```sh
node --test repair.test.mjs
```

For a live repair, use a clean checkout with the latest main commit available, Git, an authenticated GitHub CLI and configured Tirion. Run from the repository root. On an unfixed module the first command makes a model call and reads public checks. It writes only local artifacts. Publishing requires repository write access and an explicit flag.

```sh
git fetch origin main
node repair.mjs --utc
node repair.mjs --utc --publish
```

- The runner reads the committed `examples/ledger.mjs` and six synthetic inputs from protected main. It rejects modules outside the single-function contract. It sends Tirion the expression and a numeric mismatch with its zone. Only the exact matching UTC expression can enter the isolated test directory.
- With publishing enabled, Omega creates a branch with the correction and regression test. It checks the parent and tree before opening a draft. It never force-pushes, approves or merges. The active ruleset requires both `offline` and `SonarCloud Code Analysis` from the expected apps. Unavailable, stale, pending or failed results cannot produce REVIEW.
- Inspect `review.json` and `morning.md` in the printed run directory. To retry after a saved edit, run `node repair.mjs --utc --publish --resume RUN` with its folder name, for example `repair-5zYPQZ` if that directory is present locally. This restores and revalidates the edit, retests it and reuses a matching branch and PR. Before a checkpoint exists an interrupted model call may repeat. A different base, conflicting branch or closed PR requires human review. Once the example is fixed, the live reproduction stops. The offline tests remain reproducible.

### Use a different module

From the root of a trusted GitHub checkout, use the absolute path to NightGuard’s runner and explicitly select the repository and module. The command reads the selected repository’s current main revision from local Git. Fetch it first. Worktree changes are ignored. This example keeps the output local.

```sh
node /path/to/NightGuard/repair.mjs --utc --target OWNER/REPO src/period.mjs
```

The module must be a tracked, regular UTF-8 `.mjs` file containing a single named function export taking `iso` and returning a direct day, month or year getter on `new Date(iso)`. For example, `export function year(iso) { return new Date(iso).getFullYear(); }`. Use this only where the business contract requires UTC. NightGuard checks the same six synthetic timestamps and six host zones, then generates a New Year regression test for the selected function.

The selected project must have protected `main` with strict, app-bound SonarCloud and `offline` checks and no bypass. Confirm your CI runs root `*.test.mjs` files. Add `--publish` only to open or reuse a draft in the named repository. For other projects use the local static audit below.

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

Tirion built the live shift, its initial tests and the initial repair contract. It supplied the correction in PR #3. Codex provided the model for Tirion and the runtime agents, and assisted with the initial prototype, integration, handoff, testing, CI and documentation. The demo uses Kokoro for synthesized narration.

## Inspect a recorded review

[Audit log](examples/evidence/audit.json) · [Per-zone results](examples/evidence/morning.md) · [Proposed diff](examples/evidence/candidate.patch) · [Recovery handoff](examples/evidence/recovery-review.json)

These are two separate live demonstrations using the public billing sample at commit `3dcedc4`. The audit used the six rows in `examples/periods.txt` against `sample/billing.mjs` line 3. The recovery handoff used a single interrupted smoke run. Neither log represents the six-hour shift.

The audit and handoff assume Git and diff in `/usr/bin`. They locate Tirion and GitHub CLI in standard system, Homebrew or user-local bin directories and reject group-writable or world-writable binaries. Keep the run directory private. A failed workflow leaves a HOLD result. Inspect the last started step, resolve it, then rerun the command.

## License and attribution

NightGuard was created by [Ranjeet Dhumal](https://github.com/ranjeetds) and is licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for attribution. When distributing a derivative work, retain applicable attribution as described in section 4 of the license.

Suggested credit for documentation and project pages is “Built with [NightGuard](https://github.com/ranjeetds/NightGuard) by Ranjeet Dhumal.”

The strftime.js excerpts in the example patches retain their [original MIT notice](examples/discovery/NOTICE).
