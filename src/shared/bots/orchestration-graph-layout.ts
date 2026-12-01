import {
  OWNER_NODE_ID,
  type OrchestrationGraph,
  type OrchestrationGraphEdge,
  type OrchestrationGraphNode
} from './orchestration-graph-types'

export {
  getDefaultCollapsedNodeIds,
  isBigOrchestrationGraph,
  ORCHESTRATION_BIG_GRAPH_NODE_THRESHOLD
} from './orchestration-graph-collapse'

export {
  computeOrchestrationStats,
  computeSubtreeFilterMatches,
  isAttentionNodeStatus,
  isRunningNodeStatus,
  nodeMatchesOrchestrationFilter,
  type OrchestrationFilter,
  type OrchestrationStats
} from './orchestration-graph-filter'

export const ORCHESTRATION_COLUMN_X = [0, 210, 520, 740, 980] as const
export const ORCHESTRATION_DEEP_COLUMN_STEP = 240
export const ORCHESTRATION_ROW_HEIGHT = 146
export const ORCHESTRATION_BOT_SUB_GAP = 92
export const ORCHESTRATION_BOT_SUB_CLEARANCE = 56
export const ORCHESTRATION_GROUP_GAP = 16
export const ORCHESTRATION_NODE_WIDTH = 64
export const ORCHESTRATION_BOT_NODE_WIDTH = 196
export const ORCHESTRATION_NODE_HEIGHT = 64
export const ORCHESTRATION_SUB_NODE_SIZE = 52
export const ORCHESTRATION_SUB_STEP_X = 92

export type OrchestrationNodeBox = {
  x: number
  y: number
  width: number
  height: number
}

export type OrchestrationSubNodePosition = {
  x: number
  y: number
  portX: number
}

export type OrchestrationLayoutOptions = {
  collapsedIds?: ReadonlySet<string>
  botSubCounts?: ReadonlyMap<string, number>
}

export type OrchestrationLayoutResult = {
  positions: Map<string, OrchestrationNodeBox>
  visibleNodes: OrchestrationGraphNode[]
  visibleEdges: OrchestrationGraphEdge[]
  childCounts: Map<string, number>
  descendantCounts: Map<string, number>
}

export function columnXForDepth(depth: number): number {
  if (depth < 0) {
    return 0
  }
  if (depth < ORCHESTRATION_COLUMN_X.length) {
    return ORCHESTRATION_COLUMN_X[depth] ?? 0
  }
  const last = ORCHESTRATION_COLUMN_X.at(-1) ?? 0
  return last + (depth - (ORCHESTRATION_COLUMN_X.length - 1)) * ORCHESTRATION_DEEP_COLUMN_STEP
}

export function nodeWidthForKind(kind: OrchestrationGraphNode['kind']): number {
  return kind === 'bot' ? ORCHESTRATION_BOT_NODE_WIDTH : ORCHESTRATION_NODE_WIDTH
}

export function computeSubNodePositions(
  botX: number,
  botY: number,
  count: number
): OrchestrationSubNodePosition[] {
  if (count <= 0) {
    return []
  }
  const step = ORCHESTRATION_BOT_NODE_WIDTH / (count + 1)
  const y = botY + ORCHESTRATION_NODE_HEIGHT + ORCHESTRATION_BOT_SUB_GAP - 30
  const result: OrchestrationSubNodePosition[] = []
  for (let i = 0; i < count; i += 1) {
    const portX = botX + step * (i + 1)
    const x =
      botX +
      (i - (count - 1) / 2) * ORCHESTRATION_SUB_STEP_X +
      ORCHESTRATION_BOT_NODE_WIDTH / 2 -
      ORCHESTRATION_SUB_NODE_SIZE / 2
    result.push({ x, y, portX })
  }
  return result
}

function buildGraphChildrenMap(graph: OrchestrationGraph): {
  nodeById: Map<string, OrchestrationGraphNode>
  childrenByParent: Map<string, OrchestrationGraphNode[]>
} {
  const nodeById = new Map<string, OrchestrationGraphNode>()
  for (const node of graph.nodes) {
    nodeById.set(node.id, node)
  }
  const childrenByParent = new Map<string, OrchestrationGraphNode[]>()
  for (const node of graph.nodes) {
    if (node.parentId === null || !nodeById.has(node.parentId)) {
      continue
    }
    const list = childrenByParent.get(node.parentId)
    if (list) {
      list.push(node)
    } else {
      childrenByParent.set(node.parentId, [node])
    }
  }
  return { nodeById, childrenByParent }
}

