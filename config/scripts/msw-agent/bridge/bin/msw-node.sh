#!/bin/sh
# Sourced by bin/msw-acp and bin/msw-engine (POSIX sh). Defines:
#   msw_find_node           prints the Node.js to run the bridge with, or fails
#
# Node selection, first match wins:
#   1. $MSW_AGENT_RESOURCES/node/bin/node
#   2. /opt/MSW Agent/resources/node/bin/node        (MSW Agent .deb)
#   3. /usr/lib/msw-agent/resources/node/bin/node
#   4. `node` on PATH, when it is >= 20.11

MSW_MIN_NODE_MAJOR=20
MSW_MIN_NODE_MINOR=11

msw_node_is_recent() {
  "$1" -e "const [a, b] = process.versions.node.split('.').map(Number); process.exit(a > $MSW_MIN_NODE_MAJOR || (a === $MSW_MIN_NODE_MAJOR && b >= $MSW_MIN_NODE_MINOR) ? 0 : 1)" \
    >/dev/null 2>&1
}

msw_find_node() {
  for msw_candidate in \
    "${MSW_AGENT_RESOURCES:+$MSW_AGENT_RESOURCES/node/bin/node}" \
    "/opt/MSW Agent/resources/node/bin/node" \
    "/usr/lib/msw-agent/resources/node/bin/node"; do
    if [ -n "$msw_candidate" ] && [ -x "$msw_candidate" ]; then
      printf '%s\n' "$msw_candidate"
      return 0
    fi
  done
  if msw_path_node=$(command -v node 2>/dev/null) && msw_node_is_recent "$msw_path_node"; then
    printf '%s\n' "$msw_path_node"
    return 0
  fi
  printf 'msw: no usable Node.js found.\n' >&2
  printf '  Looked for the Node.js bundled with MSW Agent ("/opt/MSW Agent/resources/node/bin/node", or $MSW_AGENT_RESOURCES/node/bin/node),\n' >&2
  printf '  then for `node` >= %s.%s on PATH. Install MSW Agent, or Node.js %s.%s or newer.\n' \
    "$MSW_MIN_NODE_MAJOR" "$MSW_MIN_NODE_MINOR" "$MSW_MIN_NODE_MAJOR" "$MSW_MIN_NODE_MINOR" >&2
  return 1
}
