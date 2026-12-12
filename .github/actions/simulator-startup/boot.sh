#!/usr/bin/env bash
# Usage: boot.sh <platform> <model> <version> [settle-cpu-threshold-percent] [settle-timeout-seconds] [boot-timeout-seconds]
# Boots the simulator, waits for it and for the CPU to calm down, then sets the `udid` step output.
set -euo pipefail

platform="$1"; model="$2"; version="$3"; threshold="${4:-70}"; settle_timeout="${5:-180}"; boot_timeout="${6:-600}"
runtime="com.apple.CoreSimulator.SimRuntime.${platform}-${version//./-}"

udid="$(xcrun simctl list devices available -j | jq -r --arg rt "$runtime" --arg name "$model" \
  '.devices[$rt] // [] | map(select(.name == $name)) | first | .udid // empty')"
if [[ -z $udid ]]; then
  echo "::error::No '$model' simulator found for $runtime"
  xcrun simctl list devices available
  exit 1
fi

echo "Booting $model ($runtime): $udid"
start=$SECONDS
# Fails if it is already booted, which is fine
xcrun simctl boot "$udid" || true
# macOS has no `timeout`: kill bootstatus from a watchdog if the boot hangs
xcrun simctl bootstatus "$udid" -b &
boot_pid=$!
( sleep "$boot_timeout"; kill "$boot_pid" 2>/dev/null ) 2>/dev/null &
watchdog_pid=$!; disown "$watchdog_pid"
if ! wait "$boot_pid"; then
  kill "$watchdog_pid" 2>/dev/null || true
  echo "::error::The simulator did not boot within ${boot_timeout}s"
  exit 1
fi
kill "$watchdog_pid" 2>/dev/null || true
echo "Booted in $((SECONDS - start))s"

# Let the background daemons that start after the boot finish (best effort)
cores="$(sysctl -n hw.logicalcpu)"
cpu_usage() { ps -A -o %cpu= | awk -v c="$cores" '{s += $1} END {printf "%d", s / c}'; }
calm=0
usage="$(cpu_usage)"
echo "CPU load right after the boot: ${usage}% (${cores} cores)"
settle_start=$SECONDS
while true; do
  if (( usage < threshold )); then calm=$((calm + 1)); else calm=0; fi
  if (( calm >= 3 || SECONDS - settle_start >= settle_timeout )); then break; fi
  sleep 2
  usage="$(cpu_usage)"
done
settle_time=$((SECONDS - settle_start))
if (( calm >= 3 )); then
  echo "The simulator has settled after ${settle_time}s: CPU load ${usage}% (threshold ${threshold}%)"
else
  echo "::warning::The CPU load is still ${usage}% after ${settle_time}s (threshold ${threshold}%), continuing anyway"
fi

echo "udid=$udid" >> "${GITHUB_OUTPUT:-/dev/null}"
