import { join } from 'node:path'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { GENERIC_ACP_DIALECT } from '../acp/acp-dialects/acp-dialect'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import { deliverMswInstructions } from '../acp/launch/acp-instructions'
import { agentSessionSetupFor } from '../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import type { StructuredAgentSessionHistory } from '../native-chat/conversation-adoption/structured-agent-cli-conversations'

// MSW has no terminal sessions, and its bridge cannot reopen a conversation (`loadSession: false`).
const MSW_SESSION_HISTORY: StructuredAgentSessionHistory = {
  rowAgents: [],
  rowSessionId: (link) => link.handle.nativeId,
  parseResumeArgs: () => null
}

/** MSW Agent through its `msw-acp` bridge; the interface is the bridge's contract (version 1). */
export const MSW_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'msw',
  command: 'msw-acp',
  args: () => ['acp'],
  env: {},
  dialect: GENERIC_ACP_DIALECT,
  loginCommand: agentSessionSetupFor('msw')?.loginCommand ?? [],
  // The bridge accepts only MSW's own default home in v1.
  account: directoryAccountBinding('MSW_AGENT_HOME', (homePath) => join(homePath, '.msw-agent-v2')),
  // The bridge installer's shim folder.
  installDirectories: ({ homePath }) => [join(homePath, '.msw-orca', 'bin')],
  // MSW enforces its access modes; the bridge switches them at runtime.
  permissionModeConfig: {
    values: { ask: 'ask', auto: 'auto', 'full-access': 'full' }
  },
  // A listing session is cheap: the bridge creates the MSW conversation only at the first prompt.
  modelDiscovery: { kind: 'session', listingNamesConfiguredModel: false },
  instructions: deliverMswInstructions,
  instructionsInWorkspace: true,
  transcriptImport: null,
  sessionHistory: MSW_SESSION_HISTORY
}
