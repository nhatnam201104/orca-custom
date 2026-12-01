import { BaseEdge, getBezierPath, type Edge, type EdgeProps } from '@xyflow/react'
import type { OrchestrationEdgeData } from './orchestration-canvas-presentation'

export type OrchestrationFlowEdgeType = Edge<OrchestrationEdgeData, 'orchestrationEdge'>

export function OrchestrationCanvasEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data
}: EdgeProps<OrchestrationFlowEdgeType>): React.JSX.Element {
  const [edgePath] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition
  })
  return (
    <BaseEdge
      id={id}
      path={edgePath}
      className="orchestration-edge"
      data-kind={data?.edgeKind ?? 'delegate'}
      data-dimmed={data?.dimmed ? 'true' : undefined}
    />
  )
}
