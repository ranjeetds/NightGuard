# One shift, 13 time zones

[Original event log](events.jsonl) · [Morning report](https://ranjeetds.github.io/NightGuard/) · [All comparisons](comparisons.json) · [Review summaries](reviews.json)

At 00:15 UTC on March 1, a host in Los Angeles still reads February 28. NightGuard tested a sample service whose invoices must use UTC. The original code returned the wrong day in 13 of 52 baseline observations. The isolated candidate passed 65 probes across 13 hosts plus 26 UTC controls. Confirm the billing contract and run the application's own tests before applying this change.

## Read the log

The first and last entries span **6 hours and 15.445 seconds**, from 2026-12-22 13:16:54.577 to 19:17:10.022 UTC. In India the run started at 18:46 on December 22 and finished at 00:47 on December 23. Omega scheduled one batch every 30 minutes, including the start and finish. The two roles used 26 call reservations with zero retries.

Each of the 80 JSON lines is a checkpoint. The call count advances before each attempt. The investigator and verifier flags turn true when each decision is saved. A batch contributes five passing probes when the completed count advances. The last line records the final replay. The separate crash test and PR recovery shown in the demo have their own [evidence](../../JUDGES.md).

The log is byte-for-byte the original metadata stream. The comparison export includes only the host, instant and expected and observed day numbers. Agent replies and local state stay private.

## Verify the numbers locally

Run this from the repository root with Python 3.9 or later and an installed IANA time zone database. The check recomputes local and UTC day numbers independently of the JavaScript code. It reads only the published files.

```sh
python3 - <<'PY'
import hashlib, json
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

root = Path("runs/2026-12-22")
data = (root / "events.jsonl").read_bytes()
assert hashlib.sha256(data).hexdigest() == "b9ed2008509318562b37fb66f691f81078ac30bf1eb8a7d2ab57455f288db9f1"
events = [json.loads(line) for line in data.splitlines()]
def utc(text):
    return datetime.fromisoformat(text.replace("Z", "+00:00"))

elapsed = utc(events[-1]["time"]) - utc(events[0]["time"])
assert len(events) == 80 and elapsed.total_seconds() >= 21600
assert events[-1]["finished"] and events[-1]["calls"] == 26
done = [b for a, b in zip(events, events[1:]) if b["completed"] > a["completed"]]
assert [b["completed"] for b in done] == list(range(1, 14))
assert len({b["zone"] for b in done}) == 13
assert all(b["attempts"] == {"investigator": 1, "verifier": 1} and b["checked"] == 5 for b in done)

rows = json.loads((root / "comparisons.json").read_text())
before, after = rows["baseline"], rows["candidate"]
assert (len(before), len(after)) == (52, 91)
assert all(r["expected"] == utc(r["iso"]).day for r in before + after)
assert all(r["actual"] == utc(r["iso"]).astimezone(ZoneInfo(r["zone"])).day for r in before)
assert sum(r["actual"] != r["expected"] for r in before) == 13
assert sum(r["zone"] == "UTC" for r in after) == 26
assert all(r["actual"] == r["expected"] for r in after)
print(elapsed, "· 13 batches · 13 baseline errors · 91 passed")
PY
```

## Why the demo and dashboard show different commits

The automatic handoff in the video reviewed [1aa7033](https://github.com/ranjeetds/NightGuard/commit/1aa70330a57e80c73602caaa5a3f8d0de62b2aca). After [PR #10](https://github.com/ranjeetds/NightGuard/pull/10), a second review replayed the same saved evidence on [3b3f3c7](https://github.com/ranjeetds/NightGuard/commit/3b3f3c7fa351cd47cad9428263cb877a2f1116d0). The dashboard shows this second review. Both checks of the repository base passed SonarQube. Tirion returned **REVIEW** both times. A person still decides whether the application should use UTC.
