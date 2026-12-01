import { useMemo } from 'react'
import { useNow } from '@/lib/window-activity/use-now'
import type { Bot } from '../../../../../shared/bot-types'
import { useBotChatTree } from '../use-bot-chat-tree'
import { BotOrchestrationCanvas } from './BotOrchestrationCanvas'
import { buildBotChatTreeOrchestrationGraph } from './orchestration-canvas-presentation'

export default function BotOrchestrationTab({ bot }: { bot: Bot }): React.JSX.Element {
  const tree = useBotChatTree(bot)
  const now = useNow(15_000)
  const { id, name, agent } = bot
  const graph = useMemo(
    () => buildBotChatTreeOrchestrationGraph({ id, name, agent }, tree.chats),
    [id, name, agent, tree.chats]
  )

  return (
    <BotOrchestrationCanvas
      bot={bot}
      graph={graph}
      chats={tree.chats}
      now={now}
      className="min-h-0 flex-1"
    />
  )
}
