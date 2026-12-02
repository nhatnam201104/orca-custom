import {
  computeSubNodePositions,
  ORCHESTRATION_NODE_HEIGHT,
  type OrchestrationLayoutResult,
  type OrchestrationNodeBox
} from '../../../../../shared/bots/orchestration-graph-layout'
import type { OrchestrationGraphNode } from '../../../../../shared/bots/orchestration-graph-types'

export type OrchestrationViewportRect = {
  x: number
  y: number
  width: number
  height: number
}

export type OrchestrationViewportTarget = {
  x: number
  y: number
  zoom: number
}

export type OrchestrationSafeRect = { left: number; top: number; right: number; bottom: number }

export const ORCHESTRATION_LEGIBLE_MIN_ZOOM = 0.6
export const ORCHESTRATION_READABLE_MIN_ZOOM = 0.92
export const ORCHESTRATION_CANVAS_MIN_ZOOM = 0.08
export const ORCHESTRATION_CANVAS_MAX_ZOOM = 2.2
export const ORCHESTRATION_DRAWER_WIDTH = 300
export const ORCHESTRATION_DRAWER_MIN_CANVAS_WIDTH = 200
export const ORCHESTRATION_CONTROLS_INSET = {
  left: 12,
  bottom: 12,
  width: 98,
  height: 30
} as const

const LABEL_HALF_WIDTH = 82
const TOP_PHASE_TAG_OVERHANG = 18
const FOLD_BUTTON_OVERHANG = 18
const DEFAULT_BOTTOM_LABEL_HEIGHT = 68
const CHAT_BOTTOM_LABEL_HEIGHT = 92
const SUB_NODE_SIZE = 52
const SUB_NODE_LABEL_HALF_WIDTH = 55
const SUB_NODE_BOTTOM_HEIGHT = 24
const PAD_X = 28
const PAD_Y = 20
const CONTROLS_GAP = 10

