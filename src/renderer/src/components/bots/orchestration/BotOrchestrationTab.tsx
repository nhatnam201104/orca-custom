import { useMemo } from 'react'
import { useNow } from '@/lib/window-activity/use-now'
import type { Bot } from '../../../../../shared/bot-types'
import { ChatsReadNote } from '../BotChatsPanel'
import { BotChatsSkeleton } from '../BotChatsSkeleton'
import { useBotChatTree, type BotChatTree } from '../use-bot-chat-tree'
import { BotOrchestrationCanvas } from './BotOrchestrationCanvas'
import { buildBotChatTreeOrchestrationGraph } from './orchestration-canvas-presentation'

export default function BotOrchestrationTab({ bot }: { bot: Bot }): React.JSX.Element {
  const tree = useBotChatTree(bot)
  return <BotOrchestrationTabBody bot={bot} tree={tree} />
}

export function BotOrchestrationTabBody({
  bot,
  tree,
  now: providedNow
}: {
  bot: Bot
  tree: BotChatTree
  now?: number
}): React.JSX.Element {
  const liveNow = useNow(15_000, providedNow === undefined)
  const now = providedNow ?? liveNow
  const { id, name, agent } = bot
  const graph = useMemo(
    () => buildBotChatTreeOrchestrationGraph({ id, name, agent }, tree.chats),
    [id, name, agent, tree.chats]
  )

  if (tree.chats.length === 0 && tree.state !== 'ready') {
    return (
      <div className="min-h-0 flex-1 px-3.5 py-3">
        {tree.state === 'loading' ? <BotChatsSkeleton /> : <ChatsReadNote retry={tree.retry} />}
      </div>
    )
  }

  const canvasKey = `${bot.id}:${tree.chats.length > 0 ? 'graph' : 'empty'}`

  return (
    <BotOrchestrationCanvas
      key={canvasKey}
      bot={bot}
      graph={graph}
      chats={tree.chats}
      now={now}
      className="min-h-0 flex-1"
    />
  )
}
