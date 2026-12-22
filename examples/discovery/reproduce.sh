#!/bin/bash
# Run from a fresh copy of the discovery branch with Node 22.23 and Python 3.
set -eu
cd "$(dirname "$0")/../.."
test -f node_modules/@future-agi/omega-core/package.json || npm ci --ignore-scripts --no-audit --no-fund
mkdir -p runs
work=$(mktemp -d runs/recheck-XXXXXXXX)
proof=examples/discovery
src="$work/upstream"
rev=f2d5290d284379c5266543a1dc37ec5de6fd428c
git init -q "$src"
git -C "$src" fetch -q --depth 1 --no-tags https://github.com/samsonjs/strftime.git "$rev"
git -C "$src" checkout -q --detach "$rev"
node discover.mjs "$src" > "$work/baseline.txt"
cat "$work/baseline.txt"
first=$(awk '$1=="NightGuard" {print $5}' "$work/baseline.txt")
git clone --no-local -q "$src" "$work/patched"
git -C "$work/patched" remote remove origin
git -C "$work/patched" apply "$PWD/$proof/calendar.patch"
git -C "$work/patched" -c user.name=NightGuard -c user.email=local@example.invalid -c commit.gpgSign=false commit -qam "Local test of calendar arithmetic"
node discover.mjs --recheck "$first/results.json" "$work/patched" > "$work/recheck.txt"
cat "$work/recheck.txt"
last=$(awk '$1=="NightGuard" {print $5}' "$work/recheck.txt")
python3 "$proof/verify.py" "$first" "$last"
