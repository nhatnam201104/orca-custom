import type { OrchestrationLayoutResult } from '../../../../../shared/bots/orchestration-graph-layout'
import {
  anyBehindControls,
  behindControls,
  centerRect,
  clampRectInside,
  computeLayoutContentBounds,
  controlsReservedHeight,
  controlsReservedWidth,
  expandRect,
  ORCHESTRATION_READABLE_MIN_ZOOM,
  rectWithin,
  safeRect,
  screenRect,
  type OrchestrationSafeRect,
  type OrchestrationViewportRect,
  type OrchestrationViewportTarget
} from './orchestration-canvas-viewport-geometry'
import {
  collectPriorityTiers,
  unionPriorityRects,
  type OrchestrationPriorityNode,
  type OrchestrationPriorityTiers
} from './orchestration-canvas-viewport-tiers'

export {
  ORCHESTRATION_CANVAS_MAX_ZOOM,
  ORCHESTRATION_CANVAS_MIN_ZOOM,
  ORCHESTRATION_DRAWER_WIDTH,
  drawerObstruction,
  type OrchestrationViewportTarget
} from './orchestration-canvas-viewport-geometry'

function fitZoom(rect: OrchestrationViewportRect, safe: OrchestrationSafeRect): number {
  const availW = Math.max(1, safe.right - safe.left)
  const availH = Math.max(1, safe.bottom - safe.top)
  return Math.min(availW / rect.width, availH / rect.height)
}

function clampDefaultZoom(zoom: number): number {
  return Math.min(1, Math.max(ORCHESTRATION_READABLE_MIN_ZOOM, zoom))
}

function windowCandidates(
  rect: OrchestrationViewportRect,
  zoom: number,
  safe: OrchestrationSafeRect
): OrchestrationViewportTarget[] {
  const centered = centerRect(rect, zoom, safe)
  const leftX = safe.left - rect.x * zoom
  const rightX = safe.right - (rect.x + rect.width) * zoom
  const topY = safe.top - rect.y * zoom
  const bottomY = safe.bottom - (rect.y + rect.height) * zoom
  return [
    { x: centered.x, y: centered.y, zoom },
    { x: leftX, y: topY, zoom },
    { x: rightX, y: topY, zoom },
    { x: leftX, y: bottomY, zoom },
    { x: rightX, y: bottomY, zoom }
  ]
}

function pickBestTierSubset(
  tier: readonly OrchestrationPriorityNode[],
  safe: OrchestrationSafeRect,
  paneHeight: number
): OrchestrationPriorityNode[] {
  const zoom = ORCHESTRATION_READABLE_MIN_ZOOM
  let best: OrchestrationPriorityNode[] = tier.length > 0 ? [tier[0]] : []
  let bestCount = -1
  let bestWaiting = -1
  for (const anchor of tier) {
    for (const candidate of windowCandidates(anchor.rect, zoom, safe)) {
      const captured: OrchestrationPriorityNode[] = []
      let waiting = 0
      for (const node of tier) {
        const onScreen = screenRect(node.rect, candidate)
        if (rectWithin(onScreen, safe) && !behindControls(onScreen, paneHeight)) {
          captured.push(node)
          if (node.waiting) {
            waiting += 1
          }
        }
      }
      if (captured.length > bestCount || (captured.length === bestCount && waiting > bestWaiting)) {
        bestCount = captured.length
        bestWaiting = waiting
        best = captured
      }
    }
  }
  return best
}

function selectFramedNodes(
  orderedTiers: readonly (readonly OrchestrationPriorityNode[])[],
  safe: OrchestrationSafeRect,
  paneHeight: number
): OrchestrationPriorityNode[] {
  let framed: OrchestrationPriorityNode[] = []
  let bounds: OrchestrationViewportRect | null = null
  for (const tier of orderedTiers) {
    if (tier.length === 0) {
      continue
    }
    const tierBounds = unionPriorityRects(tier)
    const combined = tierBounds ? expandRect(bounds, tierBounds) : bounds
    if (combined && fitZoom(combined, safe) >= ORCHESTRATION_READABLE_MIN_ZOOM) {
      framed = [...framed, ...tier]
      bounds = combined
      continue
    }
    if (framed.length === 0) {
      framed = pickBestTierSubset(tier, safe, paneHeight)
      bounds = unionPriorityRects(framed)
      continue
    }
    for (const node of tier) {
      const withNode = expandRect(bounds, node.rect)
      if (fitZoom(withNode, safe) >= ORCHESTRATION_READABLE_MIN_ZOOM) {
        framed = [...framed, node]
        bounds = withNode
      }
    }
  }
  return framed
}

