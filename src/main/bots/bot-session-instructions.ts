// A bot session's launch instructions, recorded in its turn context as what its agent was given.
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import type { Bot } from '../../shared/bot-types'
import { botRulesBlock, botSessionPreamble, type BotPreambleScope } from './bot-preamble'
import { type BotHomeFilesystem, localBotHomeFilesystem } from './bot-home'
import type { BotTurnContext } from './bot-turn-context'

function startsFresh(record: BotSessionLaunch): boolean {
  return record.instructionsEachStart || record.providerHandleChain.length === 0
}

/** Orca's Tools and Rules reach the context only when its prompt is built now: a fork may carry on
 *  its source's thread, so only an agent that rebuilds its prompt or switched harness counts it as given. */
function rulesDelivered(record: BotSessionLaunch): boolean {
  return (
    record.instructionsEachStart ||
    (record.providerHandleChain.length === 0 &&
      (!record.forkedFrom || record.providerSwitchedAtFence !== undefined))
  )
}

type BotSessionLaunch = Pick<
  AgentSessionRecord,
  | 'sessionId'
  | 'provider'
  | 'instructionsKey'
  | 'botContextKeys'
  | 'forkedFrom'
  | 'providerSwitchedAtFence'
  | 'turnContextState'
> & {
  location: Pick<AgentSessionRecord['location'], 'workspaceId'>
  /** Empty until the provider has a conversation to resume. */
  providerHandleChain: readonly unknown[]
  /** See `StructuredAgentDefinition.instructionsEachStart`. */
  instructionsEachStart: boolean
  /** Scheduled background runs (look-around / tidy-up) use minimal background contract. */
  isBackground?: boolean
}

/** A bot session's preamble, read from the folder it runs in, recorded as what its agent has. */
export async function botSessionInstructions(
  context: Pick<BotTurnContext, 'launched' | 'linkedSkillsLaunched'>,
  bots: readonly (Pick<Bot, 'id' | 'name' | 'agent' | 'folderWorkspaceId'> &
    Partial<Pick<Bot, 'skillProjects'>>)[],
  record: BotSessionLaunch,
  launchDirectory: string,
  /** How to use its linked projects' skills; a resumed agent gets it on its next turn. */
  linkedSkills: string | null = null,
  fs: Pick<BotHomeFilesystem, 'readText'> = localBotHomeFilesystem
): Promise<string | null> {
  let neverLinked = false
  let resolvedScope: BotPreambleScope = record.isBackground
    ? 'background'
    : isBotGroupMemberSession(record.sessionId)
      ? 'group'
      : 'default'
  const preamble = await botSessionPreamble(
    bots,
    {
      sessionId: record.sessionId,
      workspaceId: record.location.workspaceId,
      launchDirectory,
      provider: record.provider,
      isBackground: record.isBackground
    },
    fs,
    (bot, files, agent, scope) => {
      resolvedScope = scope
      // Unlinking leaves an empty list, so a bot without one never had linked skills to replace.
      neverLinked = bot.skillProjects === undefined
      context.launched(
        record.sessionId,
        bot.id,
        launchDirectory,
        files,
        startsFresh(record),
        {
          block: botRulesBlock(agent, scope),
          agent,
          scope,
          name: bot.name,
          delivered: rulesDelivered(record),
          recorded: record.instructionsKey ?? null,
          rebuilt: record.instructionsEachStart
        },
        record.providerHandleChain.length > 0,
        record.botContextKeys,
        ...(record.turnContextState !== undefined ? ([record.turnContextState] as const) : [])
      )
    }
  )
  if (preamble === null) {
    return null
  }
  const effectiveSkills = resolvedScope === 'default' ? linkedSkills : null
  context.linkedSkillsLaunched(
    record.sessionId,
    effectiveSkills,
    startsFresh(record) || (neverLinked && effectiveSkills === null)
  )
  return effectiveSkills ? `${preamble}\n\n${effectiveSkills}` : preamble
}
