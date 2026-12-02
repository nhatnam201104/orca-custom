import {
  isAttentionNodeStatus,
  type OrchestrationLayoutResult
} from '../../../../../shared/bots/orchestration-graph-layout'
import {
  OWNER_NODE_ID,
  type OrchestrationGraphNode
} from '../../../../../shared/bots/orchestration-graph-types'
import {
  anyBehindControls,
  behindControls,
  centerRect,
  clampRectInside,
  computeLayoutContentBounds,
  computeNodeVisualRect,
  controlsReservedHeight,
  expandRect,
  ORCHESTRATION_LEGIBLE_MIN_ZOOM,
  ORCHESTRATION_READABLE_MIN_ZOOM,
  rectWithin,
  safeRect,
  screenRect,
  type OrchestrationSafeRect,
  type OrchestrationViewportRect,
  type OrchestrationViewportTarget
} from './orchestration-canvas-viewport-geometry'

export {
  ORCHESTRATION_CANVAS_MAX_ZOOM,
  ORCHESTRATION_CANVAS_MIN_ZOOM,
  ORCHESTRATION_DRAWER_WIDTH,
  drawerObstruction,
  type OrchestrationViewportTarget
} from './orchestration-canvas-viewport-geometry'

function needsOwnerAttention(node: OrchestrationGraphNode): boolean {
  if (node.kind === 'worker' || node.kind === 'reviewer') {
    return isAttentionNodeStatus(node.status)
  }
  return node.kind === 'chat' && node.status === 'asking'
}

function isOpenForItsHost(node: OrchestrationGraphNode): boolean {
  return (
    (node.kind === 'worker' || node.kind === 'reviewer') &&
    (node.status === 'working' || node.status === 'unverifiable')
  )
}

function countFullyShown(
  mustSee: ReadonlyMap<string, OrchestrationViewportRect>,
  viewport: OrchestrationViewportTarget,
  safe: OrchestrationSafeRect,
  paneHeight: number
): number {
  let score = 0
  for (const [id, rect] of mustSee) {
    const onScreen = screenRect(rect, viewport)
    if (rectWithin(onScreen, safe) && !behindControls(onScreen, paneHeight)) {
      score += id === OWNER_NODE_ID ? 1 : 2
    }
  }
  return score
}

function bestWindow(
  mustSee: ReadonlyMap<string, OrchestrationViewportRect>,
  zoom: number,
  safe: OrchestrationSafeRect,
  paneHeight: number
): OrchestrationViewportTarget {
  let best: OrchestrationViewportTarget = { x: safe.left, y: safe.top, zoom }
  let bestScore = -1
  for (const rect of mustSee.values()) {
    const centered = centerRect(rect, zoom, safe)
    const clamped = clampRectInside(rect, { x: centered.x, y: centered.y, zoom }, safe)
    const viewport = { x: clamped.x, y: clamped.y, zoom }
    const score = countFullyShown(mustSee, viewport, safe, paneHeight)
    if (score > bestScore) {
      bestScore = score
      best = viewport
    }
  }
  return best
}

function fitZoom(rect: OrchestrationViewportRect, availW: number, availH: number): number {
  return Math.min(availW / rect.width, availH / rect.height)
}

function activeFrameZoom(fitShould: number, fitMust: number, readable: boolean): number {
  const floor = readable ? ORCHESTRATION_READABLE_MIN_ZOOM : ORCHESTRATION_LEGIBLE_MIN_ZOOM
  if (fitShould >= floor) {
    return Math.min(1, fitShould)
  }
  if (readable) {
    return fitMust >= floor ? floor : Math.max(ORCHESTRATION_LEGIBLE_MIN_ZOOM, fitMust)
  }
  return Math.max(ORCHESTRATION_LEGIBLE_MIN_ZOOM, Math.min(1, fitMust))
}

export function computeInitialOrchestrationViewport({
  layout,
  botSubCounts,
  paneWidth,
  paneHeight,
  bigGraph = false,
  focusNodeId = null,
  obstructedRight = 0
}: {
  layout: OrchestrationLayoutResult
  botSubCounts: ReadonlyMap<string, number>
  paneWidth: number
  paneHeight: number
  bigGraph?: boolean
  focusNodeId?: string | null
  obstructedRight?: number
}): OrchestrationViewportTarget | null {
  if (paneWidth <= 0 || paneHeight <= 0) {
    return null
  }
  const all = computeLayoutContentBounds(layout, botSubCounts)
  if (!all) {
    return null
  }

  const mustSee = new Map<string, OrchestrationViewportRect>()
  const active = new Map<string, OrchestrationViewportRect>()
  for (const node of layout.visibleNodes) {
    const box = layout.positions.get(node.id)
    if (!box) {
      continue
    }
    const rect = computeNodeVisualRect(node, box)
    if (node.id === OWNER_NODE_ID || needsOwnerAttention(node)) {
      mustSee.set(node.id, rect)
    }
    if (needsOwnerAttention(node) || isOpenForItsHost(node)) {
      active.set(node.id, rect)
    }
  }
  const focusNode = focusNodeId
    ? layout.visibleNodes.find((node) => node.id === focusNodeId)
    : undefined
  const focusBox = focusNode ? layout.positions.get(focusNode.id) : undefined
  if (focusNode && focusBox) {
    mustSee.set(focusNode.id, computeNodeVisualRect(focusNode, focusBox))
  }
  let mustBounds: OrchestrationViewportRect | null = null
  for (const rect of mustSee.values()) {
    mustBounds = expandRect(mustBounds, rect)
  }
  if (!mustBounds) {
    return null
  }

  const frame = (reserveBottom: number): OrchestrationViewportTarget => {
    const safe = safeRect(paneWidth, paneHeight, obstructedRight, reserveBottom)
    const availW = Math.max(1, safe.right - safe.left)
    const availH = Math.max(1, safe.bottom - safe.top)
    let zoom: number
    let target: OrchestrationViewportRect
    if (active.size === 0 && !focusBox) {
      const fitX = availW / all.width
      const fitBoth = Math.min(fitX, availH / all.height)
      zoom =
        fitBoth >= 1
          ? 1
          : bigGraph
            ? Math.max(ORCHESTRATION_LEGIBLE_MIN_ZOOM, fitBoth)
            : fitX >= ORCHESTRATION_READABLE_MIN_ZOOM
              ? Math.max(ORCHESTRATION_READABLE_MIN_ZOOM, fitBoth)
              : Math.max(ORCHESTRATION_LEGIBLE_MIN_ZOOM, fitX)
      target = all
    } else {
      target = mustBounds
      for (const rect of active.values()) {
        target = expandRect(target, rect)
      }
      const fitShould = fitZoom(target, availW, availH)
      const fitMust = fitZoom(mustBounds, availW, availH)
      zoom = activeFrameZoom(fitShould, fitMust, !bigGraph)
    }
    if (mustBounds.width * zoom > availW || mustBounds.height * zoom > availH) {
      return bestWindow(mustSee, zoom, safe, paneHeight)
    }
    const scaledW = target.width * zoom
    const scaledH = target.height * zoom
    const centered = centerRect(target, zoom, safe)
    const start = {
      x: scaledW <= availW ? centered.x : safe.left - target.x * zoom,
      y: scaledH <= availH ? centered.y : safe.top - target.y * zoom,
      zoom
    }
    const clamped = clampRectInside(mustBounds, start, safe)
    return { x: clamped.x, y: clamped.y, zoom }
  }

  const framed = frame(0)
  if (anyBehindControls(mustSee.values(), framed, paneHeight)) {
    return frame(controlsReservedHeight())
  }
  return framed
}
