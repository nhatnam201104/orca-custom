import type { ExecutionHostId } from '../../execution-host/execution-host'

const MAX_LOCATION_ID_LENGTH = 512

const isLocationBoundedString = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max

export type AgentSessionWorkspaceKind = 'git-worktree' | 'folder'

/** WSL shares the local host id but has a distinct filesystem, account root and process namespace; isolate sessions from native twins. */
export type AgentSessionExecutionLocation = {
  executionHostId: ExecutionHostId
  /** Distro name when the provider runs inside WSL; null for native and remote hosts. */
  wslDistro: string | null
  workspaceId: string
  workspaceKind: AgentSessionWorkspaceKind
}

/** Separate native/WSL/SSH workspace copies so one host cannot adjudicate another's lease. */
export function agentSessionScopeKey(location: AgentSessionExecutionLocation): string {
  return [location.executionHostId, location.wslDistro ?? '', location.workspaceId].join('\u0000')
}

export function agentSessionExecutionLocationsEqual(
  left: AgentSessionExecutionLocation,
  right: AgentSessionExecutionLocation
): boolean {
  return (
    agentSessionScopeKey(left) === agentSessionScopeKey(right) &&
    left.workspaceKind === right.workspaceKind
  )
}

export function isAgentSessionExecutionLocation(
  value: unknown
): value is AgentSessionExecutionLocation {
  if (typeof value !== 'object' || value === null) {
    return false
  }
  const executionHostId: unknown = Reflect.get(value, 'executionHostId')
  const wslDistro: unknown = Reflect.get(value, 'wslDistro')
  const workspaceId: unknown = Reflect.get(value, 'workspaceId')
  const workspaceKind: unknown = Reflect.get(value, 'workspaceKind')
  return (
    isLocationBoundedString(executionHostId, MAX_LOCATION_ID_LENGTH) &&
    (wslDistro === null || isLocationBoundedString(wslDistro, MAX_LOCATION_ID_LENGTH)) &&
    isLocationBoundedString(workspaceId, MAX_LOCATION_ID_LENGTH) &&
    (workspaceKind === 'git-worktree' || workspaceKind === 'folder')
  )
}
