import { installed } from "./lib/paths.mjs";
import { execFileSync } from "node:child_process";
import { pipeline } from "./lib/workflow.mjs";
import { requireChecks } from "./lib/checks.mjs";
const sha = execFileSync("/usr/bin/git", ["rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
const jobs = {
  github() {
    const data = JSON.parse(
      execFileSync(
        installed("gh"),
        [
          "api",
          "repos/ranjeetds/NightGuard/commits/" +
            sha +
            "/check-runs?filter=latest&per_page=100",
        ],
        { encoding: "utf8" },
      ),
    );
    if (data.total_count !== data.check_runs.length)
      throw Error("Incomplete check results");
    const checks = requireChecks(sha, data.check_runs);
    console.log("Checks passed for", sha, checks.map((c) => c.name).join(", "));
    return { sha, checks };
  },
};
await pipeline("verify-head", jobs, () => {});
