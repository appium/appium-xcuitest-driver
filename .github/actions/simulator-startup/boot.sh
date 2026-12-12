#!/usr/bin/env bash
# Usage: boot.sh <platform> <model> <version>
# Finds the simulator, starts booting it in the background and prints its UDID.
# Use ../simulator-ready to wait until the boot has finished.
set -euo pipefail

platform="$1"; model="$2"; version="$3"
runtime="com.apple.CoreSimulator.SimRuntime.${platform}-${version//./-}"

udid="$(xcrun simctl list devices available -j | jq -r --arg rt "$runtime" --arg name "$model" \
  '.devices[$rt] // [] | map(select(.name == $name)) | first | .udid // empty')"
if [[ -z $udid ]]; then
  echo "::error::No '$model' simulator found for $runtime"
  xcrun simctl list devices available
  exit 1
fi

state_dir="${RUNNER_TEMP:-/tmp}/simulator-boot"
rm -rf "$state_dir"
mkdir -p "$state_dir"

# Detached: it must outlive this step, the boot overlaps with the dependency installation
nohup bash -c '
  if xcrun simctl boot "$1" || [[ $(xcrun simctl list devices -j | jq -r --arg u "$1" "[.devices[][] | select(.udid == \$u)] | first | .state") == Booted ]]; then
    xcrun simctl bootstatus "$1" -b && touch "$2/ready" || touch "$2/failed"
  else
    touch "$2/failed"
  fi
' _ "$udid" "$state_dir" > "$state_dir/boot.log" 2>&1 &
disown

echo "Booting $model ($runtime) in the background: $udid"
echo "udid=$udid" >> "${GITHUB_OUTPUT:-/dev/null}"
