# What changed after the first strftime patch

On December 22, 2026, we marked [samsonjs/strftime PR #92](https://github.com/samsonjs/strftime/pull/92) ready for review. The [original evidence](https://github.com/ranjeetds/NightGuard/tree/9876fa99cdb4d358636bcbf2128095bd2c7f707c/examples/discovery) records the draft at `5d35d58`. The [follow-up commit](https://github.com/ranjeetds/strftime/commit/56ee9d5a2ec7ae600ee255e0db35e247921a7098) changes only the Vancouver test. It checks the whole local timestamp, the Pacific daylight spelling used by the host and the exact GMT string. [Issue #85](https://github.com/samsonjs/strftime/issues/85) documents the two spellings. A separate control rejected an Eastern time zone name.

- [GitHub snapshot](pull-request.json) records the open PR and the tested commit.
- [Local make test logs](upstream-tests.txt) show both upstream suites passing on Node 20.17.0, 22.23.1 and 24.13.0.
- [NightGuard recheck](new-head.json) covers 1,462 instants across 14 host zones. All 20,468 UTC day numbers matched. The raw output was byte-identical to [the Python-verified candidate output](https://github.com/ranjeetds/NightGuard/blob/9876fa99cdb4d358636bcbf2128095bd2c7f707c/examples/discovery/raw-after.json), SHA-256 `10a1fd4ac88e44f08637ac3538a7b70c046500b685586080a34f5e359951d94d`.

## Reproduce the check

Run from NightGuard at `9876fa9` on macOS with Node 22 and the dependencies installed. Review the checkout first. These commands execute the upstream tests and import the formatter.

```sh
set -eu
work=$(mktemp -d)
git clone https://github.com/ranjeetds/strftime.git "$work/strftime"
git -C "$work/strftime" checkout --detach 56ee9d5a2ec7ae600ee255e0db35e247921a7098
make -C "$work/strftime" test
python3 examples/discovery/verify.py
node discover.mjs --recheck examples/discovery/before.json "$work/strftime"
```

Compare `isolated.json` in the new run directory with `examples/discovery/raw-after.json` using `cmp`. Exit code zero means every byte matched. This tests the reported UTC day field over the selected dates.

## Separate gate replay for NightGuard

[Recorded check results](../gate-replay.json) come from replaying the published Omega workflow against the GitHub checks on two revisions of [NightGuard PR #2](https://github.com/ranjeetds/NightGuard/pull/2).

| Revision | Tests | SonarQube | Omega |
| --- | --- | --- | --- |
| [87e1d78](https://github.com/ranjeetds/NightGuard/commit/87e1d78d039abd4038d5f45b92ec33a2182b170f) | Passed | Failed | Held for review |
| [c4682db](https://github.com/ranjeetds/NightGuard/commit/c4682db21bc7ea55dd75ac227e6fe2cab0bcc5b2) | Passed | Passed | Checks passed |

The replay used `check-head.mjs` at `9876fa9` with each revision checked out in a separate working directory from the running shift. It queried the results for each commit. GitHub merge permissions remained unchanged. The gate covers NightGuard. Upstream strftime has its own tests. Both exercises were separate from the scheduled overnight run.
