# A live repair on strftime

This run starts from [the public fork](https://github.com/ranjeetds/strftime/commit/ee2995cbc65bc5876aa5ab73830e3c1c3942f423). Its formatter matches [upstream strftime](https://github.com/samsonjs/strftime/commit/f2d5290d284379c5266543a1dc37ec5de6fd428c) byte for byte. The fork has CI and a Vancouver test that accepts both daylight time names. See the [MIT notice](../discovery/NOTICE).

A fresh scan identifies the failed field and source range. Omega gives Tirion the failed observation and the discovered calculation. Only a narrow set of parsed expressions is accepted. NightGuard builds [the helper](ordinal.cjs), inserts the function into the actual library, and generates [a Git patch](candidate.patch) including regression tests. The [recorded results](result.json) include SHA-256 hashes of the observations and the patched source.

From a NightGuard checkout on Node 22, install dependencies with `npm ci --ignore-scripts`. Run `node formatter-repair.mjs --verify` to fetch a clean copy and reproduce the measurements. Verification needs network access to GitHub and no model credentials. The before and after output must match the previously verified arrays byte for byte. The upstream test suite must pass in Vancouver and Amsterdam, plus five extra assertions in each of 14 host zones.

The live workflow used the protected NightGuard repository for review. Both required checks apply to the NightGuard integration PR. This run leaves the fork's formatter and [the separate upstream contribution](https://github.com/samsonjs/strftime/pull/92) unchanged. The experiment is scoped to this pinned library revision. It is independent of the six-hour billing run.
