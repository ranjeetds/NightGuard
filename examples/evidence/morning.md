# Review getDate → getUTCDate

sample/billing.mjs · line 3 · 3dcedc46

6 input rows × 6 zones. Counts are per zone and may overlap.

| Zone | Original mismatches | Candidate mismatches |
|---|---:|---:|
| UTC | 0 | 0 |
| America/Los_Angeles | 4 | 0 |
| Asia/Kolkata | 2 | 0 |
| Pacific/Kiritimati | 2 | 0 |
| America/New_York | 2 | 0 |
| Europe/Berlin | 2 | 0 |

Base gate OK. No merge or deployment.
Check the UTC contract, run application tests and require a fresh SonarQube check on the patch.