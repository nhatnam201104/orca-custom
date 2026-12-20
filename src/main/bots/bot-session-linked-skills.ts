import type { Bot } from '../../shared/bot-types'
import type { Repo } from '../../shared/repository/repo-types'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  getBotProjectDisabledSkills,
  mergeBotEffectiveSkillRepoIds,
  type BotProjectRuntimeEnvStore
} from './bot-project-runtime-env'
import { botLinkedSkillsFolder, linkedSkillProjects } from './bot-skill-projects'
import type { BotTurnContextPersistence } from './bot-turn-context'

export type BotSessionLinkedSkillsStore = BotProjectRuntimeEnvStore & {
  getRepos: () => readonly Repo[]
}

/** Syncs a bot's linked-skills folder from its effective skill repo IDs and disabled-skill set. */
export async function syncBotSessionLinkedSkills(bot: Bot, store: BotSessionLinkedSkillsStore) {
  const ids = mergeBotEffectiveSkillRepoIds(bot, store)
  const disabled = getBotProjectDisabledSkills(bot, store)
  const linked = await linkedSkillProjects(
    { ...bot, skillProjects: ids },
    store.getRepos(),
    botLinkedSkillsFolder(bot.id),
    disabled
  )
  return { linked, ids, disabled }
}

/** Persists bot turn-context fingerprints to the active structured agent-session store. */
export function createBotTurnContextPersistence(): BotTurnContextPersistence {
  return {
    save: (sessionId, state) => {
      void getStructuredAgentSessionHost()
        ?.deps.store.updateRecord(sessionId, { kind: 'turn-context-state', state })
        .catch(() => undefined)
    }
  }
}
