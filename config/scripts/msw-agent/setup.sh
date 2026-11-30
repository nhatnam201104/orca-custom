#!/bin/sh
# setup.sh: set up the MSW Agent bridge from a source checkout of Orca MSW (Ubuntu/Debian).
#
# Same checks and steps as install-linux.sh, run on this checkout's bridge, plus the bridge unit
# tests. Needs MSW Agent 2.0.63+ installed first; never runs sudo. Safe to run again.
#
#   sh config/scripts/msw-agent/setup.sh [--prewarm] [--offline] [--appimage]
set -eu

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
exec sh "$here/install-linux.sh" --bridge-dir "$here/bridge" --tests "$@"
