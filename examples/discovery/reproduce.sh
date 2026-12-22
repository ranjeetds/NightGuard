#!/bin/bash
# Run from a fresh copy of the discovery branch with Node 22.23 and Python 3.
set -eu
cd "$(dirname "$0")/../.."
[[ -f node_modules/@future-agi/omega-core/package.json ]] || npm ci --ignore-scripts --no-audit --no-fund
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
# Accept only an immediate output directory created by the discovery CLI.
report_dir() {
    local dir
    dir=$(awk '$1=="NightGuard" {print $5}' "$1")
    [[ $dir =~ ^runs/discovery-[[:alnum:]]{6}$ && -d $dir && ! -L $dir ]] || return 1
    [[ -f $dir/isolated.json && ! -L $dir/isolated.json ]] || return 1
    [[ -f $dir/results.json && ! -L $dir/results.json ]] || return 1
    printf '%s\n' "$dir"
}
first=$(report_dir "$work/baseline.txt")
git clone --no-local -q "$src" "$work/patched"
git -C "$work/patched" remote remove origin
git -C "$work/patched" apply "$PWD/$proof/calendar.patch"
git -C "$work/patched" -c user.name=NightGuard -c user.email=local@example.invalid -c commit.gpgSign=false commit -qam "Local test of calendar arithmetic"
node discover.mjs --recheck "$first/results.json" "$work/patched" > "$work/recheck.txt"
cat "$work/recheck.txt"
last=$(report_dir "$work/recheck.txt")
cmp "$proof/raw-before.json" "$first/isolated.json"
cmp "$proof/raw-after.json" "$last/isolated.json"
python3 "$proof/verify.py"
echo "Both new runs matched the verified records byte for byte."
