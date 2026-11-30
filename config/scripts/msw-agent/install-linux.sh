#!/bin/sh
# install-linux.sh: set up the MSW Agent bridge for Orca on Ubuntu/Debian (end-user helper).
#
# Run it after installing MSW Agent (2.0.63 or newer) and the Orca MSW package. It never runs sudo:
# when system packages are missing it prints the exact `sudo apt install ...` line for you.
# Safe to run again at any time.
#
#   sh install-linux.sh [--bridge-dir DIR] [--prewarm] [--offline] [--appimage] [--tests]
#
#   --bridge-dir DIR  the bridge folder (default: ./bridge next to this script, or $MSW_BRIDGE_DIR)
#   --prewarm         also start the engine once now, so the first-run Python download
#                     happens here instead of during your first chat in Orca
#   --offline         skip the network check
#   --appimage        also check libfuse2, which the Orca MSW AppImage needs
#   --tests           also run the bridge unit tests (used by setup.sh)
#
# Checks: Ubuntu/Debian, apt packages, Node.js, MSW Agent install, network for the first-run Python
# download. Then: installs the msw-acp shim into ~/.msw-orca/bin and runs `msw-acp --version`
# and `msw-engine status`.
set -eu

MSW_MIN_VERSION=2.0.63
# Depends of the MSW Agent .deb (Electron runtime). On Ubuntu 24.04 two of them carry a t64 suffix.
APT_DEPENDS="libgtk-3-0 libnotify4 libnss3 libxss1 libxtst6 xdg-utils libatspi2.0-0 libuuid1 libsecret-1-0"
PYTHON_PROBE_URL=https://github.com/astral-sh/python-build-standalone/releases/latest

script_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
bridge_dir=${MSW_BRIDGE_DIR:-}
prewarm=0
offline=${MSW_SKIP_NETWORK_CHECK:+1}
offline=${offline:-0}
check_appimage=0
run_tests=0
os_release_file=${MSW_OS_RELEASE_FILE:-/etc/os-release}
warnings=0

say() { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
warn() {
  warnings=$((warnings + 1))
  printf 'WARNING: %s\n' "$*" >&2
}
die() {
  printf '\nERROR: %s\n' "$*" >&2
  exit 1
}

usage() {
  sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case $1 in
    --bridge-dir)
      [ $# -ge 2 ] || die '--bridge-dir needs a folder.'
      bridge_dir=$2
      shift
      ;;
    --prewarm) prewarm=1 ;;
    --offline) offline=1 ;;
    --appimage) check_appimage=1 ;;
    --tests) run_tests=1 ;;
    -h | --help)
      usage
      exit 0
      ;;
    *) die "unknown option: $1 (try --help)" ;;
  esac
  shift
done

# ── 1. Ubuntu / Debian ───────────────────────────────────────────────────────

os_field() {
  [ -r "$os_release_file" ] || return 0
  (. "$os_release_file" && eval "printf '%s' \"\${$1:-}\"")
}

check_os() {
  step 'Checking the operating system'
  os_id=$(os_field ID)
  os_like=$(os_field ID_LIKE)
  os_version=$(os_field VERSION_ID)
  case " $os_id $os_like " in
    *' ubuntu '* | *' debian '*) ;;
    *) die "This helper supports Ubuntu and Debian (found: ${os_id:-unknown}). Set MSW_AGENT_RESOURCES and follow docs/msw-agent-linux-setup.md by hand on other systems." ;;
  esac
  say "${os_id} ${os_version}"
  case $os_id:$os_version in
    ubuntu:22.04 | ubuntu:24.04) ;;
    *) warn "Tested on Ubuntu 22.04 and 24.04 (x64); ${os_id} ${os_version} may work but is not verified." ;;
  esac
  case $(uname -m) in
    x86_64 | amd64) ;;
    *) warn "MSW Agent is published for amd64 only; this machine is $(uname -m)." ;;
  esac
}

# ── 2. apt packages (reported, never installed) ──────────────────────────────

pkg_installed() {
  [ "$(dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null || true)" = installed ]
}

# Installed under its own name or, on Ubuntu 24.04, its t64 name.
pkg_present() {
  pkg_installed "$1" || pkg_installed "${1}t64"
}

check_apt() {
  step 'Checking system packages'
  if ! command -v dpkg-query >/dev/null 2>&1; then
    warn 'dpkg-query not found; skipped the package check.'
    return 0
  fi
  missing=''
  for pkg in $APT_DEPENDS; do
    pkg_present "$pkg" || missing="$missing $pkg"
  done
  if [ "$check_appimage" = 1 ]; then
    pkg_present libfuse2 || missing="$missing libfuse2"
  fi
  if [ -z "$missing" ]; then
    say 'All required packages are installed.'
    return 0
  fi
  warn "Missing system packages:$missing"
  say 'Install them with (this script does not run sudo):'
  say "  sudo apt install$missing"
  if [ "$check_appimage" = 1 ] && ! pkg_present libfuse2; then
    say '  (on Ubuntu 24.04 the AppImage package is named libfuse2t64; apt picks it for libfuse2)'
  fi
}

