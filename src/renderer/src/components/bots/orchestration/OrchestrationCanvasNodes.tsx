import { createContext, useContext } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import {
  Bot,
  Box,
  Code2,
  Database,
  FileText,
  Folder,
  GitPullRequest,
  Search,
  ShieldCheck,
  Split,
  User,
  Wrench
} from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import {
  ORCHESTRATION_BOT_NODE_WIDTH,
  isRunningNodeStatus
} from '../../../../../shared/bots/orchestration-graph-layout'
import {
  ORCHESTRATION_PHASES,
  type OrchestrationGraphNode,
  type OrchestrationGraphNodeStatus
} from '../../../../../shared/bots/orchestration-graph-model'
import {
  formatOrchestrationNodeDisplayTitle,
  formatOrchestrationPhaseLabel,
  formatOrchestrationStatusLabel,
  formatRelativeActivityTime,
  resolveModelFamily,
  resolveWorkerIconKind,
  type OrchestrationBotSubNode,
  type OrchestrationNodeData,
  type OrchestrationSubNodeData
} from './orchestration-canvas-presentation'

export type OrchestrationFlowNodeType = Node<OrchestrationNodeData, 'orchestrationNode'>
export type OrchestrationSubFlowNodeType = Node<OrchestrationSubNodeData, 'orchestrationSubNode'>

export const OrchestrationFoldContext = createContext<(nodeId: string) => void>(() => {})

function statusGlyph(status: OrchestrationGraphNodeStatus): string {
  switch (status) {
    case 'completed':
    case 'pass':
      return '✓'
    case 'failed':
    case 'fail':
      return '✕'
    case 'asking':
    case 'unverifiable':
      return '?'
    case 'stopped':
      return '■'
    case 'working':
    case 'idle':
      return ''
  }
}

function WorkerGlyph({ node }: { node: OrchestrationGraphNode }): React.JSX.Element {
  const iconKind = resolveWorkerIconKind(node)
  switch (iconKind) {
    case 'check':
      return <ShieldCheck className="size-[26px]" strokeWidth={1.8} />
    case 'pr':
      return <GitPullRequest className="size-[26px]" strokeWidth={1.8} />
    case 'search':
      return <Search className="size-[26px]" strokeWidth={1.8} />
    case 'doc':
      return <FileText className="size-[26px]" strokeWidth={1.8} />
    case 'db':
      return <Database className="size-[26px]" strokeWidth={1.8} />
    case 'code':
      return <Code2 className="size-[26px]" strokeWidth={1.8} />
  }
}

function SubNodeGlyph({
  iconKind
}: {
  iconKind: OrchestrationBotSubNode['iconKind']
}): React.JSX.Element {
  switch (iconKind) {
    case 'model':
      return <Box className="size-[22px]" strokeWidth={1.8} />
    case 'memory':
      return <Database className="size-[22px]" strokeWidth={1.8} />
    case 'skill':
      return <Wrench className="size-[22px]" strokeWidth={1.8} />
  }
}

