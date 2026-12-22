# NightGuard

[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=ranjeetds_NightGuard&metric=alert_status)](https://sonarcloud.io/project/overview?id=ranjeetds_NightGuard)
[![NightGuard tests](https://github.com/ranjeetds/NightGuard/actions/workflows/test.yml/badge.svg)](https://github.com/ranjeetds/NightGuard/actions/workflows/test.yml)

Reproduce a timezone-sensitive billing failure, isolate the change and test it before a human reviews it. The sample bills on UTC calendar days. A local date getter can silently bill the previous or next day.

Built for [Night Shift](https://wemakedevs.org/hackathons/nightshift). Tirion generated the live workflow and recovery tests. Omega coordinates two Codex agents. One investigates the failure and the other picks independent boundary cases. NightGuard runs those checks against an isolated candidate before recommending it.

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