function frameIdleGraph(
  all: OrchestrationViewportRect,
  owner: readonly OrchestrationPriorityNode[],
  safe: OrchestrationSafeRect
): OrchestrationViewportTarget {
  const zoom = clampDefaultZoom(fitZoom(all, safe))
  const availW = Math.max(1, safe.right - safe.left)
  const availH = Math.max(1, safe.bottom - safe.top)
  const centered = centerRect(all, zoom, safe)
  const start: OrchestrationViewportTarget = {
    x: all.width * zoom <= availW ? centered.x : safe.left - all.x * zoom,
    y: all.height * zoom <= availH ? centered.y : safe.top - all.y * zoom,
    zoom
  }
  const ownerRect = owner[0]?.rect
  if (!ownerRect) {
    return start
  }
  const clamped = clampRectInside(ownerRect, start, safe)
  return { x: clamped.x, y: clamped.y, zoom }
}

function frameActiveTiers(
  tiers: OrchestrationPriorityTiers,
  safe: OrchestrationSafeRect,
  paneHeight: number
): { viewport: OrchestrationViewportTarget; framedRects: OrchestrationViewportRect[] } | null {
  const framed = selectFramedNodes(
    [tiers.focus, tiers.attention, tiers.running, tiers.owner],
    safe,
    paneHeight
  )
  const bounds = unionPriorityRects(framed)
  if (!bounds) {
    return null
  }
  const zoom = clampDefaultZoom(fitZoom(bounds, safe))
  const centered = centerRect(bounds, zoom, safe)
  const clamped = clampRectInside(bounds, { x: centered.x, y: centered.y, zoom }, safe)
  return {
    viewport: { x: clamped.x, y: clamped.y, zoom },
    framedRects: framed.map((node) => node.rect)
  }
}

function shiftRightClearOfControls(
  framedRects: readonly OrchestrationViewportRect[],
  viewport: OrchestrationViewportTarget,
  safe: OrchestrationSafeRect,
  paneHeight: number
): OrchestrationViewportTarget | null {
  const clearX = controlsReservedWidth()
  let shift = 0
  let maxRight = Number.NEGATIVE_INFINITY
  for (const rect of framedRects) {
    const onScreen = screenRect(rect, viewport)
    maxRight = Math.max(maxRight, onScreen.x + onScreen.width)
    if (behindControls(onScreen, paneHeight)) {
      shift = Math.max(shift, clearX - onScreen.x)
    }
  }
  if (shift <= 0 || maxRight + shift > safe.right) {
    return null
  }
  const shifted = { ...viewport, x: viewport.x + shift }
  return anyBehindControls(framedRects, shifted, paneHeight) ? null : shifted
}

function frameTiersForSafe(
  tiers: OrchestrationPriorityTiers,
  all: OrchestrationViewportRect,
  safe: OrchestrationSafeRect,
  paneHeight: number
): { viewport: OrchestrationViewportTarget; framedRects: OrchestrationViewportRect[] } | null {
  const idle =
    tiers.focus.length === 0 && tiers.attention.length === 0 && tiers.running.length === 0
  if (idle) {
    return {
      viewport: frameIdleGraph(all, tiers.owner, safe),
      framedRects: tiers.owner.map((node) => node.rect)
    }
  }
  return frameActiveTiers(tiers, safe, paneHeight)
}

export function computeInitialOrchestrationViewport({
  layout,
  botSubCounts,
  paneWidth,
  paneHeight,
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
  const tiers = collectPriorityTiers(layout, focusNodeId)
  const baseSafe = safeRect(paneWidth, paneHeight, obstructedRight, 0)
  const initial = frameTiersForSafe(tiers, all, baseSafe, paneHeight)
  if (!initial) {
    return null
  }
  if (!anyBehindControls(initial.framedRects, initial.viewport, paneHeight)) {
    return initial.viewport
  }
  const shifted = shiftRightClearOfControls(
    initial.framedRects,
    initial.viewport,
    baseSafe,
    paneHeight
  )
  if (shifted) {
    return shifted
  }
  const liftedSafe = safeRect(paneWidth, paneHeight, obstructedRight, controlsReservedHeight())
  return frameTiersForSafe(tiers, all, liftedSafe, paneHeight)?.viewport ?? initial.viewport
}
