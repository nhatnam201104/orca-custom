import { useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import type { Bot } from '../../../../../shared/bot-types'
import {
  botNodeId,
  buildOrchestrationGraph
} from '../../../../../shared/bots/orchestration-graph-model'
import { useBotChatTree } from '../use-bot-chat-tree'
import {
  botChatTreeToOrchestrationInput,
  buildDefaultBotSubNodes
} from './orchestration-canvas-presentation'
import { OrchestrationCanvas } from './OrchestrationCanvas'

export default function BotOrchestrationTab({ bot }: { bot: Bot }): React.JSX.Element {
  const t = useTranslate()
  const tree = useBotChatTree(bot)
  const now = useNow(15_000)
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)

  const graph = useMemo(
    () => buildOrchestrationGraph(botChatTreeToOrchestrationInput(bot, tree.chats)),
    [bot, tree.chats]
  )

  const botSubs = useMemo(
    () => new Map([[botNodeId(bot.id), buildDefaultBotSubNodes(bot.id, bot.agent, null, t)]]),
    [bot.id, bot.agent, t]
  )

  const botSubtitles = useMemo(
    () => new Map([[botNodeId(bot.id), t('bots.orchestration.botLeadSub', 'bot lead')]]),
    [bot.id, t]
  )

  return (
    <OrchestrationCanvas
      graph={graph}
      botSubs={botSubs}
      botSubtitles={botSubtitles}
      selectedNodeId={selectedNodeId}
      onSelectNode={setSelectedNodeId}
      now={now}
      className="min-h-0 flex-1"
    />
  )
}
