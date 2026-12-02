import { useMemo, useState } from 'react'
import { botTarget } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../../shared/bots/bot-chat-tree'
import type {
  OrchestrationGraph,
  OrchestrationGraphNode
} from '../../../../../shared/bots/orchestration-graph-model'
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
import {
  buildNodeDrawerModel,
  isDispatchNode,
  type OrchestrationNodeDrawerModel
} from './orchestration-node-drawer-model'
import { OrchestrationCanvas, type OrchestrationDrawerControls } from './OrchestrationCanvas'
import { OrchestrationNodeDrawer } from './OrchestrationNodeDrawer'

export type BotOrchestrationCanvasProps = {
  bot: Bot
  graph: OrchestrationGraph
  chats: readonly BotChatTreeChat[]
  now: number
  className?: string
}

type SelectedDrawerState = {
  selected: OrchestrationGraphNode | null
  model: OrchestrationNodeDrawerModel | null
  open: (() => void) | undefined
  message: (() => void) | undefined
  stopping: boolean
  stop: () => void
}

function useSelectedDrawerState(
  bot: Bot,
  graph: OrchestrationGraph,
  chats: readonly BotChatTreeChat[],
  selectedNodeId: string | null
): SelectedDrawerState {
  const target = useMemo(() => botTarget(bot), [bot])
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
  const attempts =
    worker && dispatch
      ? chatTreeWorkerAttempts(collectChatTreeWorkerChain(workers, chatTreeWorkerRowId(worker)))
      : []
  const model = selected
    ? buildNodeDrawerModel({
        graph,
        node: selected,
        attempts,
        canOpen: Boolean(open),
        canMessage: Boolean(message),
        canStop: stopDispatchId !== ''
      })
    : null
  return { selected, model, open, message, stopping, stop }
}

export function BotOrchestrationCanvas({
  bot,
  graph,
  chats,
  now,
  className
}: BotOrchestrationCanvasProps): React.JSX.Element {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const { selected, model, open, message, stopping, stop } = useSelectedDrawerState(
    bot,
    graph,
    chats,
    selectedNodeId
  )
  if (selectedNodeId !== null && selected === null) {
    setSelectedNodeId(null)
  }
  const activeSelectedNodeId = selected ? selected.id : null
  const drawerContent = model
    ? ({ close, restoreFocus }: OrchestrationDrawerControls): React.JSX.Element => (
        <OrchestrationNodeDrawer
          model={model}
          now={now}
          stopping={stopping}
          onAnswer={open}
          onOpenTerminal={open}
          onMessage={message}
          onStop={stop}
          onClose={close}
          onReturnFocus={restoreFocus}
        />
      )
    : null

  return (
    <OrchestrationCanvas
      graph={graph}
      selectedNodeId={activeSelectedNodeId}
      onSelectNode={setSelectedNodeId}
      now={now}
      className={className}
      drawer={{ width: ORCHESTRATION_DRAWER_WIDTH, content: drawerContent }}
    />
  )
}
