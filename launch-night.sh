#!/bin/bash
# One login-session job. No persistent service or restart at login.
set -eu
cd "$(dirname "$0")"
root="$PWD"
nodepath="$(command -v node)"
codexpath="$(command -v codex)"
label="local.nightguard.shift.$(date +%Y%m%d)"
mkdir -p runs/service
if launchctl list "$label" >/dev/null 2>&1; then
  echo "Already scheduled. See runs/service." >&2
  exit 1
fi
launchctl submit -l "$label" -o "$root/runs/service/output.log" -e "$root/runs/service/error.log" -- /usr/bin/caffeinate -i /bin/bash -c '
  set -eu
  cd "$1"
  export PATH="$(dirname "$2"):$(dirname "$3"):/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  echo "Started $(date)"
  "$2" shift.mjs
  echo "Finished $(date)"
' nightguard "$root" "$nodepath" "$codexpath"
echo "$label" > runs/service/label
