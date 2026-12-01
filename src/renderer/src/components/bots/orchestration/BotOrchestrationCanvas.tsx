import { useCallback, useMemo, useState } from 'react'
import { botTarget } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../../shared/bots/bot-chat-tree'
import type { OrchestrationGraph } from '../../../../../shared/bots/orchestration-graph-model'
import { botChatTreeWorkerOpen, botChatTreeWorkerRunning } from '../BotChatTreeWorkerRow'
import { useWorkerStop } from '../WorkerActivityRow'
import {
  chatTreeWorkerAttempts,
  chatTreeWorkerForNode,
  chatTreeWorkerRowId,
  collectChatTreeWorkerChain,
  indexChatTreeWorkers
} from './orchestration-bot-tree-adapter'
import { ORCHESTRATION_DRAWER_WIDTH } from './orchestration-canvas-viewport'
import { buildNodeDrawerModel, isDispatchNode } from './orchestration-node-drawer-model'
import { OrchestrationCanvas } from './OrchestrationCanvas'
import { OrchestrationNodeDrawer } from './OrchestrationNodeDrawer'

export type BotOrchestrationCanvasProps = {
  bot: Bot
  graph: OrchestrationGraph
  chats: readonly BotChatTreeChat[]
  now: number
  className?: string
}

export function BotOrchestrationCanvas({
  bot,
  graph,
  chats,
  now,
  className
}: BotOrchestrationCanvasProps): React.JSX.Element {
  const target = useMemo(() => botTarget(bot), [bot])
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const workers = useMemo(() => indexChatTreeWorkers(chats), [chats])
  const selected = useMemo(
    () => graph.nodes.find((node) => node.id === selectedNodeId) ?? null,
    [graph, selectedNodeId]
  )
  const dispatch = selected && isDispatchNode(selected) ? selected : null
  const worker = dispatch ? chatTreeWorkerForNode(workers, dispatch) : undefined
  const open = worker ? botChatTreeWorkerOpen(bot, worker) : undefined
  const message = worker?.dispatchId && !worker.neverStarted && !worker.run ? open : undefined
  const stopDispatchId =
    worker?.dispatchId && botChatTreeWorkerRunning(worker) ? worker.dispatchId : ''
  const { stopping, stop } = useWorkerStop(stopDispatchId, target, dispatch?.label ?? '')
  const model = dispatch
    ? buildNodeDrawerModel({
        graph,
        node: dispatch,
        attempts: worker
          ? chatTreeWorkerAttempts(collectChatTreeWorkerChain(workers, chatTreeWorkerRowId(worker)))
          : [],
        canOpen: Boolean(open),
        canMessage: Boolean(message),
        canStop: stopDispatchId !== ''
      })
    : selected
      ? buildNodeDrawerModel({ graph, node: selected })
      : null
  const closeDrawer = useCallback((): void => setSelectedNodeId(null), [])

  return (
    <OrchestrationCanvas
      graph={graph}
      selectedNodeId={selectedNodeId}
      onSelectNode={setSelectedNodeId}
      now={now}
      className={className}
      drawer={
        model
          ? {
              width: ORCHESTRATION_DRAWER_WIDTH,
              content: (
                <OrchestrationNodeDrawer
                  model={model}
                  now={now}
                  stopping={stopping}
                  onAnswer={open}
                  onOpenTerminal={open}
                  onMessage={message}
                  onStop={stop}
                  onClose={closeDrawer}
                />
              )
            }
          : null
      }
    />
  )
}
