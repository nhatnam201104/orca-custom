import {
  ORCHESTRATION_NODE_HEIGHT,
  ORCHESTRATION_NODE_WIDTH
} from '../../../../../shared/bots/orchestration-graph-layout'
import type { OrchestrationLayoutResult } from '../../../../../shared/bots/orchestration-graph-layout'
import { OWNER_NODE_ID } from '../../../../../shared/bots/orchestration-graph-types'
import {
  centerRect,
  computeLayoutContentBounds,
  computeNodeVisualRect,
  drawerObstruction,
  ORCHESTRATION_LEGIBLE_MIN_ZOOM,
  rectWithin,
  safeRect,
  screenRect,
  type OrchestrationViewportRect,
  type OrchestrationViewportTarget
} from './orchestration-canvas-viewport-geometry'

function collectSubtreeIds(layout: OrchestrationLayoutResult, nodeId: string): Set<string> {
  const childrenByParent = new Map<string, string[]>()
  for (const node of layout.visibleNodes) {
    if (node.parentId === null) {
      continue
    }
    const siblings = childrenByParent.get(node.parentId)
    if (siblings) {
      siblings.push(node.id)
    } else {
      childrenByParent.set(node.parentId, [node.id])
    }
  }
  const ids = new Set<string>([nodeId])
  const queue = [nodeId]
  while (queue.length > 0) {
    const current = queue.pop()
    if (current === undefined) {
      continue
    }
    for (const child of childrenByParent.get(current) ?? []) {
      if (!ids.has(child)) {
        ids.add(child)
        queue.push(child)
      }
    }
  }
  return ids
}

function revealBounds({
  bounds,
  anchor,
  currentViewport,
  paneWidth,
  paneHeight,
  obstructedRight
}: {
  bounds: OrchestrationViewportRect
  anchor?: OrchestrationViewportRect | null
  currentViewport: OrchestrationViewportTarget
  paneWidth: number
  paneHeight: number
  obstructedRight: number
}): OrchestrationViewportTarget | null {
  const safe = safeRect(paneWidth, paneHeight, obstructedRight, 0)
  if (
    safe.right - safe.left < ORCHESTRATION_NODE_WIDTH ||
    safe.bottom - safe.top < ORCHESTRATION_NODE_HEIGHT
  ) {
    return null
  }
  const availW = Math.max(1, safe.right - safe.left)
  const availH = Math.max(1, safe.bottom - safe.top)
  const { x: vx, y: vy, zoom } = currentViewport
  if (rectWithin(screenRect(bounds, currentViewport), safe)) {
    return null
  }

  const onScreen = screenRect(bounds, currentViewport)
  if (onScreen.width <= availW && onScreen.height <= availH) {
    let nextX = vx
    let nextY = vy
    if (onScreen.x < safe.left) {
      nextX += safe.left - onScreen.x
    } else if (onScreen.x + onScreen.width > safe.right) {
      nextX -= onScreen.x + onScreen.width - safe.right
    }
    if (onScreen.y < safe.top) {
      nextY += safe.top - onScreen.y
    } else if (onScreen.y + onScreen.height > safe.bottom) {
      nextY -= onScreen.y + onScreen.height - safe.bottom
    }
    return { x: nextX, y: nextY, zoom }
  }

  const fit = Math.min(availW / bounds.width, availH / bounds.height)
  const floor = Math.min(zoom, ORCHESTRATION_LEGIBLE_MIN_ZOOM)
  const nextZoom = fit >= floor ? Math.min(zoom, fit) : zoom
  if (bounds.width * nextZoom <= availW && bounds.height * nextZoom <= availH) {
    const centered = centerRect(bounds, nextZoom, safe)
    return { x: centered.x, y: centered.y, zoom: nextZoom }
  }
  const centered = centerRect(anchor ?? bounds, nextZoom, safe)
  return { x: centered.x, y: centered.y, zoom: nextZoom }
}

export function computeUnfoldRevealViewport({
  nodeId,
  layout,
  botSubCounts,
  currentViewport,
  paneWidth,
  paneHeight,
  obstructedRight = 0
}: {
  nodeId: string
  layout: OrchestrationLayoutResult
  botSubCounts: ReadonlyMap<string, number>
  currentViewport: OrchestrationViewportTarget
  paneWidth: number
  paneHeight: number
  obstructedRight?: number
}): OrchestrationViewportTarget | null {
  if (paneWidth <= 0 || paneHeight <= 0 || !layout.positions.has(nodeId)) {
    return null
  }
  const bounds = computeLayoutContentBounds(layout, botSubCounts, collectSubtreeIds(layout, nodeId))
  if (!bounds) {
    return null
  }
  const node = layout.visibleNodes.find((candidate) => candidate.id === nodeId)
  const box = layout.positions.get(nodeId)
  return revealBounds({
    bounds,
    anchor: node && box ? computeNodeVisualRect(node, box) : null,
    currentViewport,
    paneWidth,
    paneHeight,
    obstructedRight
  })
}

export function computeNodesRevealViewport({
  nodeIds,
  layout,
  botSubCounts,
  currentViewport,
  paneWidth,
  paneHeight,
  obstructedRight = 0
}: {
  nodeIds: readonly string[]
  layout: OrchestrationLayoutResult
  botSubCounts: ReadonlyMap<string, number>
  currentViewport: OrchestrationViewportTarget
  paneWidth: number
  paneHeight: number
  obstructedRight?: number
}): OrchestrationViewportTarget | null {
  if (paneWidth <= 0 || paneHeight <= 0) {
    return null
  }
  const bounds = computeLayoutContentBounds(layout, botSubCounts, new Set(nodeIds))
  if (!bounds) {
    return null
  }
  return revealBounds({
    bounds,
    currentViewport,
    paneWidth,
    paneHeight,
    obstructedRight
  })
}

export function computeSelectionRevealViewport({
  nodeId,
  drawerWidth,
  layout,
  botSubCounts,
  currentViewport,
  paneWidth,
  paneHeight
}: {
  nodeId: string | null
  drawerWidth: number
  layout: OrchestrationLayoutResult
  botSubCounts: ReadonlyMap<string, number>
  currentViewport: OrchestrationViewportTarget
  paneWidth: number
  paneHeight: number
}): OrchestrationViewportTarget | null {
  const view = { layout, botSubCounts, currentViewport, paneWidth, paneHeight }
  if (nodeId === null) {
    return drawerWidth > 0
      ? computeNodesRevealViewport({ ...view, nodeIds: [OWNER_NODE_ID] })
      : null
  }
  return computeNodesRevealViewport({
    ...view,
    nodeIds: [nodeId],
    obstructedRight: drawerObstruction(drawerWidth, paneWidth)
  })
}