function ChatPhaseStepper({
  node,
  chatNote
}: {
  node: OrchestrationGraphNode
  chatNote: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const phaseIndex = node.aggregates.phaseIndex
  if (phaseIndex === null) {
    return null
  }
  const activePhase = ORCHESTRATION_PHASES[phaseIndex]
  const phaseName = activePhase ? formatOrchestrationPhaseLabel(activePhase, t) : ''
  const isGate = node.aggregates.gate
  const isLive = isRunningNodeStatus(node.status) || node.aggregates.running > 0
  const isFinalCompleted =
    phaseIndex === ORCHESTRATION_PHASES.length - 1 &&
    !isLive &&
    !isGate &&
    node.status === 'completed'
  const note =
    chatNote ??
    node.progressNote ??
    (isGate ? t('bots.orchestration.phaseGateNote', 'waiting for your approval') : null)
  const labelText = isFinalCompleted
    ? `${t('bots.orchestration.phaseDonePrefix', 'Done')} ${phaseIndex + 1}/${ORCHESTRATION_PHASES.length}${note ? ` · ${note}` : ` · ${phaseName}`}`
    : `${phaseIndex + 1}/${ORCHESTRATION_PHASES.length} · ${phaseName}${note ? ` · ${note}` : ''}`

  return (
    <>
      <div className="orchestration-phase-steps">
        {ORCHESTRATION_PHASES.map((phase, index) => {
          const segState =
            index < phaseIndex
              ? 'done'
              : index === phaseIndex
                ? isGate
                  ? 'gate'
                  : isLive
                    ? 'cur'
                    : 'done'
                : 'todo'
          return <span key={phase} className="orchestration-phase-step" data-seg={segState} />
        })}
      </div>
      <div
        className="orchestration-phase-label"
        data-gate={isGate ? 'true' : undefined}
        title={labelText}
      >
        {labelText}
      </div>
    </>
  )
}

function FoldButton({
  nodeId,
  childCount,
  collapsed
}: {
  nodeId: string
  childCount: number
  collapsed: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const toggleFold = useContext(OrchestrationFoldContext)
  if (childCount <= 0) {
    return null
  }
  const title = collapsed
    ? t('bots.orchestration.unfoldBranch', 'Unfold branch')
    : t('bots.orchestration.foldBranch', 'Fold branch')
  return (
    <button
      type="button"
      className="orchestration-fold-btn nodrag nopan"
      title={title}
      aria-label={title}
      aria-expanded={!collapsed}
      onClick={(event) => {
        event.stopPropagation()
        toggleFold(nodeId)
      }}
    >
      {collapsed ? `+${childCount}` : '‹'}
    </button>
  )
}

export function OrchestrationFlowNode({
  data
}: NodeProps<OrchestrationFlowNodeType>): React.JSX.Element {
  const t = useTranslate()
  const { node, childCount, collapsed, dimmed, selected, subtitle, chatNote, subs, now } = data
  const family = resolveModelFamily(node.agent, node.model)
  const isDispatch = node.kind === 'worker' || node.kind === 'reviewer'

  const displayTitle = formatOrchestrationNodeDisplayTitle(node, t)
  const botSubtitle =
    subtitle ??
    ([node.agent, node.model].filter(Boolean).join(' · ') ||
      t('bots.orchestration.botLeadSub', 'bot lead'))

  const metaLine =
    node.kind === 'owner'
      ? (subtitle ?? t('bots.orchestration.ownerSub', 'owner'))
      : node.kind === 'chat'
        ? (subtitle ?? t('bots.orchestration.chatSub', 'chat'))
        : node.kind === 'group'
          ? (subtitle ?? t('bots.orchestration.unknownParentSub', 'older worker / cleared chat'))
          : [node.agent, node.model].filter(Boolean).join(' · ')

  const statusText = isDispatch ? formatOrchestrationStatusLabel(node.status, t) : null
  const timeText = isDispatch ? formatRelativeActivityTime(node.lastActivityAt, now, t) : null
  const attemptsText = isDispatch && node.attempts > 1 ? `×${node.attempts}` : null
  const stateLine = [statusText, timeText, attemptsText].filter(Boolean).join(' · ')

  return (
    <div
      className="orchestration-node"
      data-kind={node.kind}
      data-status={node.status}
      data-dimmed={dimmed ? 'true' : undefined}
      data-selected={selected ? 'true' : undefined}
      data-node-id={node.id}
    >
      {node.depth > 0 ? (
        <Handle
          id="target-left"
          type="target"
          position={Position.Left}
          className="orchestration-port-handle"
          style={{ top: 50 }}
          isConnectable={false}
        />
      ) : null}

      {node.kind === 'bot' ? (
        <div className="orchestration-node-box">
          <span className="orchestration-family-icon flex shrink-0" data-family={family}>
            <Bot className="size-7" strokeWidth={1.8} />
          </span>
          <div className="min-w-0 flex-1 pr-3 text-left">
            <div
              className="truncate text-sm font-semibold leading-tight text-foreground"
              title={displayTitle}
            >
              {displayTitle}
            </div>
            <div className="truncate text-xs text-muted-foreground" title={botSubtitle}>
              {botSubtitle}
            </div>
          </div>
          <span className="absolute top-0.5 right-1.5 text-xs text-muted-foreground tabular-nums">
            {childCount}
          </span>
          <FoldButton nodeId={node.id} childCount={childCount} collapsed={collapsed} />
          {subs.map((sub, index) => {
            const leftPx = (ORCHESTRATION_BOT_NODE_WIDTH / (subs.length + 1)) * (index + 1)
            return (
              <span key={sub.id} className="contents">
                <Handle
                  id={`sub-${sub.id}`}
                  type="source"
                  position={Position.Bottom}
                  className="orchestration-diamond-handle"
                  style={{ left: leftPx, bottom: 0 }}
                  isConnectable={false}
                />
                <span className="orchestration-port-label" style={{ left: leftPx }}>
                  {sub.portLabel}
                </span>
              </span>
            )
          })}
        </div>
      ) : (
        <>
          <div className="orchestration-node-box">
            {isDispatch && node.phase ? (
              <span className="orchestration-phase-tag">
                {formatOrchestrationPhaseLabel(node.phase, t)}
              </span>
            ) : null}
            <span className="orchestration-family-icon flex" data-family={family}>
              {node.kind === 'owner' ? (
                <User className="size-[26px]" strokeWidth={1.8} />
              ) : node.kind === 'chat' ? (
                <Split className="size-[26px] rotate-90" strokeWidth={1.8} />
              ) : node.kind === 'group' ? (
                <Folder className="size-[26px]" strokeWidth={1.8} strokeDasharray="3 2" />
              ) : (
                <WorkerGlyph node={node} />
              )}
            </span>
            {isDispatch ? (
              <span className="orchestration-status-dot" data-status={node.status}>
                {statusGlyph(node.status)}
              </span>
            ) : null}
            {node.depth > 0 ? (
              <FoldButton nodeId={node.id} childCount={childCount} collapsed={collapsed} />
            ) : null}
          </div>
          <div className="orchestration-node-label">
            <div className="orchestration-node-title" title={displayTitle}>
              {displayTitle}
            </div>
            {metaLine ? (
              <div className="orchestration-node-meta" title={metaLine}>
                {metaLine}
              </div>
            ) : null}
            {stateLine ? (
              <div className="orchestration-node-state" data-status={node.status} title={stateLine}>
                {stateLine}
              </div>
            ) : null}
            {node.kind === 'chat' ? <ChatPhaseStepper node={node} chatNote={chatNote} /> : null}
          </div>
        </>
      )}

      {childCount > 0 && !collapsed ? (
        <Handle
          id="source-right"
          type="source"
          position={Position.Right}
          className="orchestration-port-handle"
          style={{ top: 50 }}
          isConnectable={false}
        />
      ) : null}
    </div>
  )
}

export function OrchestrationSubFlowNode({
  data
}: NodeProps<OrchestrationSubFlowNodeType>): React.JSX.Element {
  const { sub, dimmed } = data
  return (
    <div
      className="orchestration-node"
      data-kind="sub"
      data-dimmed={dimmed ? 'true' : undefined}
      data-sub-id={sub.id}
    >
      <Handle
        id="target-top"
        type="target"
        position={Position.Top}
        className="orchestration-sub-handle"
        style={{ top: 18 }}
        isConnectable={false}
      />
      <div className="orchestration-node-box">
        <SubNodeGlyph iconKind={sub.iconKind} />
      </div>
      <div className="orchestration-node-label">
        <div className="orchestration-node-title" title={sub.name}>
          {sub.name}
        </div>
      </div>
    </div>
  )
}
