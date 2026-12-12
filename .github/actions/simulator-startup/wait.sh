#!/usr/bin/env bash
# Usage: wait.sh [timeout-seconds] [settle-cpu-threshold-percent] [settle-timeout-seconds]
# Waits for the background boot started by boot.sh, then for the CPU to calm down.
set -uo pipefail

timeout="${1:-600}"; threshold="${2:-30}"; settle_timeout="${3:-60}"
state_dir="${RUNNER_TEMP:-/tmp}/simulator-boot"

start=$SECONDS
while [[ ! -e $state_dir/ready ]]; do
  if [[ -e $state_dir/failed ]]; then
    echo "::error::The simulator failed to boot"
    cat "$state_dir/boot.log"
    exit 1
  fi
  if (( SECONDS - start >= timeout )); then
    echo "::error::The simulator did not finish booting within ${timeout}s"
    cat "$state_dir/boot.log"
    exit 1
  fi
  sleep 2
done
echo "The simulator is booted (waited $((SECONDS - start))s for it after the setup steps)"

# Let the background daemons that start after the boot finish (best effort)
cores="$(sysctl -n hw.logicalcpu)"
calm=0
settle_start=$SECONDS
while (( calm < 3 && SECONDS - settle_start < settle_timeout )); do
  usage="$(ps -A -o %cpu= | awk -v c="$cores" '{s += $1} END {printf "%d", s / c}')"
  if (( usage < threshold )); then calm=$((calm + 1)); else calm=0; fi
  sleep 2
done
if (( calm >= 3 )); then
  echo "The simulator has settled (CPU below ${threshold}%)"
else
  echo "::warning::The CPU did not drop below ${threshold}% within ${settle_timeout}s, continuing anyway"
fi