function computeDescendantCounts(
  graph: OrchestrationGraph,
  childrenByParent: ReadonlyMap<string, readonly OrchestrationGraphNode[]>
): Map<string, number> {
  const descendantCounts = new Map<string, number>()
  const visitState = new Map<string, 'on-stack' | 'finalized'>()
  const stackIds: string[] = []
  const stackExpanded: boolean[] = []

  for (const root of graph.nodes) {
    if (visitState.has(root.id)) {
      continue
    }
    stackIds.push(root.id)
    stackExpanded.push(false)

    while (stackIds.length > 0) {
      const nodeId = stackIds.pop()
      const expanded = stackExpanded.pop()
      if (nodeId === undefined) {
        continue
      }
      if (!expanded) {
        if (visitState.has(nodeId)) {
          continue
        }
        visitState.set(nodeId, 'on-stack')
        stackIds.push(nodeId)
        stackExpanded.push(true)
        const children = childrenByParent.get(nodeId)
        if (children) {
          for (let i = children.length - 1; i >= 0; i -= 1) {
            const child = children[i]
            if (child && !visitState.has(child.id)) {
              stackIds.push(child.id)
              stackExpanded.push(false)
            }
          }
        }
        continue
      }

      let total = 0
      for (const child of childrenByParent.get(nodeId) ?? []) {
        if (visitState.get(child.id) === 'finalized') {
          total += 1 + (descendantCounts.get(child.id) ?? 0)
        }
      }
      descendantCounts.set(nodeId, total)
      visitState.set(nodeId, 'finalized')
    }
  }

  return descendantCounts
}

type PlaceFrame = {
  node: OrchestrationGraphNode
  entered: boolean
  visibleChildren: OrchestrationGraphNode[]
}

export function layoutOrchestrationGraph(
  graph: OrchestrationGraph,
  options: OrchestrationLayoutOptions = {}
): OrchestrationLayoutResult {
  const collapsedIds = options.collapsedIds ?? new Set<string>()
  const { nodeById, childrenByParent } = buildGraphChildrenMap(graph)
  const positions = new Map<string, OrchestrationNodeBox>()
  const visibleNodes: OrchestrationGraphNode[] = []
  const visibleIds = new Set<string>()
  const childCounts = new Map<string, number>()

  for (const node of graph.nodes) {
    childCounts.set(node.id, childrenByParent.get(node.id)?.length ?? 0)
  }

  const descendantCounts = computeDescendantCounts(graph, childrenByParent)
  let cursor = 0

  function finalizeNodePlacement(node: OrchestrationGraphNode, y: number): void {
    if (node.kind === 'bot') {
      const subCount = options.botSubCounts?.get(node.id) ?? 2
      if (subCount > 0) {
        const needed =
          y +
          ORCHESTRATION_NODE_HEIGHT +
          ORCHESTRATION_BOT_SUB_GAP +
          ORCHESTRATION_BOT_SUB_CLEARANCE
        if (cursor < needed) {
          cursor = needed
        }
      }
    }
    if (node.depth === 1) {
      cursor += ORCHESTRATION_GROUP_GAP
    }
    positions.set(node.id, {
      x: columnXForDepth(node.depth),
      y,
      width: nodeWidthForKind(node.kind),
      height: ORCHESTRATION_NODE_HEIGHT
    })
  }

  function placeSubtree(startNode: OrchestrationGraphNode): void {
    const stack: PlaceFrame[] = [{ node: startNode, entered: false, visibleChildren: [] }]

    while (stack.length > 0) {
      const frame = stack.pop()
      if (!frame) {
        continue
      }
      const { node } = frame
      if (!frame.entered) {
        if (visibleIds.has(node.id)) {
          continue
        }
        visibleIds.add(node.id)
        visibleNodes.push(node)

        const allChildren = childrenByParent.get(node.id) ?? []
        const visibleChildren = collapsedIds.has(node.id)
          ? []
          : allChildren.filter((child) => !visibleIds.has(child.id))

        if (visibleChildren.length === 0) {
          const y = cursor
          cursor += ORCHESTRATION_ROW_HEIGHT
          finalizeNodePlacement(node, y)
          continue
        }

        stack.push({ node, entered: true, visibleChildren })
        for (let i = visibleChildren.length - 1; i >= 0; i -= 1) {
          const child = visibleChildren[i]
          if (child) {
            stack.push({ node: child, entered: false, visibleChildren: [] })
          }
        }
        continue
      }

      let firstChildY: number | undefined
      let lastChildY: number | undefined
      for (const child of frame.visibleChildren) {
        const childPos = positions.get(child.id)
        if (childPos !== undefined) {
          if (firstChildY === undefined) {
            firstChildY = childPos.y
          }
          lastChildY = childPos.y
        }
      }
      let y: number
      if (firstChildY === undefined || lastChildY === undefined) {
        y = cursor
        cursor += ORCHESTRATION_ROW_HEIGHT
      } else {
        y = (firstChildY + lastChildY) / 2
      }
      finalizeNodePlacement(node, y)
    }
  }

  const root = nodeById.get(OWNER_NODE_ID) ?? graph.nodes[0]
  if (root) {
    placeSubtree(root)
  }
  for (const node of graph.nodes) {
    if (!visibleIds.has(node.id) && (node.parentId === null || !nodeById.has(node.parentId))) {
      placeSubtree(node)
    }
  }

  const visibleEdges = graph.edges.filter(
    (edge) => visibleIds.has(edge.from) && visibleIds.has(edge.to) && !collapsedIds.has(edge.from)
  )

  return { positions, visibleNodes, visibleEdges, childCounts, descendantCounts }
}
