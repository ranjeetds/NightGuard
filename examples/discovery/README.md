# Two dates came back as day 70

NightGuard found a UTC day-of-year error in [samsonjs/strftime](https://github.com/samsonjs/strftime) while testing three JavaScript formatter libraries. The operator selected repositories. The scanner received their checkout paths and chose the package entry point, calling pattern, clock mode, directives, test inputs and example. It used no per-repository adapter or target line.

The first scan recorded the error before any repair or source localization. The [current source at the tested revision](https://github.com/samsonjs/strftime/blob/f2d5290d284379c5266543a1dc37ec5de6fd428c/strftime.js#L556-L560) and the file distributed in strftime 0.10.3 had identical SHA-256 hashes. We verified the default branch HEAD on December 22, 2026. This finding may have been observed by other developers. [Upstream PR #92](https://github.com/samsonjs/strftime/pull/92) proposes the fix with five regression assertions. We verified all 20,468 outputs again on [the exact PR commit](https://github.com/ranjeetds/strftime/commit/5d35d58e35e68d930c917ccec178887de47c560d). The saved report records the PR as a draft when opened.

## The smallest example

From a checkout of that library, run a direct call without NightGuard.

```sh
TZ=America/Los_Angeles node -e "const f=require('.').utc(); for (const d of ['10','11']) console.log(f('%j',new Date('2024-03-'+d+'T00:15:00Z')))"
```

| Instant | Expected UTC day | Original | Local patch |
| --- | ---: | ---: | ---: |
| March 10, 2024 at 00:15 UTC | 070 | 070 | 070 |
| March 11, 2024 at 00:15 UTC | 071 | 070 | 071 |

The [documented format](https://github.com/samsonjs/strftime/blob/f2d5290d284379c5266543a1dc37ec5de6fd428c/Readme.md#L130) starts at 001. March 11 is day 71 because January had 31 days and February had 29. The code divided the milliseconds since local January 1 by 86,400,000 and rounded up. Los Angeles had just lost an hour to daylight saving time. Two different UTC dates could therefore share a daily report key. This test establishes a formatting error. It measures no production losses.

## Run the evidence

Use Node 22.23.1, npm, Git, Bash and Python 3 on macOS. Run from the NightGuard root. No account, Tirion or live model call is needed.

```sh
python3 examples/discovery/verify.py
bash examples/discovery/reproduce.sh
```

The first command checks the saved outputs offline with Python's independent calendar implementation. It also verifies the six source files against the hashes recorded during discovery, local verification and the submitted PR recheck. The second fetches the pinned revision, runs the discovery CLI with only the checkout path, applies the reviewed patch in a second isolated clone, rechecks the reported directive and compares every observed value against the saved evidence. It uses temporary directories under runs/ and leaves them available for inspection. Review source code before running unfamiliar repositories.

## What the counts mean

The scanner generated 1,462 instants, at 00:15 and 23:45 UTC every day of 2024 and 2025. It ran in 14 host time zones. Among 20,468 isolated UTC %j calls, 2,926 differed across seven zones. The patch corrected every one in that matrix. The count excludes the extra midnight controls. January 1 at exactly midnight returned 000 on the original in UTC and Los Angeles. The patch returned 001.

The fix was tested on a separate checkout. Tirion proposed counting calendar dates using UTC midnights. We reviewed and applied its arithmetic by hand. The automated finding predates that prompt. The original Amsterdam test suite passed on both versions. In Vancouver the upstream %c assertion expects “Pacific Daylight Saving Time” while this Node runtime returns “Pacific Daylight Time”. That unrelated failure stopped the suite before and after the patch. This is not an all-tests-passing upstream claim. NightGuard’s SonarQube gate applies to NightGuard. The upstream project has its own tests.

## Evidence map

| Files | Contents |
| --- | --- |
| [first-pass.json](first-pass.json) | Initial detection before calibration improvements, code localization and repair |
| [before.json](before.json), [scan.txt](scan.txt) | Final automatic finding and condensed terminal output |
| [after.json](after.json), [recheck.txt](recheck.txt) | Same isolated field on a locally committed copy |
| [raw-before.json](raw-before.json), [raw-after.json](raw-after.json) | Full time series for each zone |
| [independent.json](independent.json) | Direct calls, source hashes, upstream suite results and extra controls |
| [review.json](review.json), [calendar.patch](calendar.patch) | Tirion diagnosis excerpt and the reviewed change. The raw prompt and local session details are omitted. |
| [pull-request.json](pull-request.json), [submitted.json](submitted.json) | PR metadata and a fresh recheck of the submitted revision. Its formatter hash and all isolated values matched the local candidate. |
| [d3.json](d3.json), [strtime.json](strtime.json) | Other formatter scans. No differences for the tested fields after clock calibration. |

The recorded engine IDs refer to local development revisions before publication. The reports include content hashes so the probes and target files can be compared across checkouts.

The comparison repositories were [d3/d3-time-format](https://github.com/d3/d3-time-format/tree/1dbd1e14ea558a9b2301b0de47e412590920c48f) with d3-time 3.1.0 and [pineapplemachine/strtime-js](https://github.com/pineapplemachine/strtime-js/tree/d07cb0a28726aa5246259832248220041367e670). A preliminary assumption that an unnamed clock was local flagged the latter's UTC default. The final scanner calibrates clock behavior using separate control dates and holds ambiguous cases for review. It confirmed the same strftime finding. These focused probes cannot establish general correctness or prevalence.
