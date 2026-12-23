# NightGuard · Verify the demo

At 00:15 UTC on March 1, a server in Los Angeles still reads February 28. NightGuard checks the billing contract, tests a candidate and leaves the decision to a person.

[Morning report](https://ranjeetds.github.io/NightGuard/) · [SonarQube recovery](https://ranjeetds.github.io/NightGuard/recovery.html) · [Main quality gate](https://sonarcloud.io/dashboard?id=ranjeetds_NightGuard&branch=main)

**Reproduce the demo.** Use Node 22, npm and Git. Start in a new directory with network access for cloning and installation. The commands pin the [tested code](https://github.com/ranjeetds/NightGuard/commit/3e4e9e99d5215f4501d678135e4668edde4864a6). The restart test stops only its own test process. The reply-loss test runs offline on recorded data. The three checks use no model calls or GitHub writes.

```sh
git clone https://github.com/ranjeetds/NightGuard.git nightguard-review
cd nightguard-review
git switch --detach 3e4e9e99d5215f4501d678135e4668edde4864a6
npm ci --ignore-scripts --no-fund --no-audit
node --test --test-name-pattern='SIGKILL during verifier' shift.test.mjs
node examples/receipt/receipt.mjs
node --test --test-name-pattern='PR 8 recorded evidence' gate-recovery.test.mjs
```


## 0:48 · Interrupt the verifier

The demo animates a recorded event stream at its original speed. This separate smoke run used live agents. Below are selected entries with elapsed seconds. The same command and run ID appear twice.

```text
 0.000  $ node shift.mjs reel --smoke
 8.295  saved        /  getUTCDate
 8.296  verifier      /  attempt 1
 9.264  process exited -9
10.969  $ node shift.mjs reel --smoke
12.318  restored     /  getUTCDate
12.318  verifier      /  attempt 2
19.881  Final checks passed: 10/10
19.881  investigator 1  / verifier 2
```

The [checkpoint loop](https://github.com/ranjeetds/NightGuard/blob/fb8e5cfc0a81ace95669114d728d349015202578/shift.mjs#L167-L193) saves attempts before a call and skips completed roles. The interrupted call still counts. The [automated restart test](https://github.com/ranjeetds/NightGuard/blob/fb8e5cfc0a81ace95669114d728d349015202578/shift.test.mjs#L54-L76) uses stand-in replies and sends SIGKILL only to its test child.

## 1:12 · Trace Tirion’s work

These five lines are excerpts from the build log. An omitted patch attempt hit a stale-file conflict. Tirion subsequently applied an edit. The last line records a command invocation. The results from a fresh checkout appear below.

```text
tool: write_file, NightGuard/shift.mjs
tool: apply_patch, NightGuard/shift.mjs
tool: write_file, NightGuard/shift.test.mjs
tool: apply_patch, NightGuard/README.md
tool: shell, npm test
```

See the [Omega agents](https://github.com/ranjeetds/NightGuard/blob/fb8e5cfc0a81ace95669114d728d349015202578/shift.mjs#L46-L70) and [original commit](https://github.com/ranjeetds/NightGuard/commit/fb8e5cfc0a81ace95669114d728d349015202578). The saved workflow source and the workflow used for the overnight run match that commit byte for byte. Codex assisted with integration, tests and documentation and powered the runtime agents.

### Replay the count

In a separate, recorded session, Tirion wrote [receipt.mjs](examples/receipt/receipt.mjs) and ran it against the crash recording. The [reduced input](examples/receipt/reel.json) keeps only the attempt counts and expected and observed numbers. Running the unchanged script on this input produced the same output.

| Elapsed | Recorded operation |
| --- | --- |
| 8.01 s | Read the saved smoke result |
| 14.57 s | Wrote `receipt.mjs` |
| 14.69 s | Ran `node receipt.mjs` |

```text
investigator attempts: 1
verifier attempts: 2
Retries: 1
Passing final assertions: 10/10
```

## 1:24 · Follow a proposed change

Omega found 11 wrong months on a sample ledger. Tirion proposed a UTC getter. All 36 comparisons passed and NightGuard opened [PR #3](https://github.com/ranjeetds/NightGuard/pull/3). Its [recorded review](examples/repair/review.json) links the draft and required checks.

## 1:34 · Reproduce the formatter fix

In a fresh [NightGuard checkout](https://github.com/ranjeetds/NightGuard/tree/1aa70330a57e80c73602caaa5a3f8d0de62b2aca) with Node 22, Python 3, Git and network access, run the following commands. They require no model credentials.

```sh
npm ci --ignore-scripts --no-audit --no-fund
node --test --test-name-pattern='SIGKILL during verifier' shift.test.mjs
node --test --test-concurrency=1 ./*.test.mjs
python3 examples/discovery/verify.py
node formatter-repair.mjs --verify
```

The clean run passed the restart test and all 43 tests. Independent counting found 2,926 wrong dates before the fix and zero afterward in 20,468 comparisons. The pinned replay returned `VERIFIED`. [Upstream PR #92](https://github.com/samsonjs/strftime/pull/92) is a separate contribution awaiting maintainer review.

## 2:10 · Follow the quality gate

[PR #5](https://github.com/ranjeetds/NightGuard/pull/5) exposed a real implicit sort. We deliberately restored that warning on [draft #8](https://github.com/ranjeetds/NightGuard/pull/8). Omega matched the live SonarQube finding, checked Tirion’s proposed comparator and pushed [one line](https://github.com/ranjeetds/NightGuard/commit/9acaa9097bbadc7cba0d2dfc8f4cc903cb6dd5b1). The [114-second timeline](https://ranjeetds.github.io/NightGuard/recovery.html) includes both checks on the corrected revision. REVIEW left the draft open. Only one specific validator correction is eligible.

### What if GitHub accepts a commit and the reply disappears?

This is a **separate fault simulation**. The original #8 run received its response. The [offline test](gate-recovery.test.mjs) replays [the recorded checks, finding and comparator](docs/gate.json) and [the signed commit metadata and file contents](examples/formatter/acknowledgement.json). The test double advances the draft and drops the reply. Omega reads back the single matching edit and verifies both checks. The test requires exactly one simulated Tirion request and one simulated write.

Run `node --test gate-recovery.test.mjs` to include a fresh watcher restart, an unchanged head, changed code and a failed second check. Only a verified correction reaches REVIEW. No automatic merge occurs.

## 2:38 · Read the morning report

In the [morning report](https://ranjeetds.github.io/NightGuard/), expand Los Angeles to see how March 1 became February 28. The [original log](runs/2026-12-22/events.jsonl) covers 13 scheduled batches over 6 hours and 15.445 seconds with 26 calls reserved and zero retries. The crash test at 0:48 was a separate run.

[Verify every day number offline](runs/2026-12-22/) with Python. There were 13 errors in 52 baseline observations. The candidate passed 65 probes and 26 UTC controls. The [two review summaries](runs/2026-12-22/reviews.json) explain the different base commits in the video and on the dashboard. Both left the billing decision with a human.