export function expandRect(
  current: OrchestrationViewportRect | null,
  next: OrchestrationViewportRect
): OrchestrationViewportRect {
  if (current === null) {
    return next
  }
  const minX = Math.min(current.x, next.x)
  const minY = Math.min(current.y, next.y)
  const maxX = Math.max(current.x + current.width, next.x + next.width)
  const maxY = Math.max(current.y + current.height, next.y + next.height)
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

export function computeNodeVisualRect(
  node: OrchestrationGraphNode,
  box: OrchestrationNodeBox
): OrchestrationViewportRect {
  const centerX = box.x + box.width / 2
  const minX = node.kind === 'bot' ? box.x : Math.min(box.x, centerX - LABEL_HALF_WIDTH)
  const maxX =
    node.kind === 'bot'
      ? box.x + box.width + FOLD_BUTTON_OVERHANG
      : Math.max(box.x + box.width + FOLD_BUTTON_OVERHANG, centerX + LABEL_HALF_WIDTH)
  const bottomExtra =
    node.kind === 'bot'
      ? 0
      : node.kind === 'chat'
        ? CHAT_BOTTOM_LABEL_HEIGHT
        : DEFAULT_BOTTOM_LABEL_HEIGHT
  return {
    x: minX,
    y: box.y - TOP_PHASE_TAG_OVERHANG,
    width: maxX - minX,
    height: TOP_PHASE_TAG_OVERHANG + box.height + bottomExtra
  }
}

export function computeLayoutContentBounds(
  layout: OrchestrationLayoutResult,
  botSubCounts: ReadonlyMap<string, number>,
  nodeFilter?: ReadonlySet<string>
): OrchestrationViewportRect | null {
  let acc: OrchestrationViewportRect | null = null

  for (const node of layout.visibleNodes) {
    if (nodeFilter && !nodeFilter.has(node.id)) {
      continue
    }
    const box = layout.positions.get(node.id)
    if (!box) {
      continue
    }
    acc = expandRect(acc, computeNodeVisualRect(node, box))

    if (node.kind === 'bot') {
      const subCount = botSubCounts.get(node.id) ?? 0
      for (const sub of computeSubNodePositions(box.x, box.y, subCount)) {
        const subCenterX = sub.x + SUB_NODE_SIZE / 2
        acc = expandRect(acc, {
          x: Math.min(sub.x, subCenterX - SUB_NODE_LABEL_HALF_WIDTH),
          y: sub.y,
          width:
            Math.max(sub.x + SUB_NODE_SIZE, subCenterX + SUB_NODE_LABEL_HALF_WIDTH) -
            Math.min(sub.x, subCenterX - SUB_NODE_LABEL_HALF_WIDTH),
          height: SUB_NODE_SIZE + SUB_NODE_BOTTOM_HEIGHT
        })
      }
    }
  }

  if (acc === null) {
    return null
  }
  return {
    x: acc.x,
    y: acc.y,
    width: Math.max(1, acc.width),
    height: Math.max(ORCHESTRATION_NODE_HEIGHT, acc.height)
  }
}

export function drawerObstruction(drawerWidth: number, paneWidth: number): number {
  const shown = Math.min(drawerWidth, paneWidth)
  return paneWidth - shown >= ORCHESTRATION_DRAWER_MIN_CANVAS_WIDTH ? shown : paneWidth
}

export function safeRect(
  paneWidth: number,
  paneHeight: number,
  obstructedRight: number,
  reserveBottom: number
): OrchestrationSafeRect {
  return {
    left: PAD_X,
    top: PAD_Y,
    right: paneWidth - PAD_X - obstructedRight,
    bottom: paneHeight - PAD_Y - reserveBottom
  }
}

export function screenRect(
  rect: OrchestrationViewportRect,
  viewport: OrchestrationViewportTarget
): OrchestrationViewportRect {
  return {
    x: rect.x * viewport.zoom + viewport.x,
    y: rect.y * viewport.zoom + viewport.y,
    width: rect.width * viewport.zoom,
    height: rect.height * viewport.zoom
  }
}

export function rectWithin(rect: OrchestrationViewportRect, safe: OrchestrationSafeRect): boolean {
  return (
    rect.x >= safe.left &&
    rect.x + rect.width <= safe.right &&
    rect.y >= safe.top &&
    rect.y + rect.height <= safe.bottom
  )
}

export function clampRectInside(
  rect: OrchestrationViewportRect,
  viewport: OrchestrationViewportTarget,
  safe: OrchestrationSafeRect
): { x: number; y: number } {
  const onScreen = screenRect(rect, viewport)
  const availW = safe.right - safe.left
  const availH = safe.bottom - safe.top
  let { x, y } = viewport
  if (onScreen.width <= availW) {
    if (onScreen.x < safe.left) {
      x += safe.left - onScreen.x
    } else if (onScreen.x + onScreen.width > safe.right) {
      x -= onScreen.x + onScreen.width - safe.right
    }
  } else {
    x = safe.left - rect.x * viewport.zoom
  }
  if (onScreen.height <= availH) {
    if (onScreen.y < safe.top) {
      y += safe.top - onScreen.y
    } else if (onScreen.y + onScreen.height > safe.bottom) {
      y -= onScreen.y + onScreen.height - safe.bottom
    }
  } else {
    y = safe.top - rect.y * viewport.zoom
  }
  return { x, y }
}

export function centerRect(
  rect: OrchestrationViewportRect,
  zoom: number,
  safe: OrchestrationSafeRect
): { x: number; y: number } {
  const availW = safe.right - safe.left
  const availH = safe.bottom - safe.top
  return {
    x: safe.left + availW / 2 - (rect.x + rect.width / 2) * zoom,
    y: safe.top + availH / 2 - (rect.y + rect.height / 2) * zoom
  }
}

function controlsZone(paneHeight: number): { left: number; right: number; top: number } {
  return {
    left: ORCHESTRATION_CONTROLS_INSET.left - CONTROLS_GAP,
    right: ORCHESTRATION_CONTROLS_INSET.left + ORCHESTRATION_CONTROLS_INSET.width + CONTROLS_GAP,
    top: paneHeight - controlsReservedHeight() - CONTROLS_GAP
  }
}

export function controlsReservedWidth(): number {
  return ORCHESTRATION_CONTROLS_INSET.left + ORCHESTRATION_CONTROLS_INSET.width + CONTROLS_GAP
}

export function controlsReservedHeight(): number {
  return ORCHESTRATION_CONTROLS_INSET.bottom + ORCHESTRATION_CONTROLS_INSET.height
}

export function behindControls(onScreen: OrchestrationViewportRect, paneHeight: number): boolean {
  const zone = controlsZone(paneHeight)
  return (
    onScreen.x < zone.right &&
    onScreen.x + onScreen.width > zone.left &&
    onScreen.y + onScreen.height > zone.top
  )
}

export function anyBehindControls(
  rects: Iterable<OrchestrationViewportRect>,
  viewport: OrchestrationViewportTarget,
  paneHeight: number
): boolean {
  for (const rect of rects) {
    if (behindControls(screenRect(rect, viewport), paneHeight)) {
      return true
    }
  }
  return false
}