# ── 3. The bridge folder and Node.js ─────────────────────────────────────────

is_bridge_dir() {
  [ -f "$1/src/msw-acp.mjs" ] && [ -f "$1/bin/msw-node.sh" ]
}

find_bridge() {
  step 'Locating the bridge'
  if [ -n "$bridge_dir" ]; then
    is_bridge_dir "$bridge_dir" || die "$bridge_dir is not an MSW bridge folder (no src/msw-acp.mjs)."
  else
    for candidate in "$script_dir/bridge" "$script_dir/../bridge"; do
      if is_bridge_dir "$candidate"; then
        bridge_dir=$candidate
        break
      fi
    done
    [ -n "$bridge_dir" ] || die "Could not find the bridge next to $0. Pass --bridge-dir DIR or set MSW_BRIDGE_DIR."
  fi
  bridge_dir=$(CDPATH='' cd -- "$bridge_dir" && pwd -P)
  say "$bridge_dir"
}

find_node() {
  step 'Checking Node.js'
  # shellcheck source=bridge/bin/msw-node.sh
  . "$bridge_dir/bin/msw-node.sh"
  node=$(msw_find_node) || die 'Node.js is required (see above).'
  say "$node ($("$node" --version))"
}

# ── 4. MSW Agent ─────────────────────────────────────────────────────────────

check_msw() {
  step 'Checking MSW Agent'
  python_mode=''
  msw_version=''
  report=$("$node" "$bridge_dir/scripts/check-install.mjs") || {
    die "No usable MSW Agent install was found (see above). MSW Agent $MSW_MIN_VERSION or newer is required: sudo apt install ./msw-agent_amd64.deb"
  }
  while IFS='=' read -r key value; do
    case $key in
      python) python_mode=$value ;;
      version) msw_version=$value ;;
    esac
  done <<EOF
$report
EOF
  say "MSW Agent $msw_version"
}

# ── 5. Network, for the first-run Python download ────────────────────────────

check_network() {
  step 'Checking the network for the first-run Python download'
  if [ "$python_mode" = bundled ]; then
    say 'This MSW Agent bundles Python; no download is needed.'
    return 0
  fi
  if [ "$offline" = 1 ]; then
    say 'Skipped (--offline).'
    return 0
  fi
  if command -v curl >/dev/null 2>&1; then
    reachable() { curl -fsSL -o /dev/null -m 15 "$PYTHON_PROBE_URL"; }
  elif command -v wget >/dev/null 2>&1; then
    reachable() { wget -q -O /dev/null --timeout=15 "$PYTHON_PROBE_URL"; }
  else
    warn 'Neither curl nor wget is installed; cannot check the network.'
    return 0
  fi
  if reachable; then
    say 'github.com is reachable. The first engine start downloads Python 3.12 and can take several minutes.'
  else
    warn "Could not reach $PYTHON_PROBE_URL. MSW Agent downloads Python from GitHub on its first start; behind a proxy set HTTPS_PROXY, or point UV_PYTHON_INSTALL_MIRROR at a mirror."
  fi
}

# ── 6. Bridge dependencies, shim, self-check ─────────────────────────────────

install_bridge() {
  step 'Installing the msw-acp shim'
  if [ ! -d "$bridge_dir/node_modules/@agentclientprotocol/sdk" ] && [ ! -w "$bridge_dir" ]; then
    die "The bridge dependencies are missing and $bridge_dir is not writable. Install the Orca MSW package build that includes them, or copy the bridge folder somewhere writable and pass --bridge-dir."
  fi
  if [ "$run_tests" = 1 ]; then
    "$node" "$bridge_dir/scripts/setup-bridge.mjs" --skip-login-check --tests
  else
    "$node" "$bridge_dir/scripts/setup-bridge.mjs" --skip-login-check
  fi
}

prewarm_engine() {
  [ "$prewarm" = 1 ] || return 0
  step 'Starting the engine once (first run downloads Python; this can take several minutes)'
  sh "$bridge_dir/bin/msw-engine" start || warn 'The engine did not start; see `msw-engine logs`.'
}

summary() {
  shim_dir=$HOME/.msw-orca/bin
  step 'Done'
  say "Shim folder: $shim_dir (Orca finds msw-acp there by itself)."
  case ":$PATH:" in
    *":$shim_dir:"*) ;;
    *) say "To run msw-acp / msw-engine in a terminal, add it to PATH:  export PATH=\"\$HOME/.msw-orca/bin:\$PATH\"" ;;
  esac
  if [ ! -s "$HOME/.msw-agent-v2/msw-token.txt" ] && [ -z "${MSW_AGENT_TOKEN:-}" ]; then
    say 'Next: start MSW Agent (run `msw-agent`), sign in once, then open MSW Agent chat in Orca MSW.'
  else
    say 'Next: open MSW Agent chat in Orca MSW.'
  fi
  if [ "$warnings" -gt 0 ]; then
    say "$warnings warning(s) above."
  fi
}

check_os
check_apt
find_bridge
find_node
check_msw
check_network
install_bridge
prewarm_engine
summary
