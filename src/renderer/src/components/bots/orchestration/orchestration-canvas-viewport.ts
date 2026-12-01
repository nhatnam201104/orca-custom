import {
  computeSubNodePositions,
  ORCHESTRATION_NODE_HEIGHT,
  type OrchestrationLayoutResult
} from '../../../../../shared/bots/orchestration-graph-layout'
import { OWNER_NODE_ID } from '../../../../../shared/bots/orchestration-graph-types'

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

export const ORCHESTRATION_DEFAULT_MIN_ZOOM = 0.6
export const ORCHESTRATION_READABLE_MIN_ZOOM = 0.92
export const ORCHESTRATION_CANVAS_MIN_ZOOM = 0.08
export const ORCHESTRATION_CANVAS_MAX_ZOOM = 2.2
const LABEL_HALF_WIDTH = 82
const TOP_PHASE_TAG_OVERHANG = 18
const FOLD_BUTTON_OVERHANG = 18
const DEFAULT_BOTTOM_LABEL_HEIGHT = 68
const CHAT_BOTTOM_LABEL_HEIGHT = 92
const SUB_NODE_SIZE = 52
const SUB_NODE_LABEL_HALF_WIDTH = 55
const SUB_NODE_BOTTOM_HEIGHT = 24
const VIEWPORT_PAD_X = 28
const VIEWPORT_PAD_Y = 20

function expandRect(
  current: { minX: number; minY: number; maxX: number; maxY: number } | null,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number
): { minX: number; minY: number; maxX: number; maxY: number } {
  if (current === null) {
    return { minX, minY, maxX, maxY }
  }
  return {
    minX: Math.min(current.minX, minX),
    minY: Math.min(current.minY, minY),
    maxX: Math.max(current.maxX, maxX),
    maxY: Math.max(current.maxY, maxY)
  }
}

export function computeLayoutContentBounds(
  layout: OrchestrationLayoutResult,
  botSubCounts: ReadonlyMap<string, number>,
  nodeFilter?: ReadonlySet<string>
): OrchestrationViewportRect | null {
  let acc: { minX: number; minY: number; maxX: number; maxY: number } | null = null

  for (const node of layout.visibleNodes) {
    if (nodeFilter && !nodeFilter.has(node.id)) {
      continue
    }
    const box = layout.positions.get(node.id)
    if (!box) {
      continue
    }
    const centerX = box.x + box.width / 2
    const minX = node.kind === 'bot' ? box.x : Math.min(box.x, centerX - LABEL_HALF_WIDTH)
    const maxX =
      node.kind === 'bot'
        ? box.x + box.width + FOLD_BUTTON_OVERHANG
        : Math.max(box.x + box.width + FOLD_BUTTON_OVERHANG, centerX + LABEL_HALF_WIDTH)
    const minY = box.y - TOP_PHASE_TAG_OVERHANG
    const bottomExtra =
      node.kind === 'bot'
        ? 0
        : node.kind === 'chat'
          ? CHAT_BOTTOM_LABEL_HEIGHT
          : DEFAULT_BOTTOM_LABEL_HEIGHT
    const maxY = box.y + box.height + bottomExtra
    acc = expandRect(acc, minX, minY, maxX, maxY)

    if (node.kind === 'bot') {
      const subCount = botSubCounts.get(node.id) ?? 0
      if (subCount > 0) {
        for (const sub of computeSubNodePositions(box.x, box.y, subCount)) {
          const subCenterX = sub.x + SUB_NODE_SIZE / 2
          acc = expandRect(
            acc,
            Math.min(sub.x, subCenterX - SUB_NODE_LABEL_HALF_WIDTH),
            sub.y,
            Math.max(sub.x + SUB_NODE_SIZE, subCenterX + SUB_NODE_LABEL_HALF_WIDTH),
            sub.y + SUB_NODE_SIZE + SUB_NODE_BOTTOM_HEIGHT
          )
        }
      }
    }
  }

  if (acc === null) {
    return null
  }
  return {
    x: acc.minX,
    y: acc.minY,
    width: Math.max(1, acc.maxX - acc.minX),
    height: Math.max(ORCHESTRATION_NODE_HEIGHT, acc.maxY - acc.minY)
  }
}

export function computeInitialOrchestrationViewport({
  layout,
  botSubCounts,
  paneWidth,
  paneHeight,
  bigGraph,
  focusNodeId
}: {
  layout: OrchestrationLayoutResult
  botSubCounts: ReadonlyMap<string, number>
  paneWidth: number
  paneHeight: number
  bigGraph: boolean
  focusNodeId?: string | null
}): OrchestrationViewportTarget | null {
  if (paneWidth <= 0 || paneHeight <= 0) {
    return null
  }
  const bounds = computeLayoutContentBounds(layout, botSubCounts)
  if (!bounds) {
    return null
  }

  const availW = Math.max(1, paneWidth - VIEWPORT_PAD_X * 2)
  const availH = Math.max(1, paneHeight - VIEWPORT_PAD_Y * 2)
  const fitX = availW / bounds.width
  const fitY = availH / bounds.height
  const fitBoth = Math.min(fitX, fitY)

  let zoom: number
  if (fitBoth >= 1) {
    zoom = 1
  } else if (bigGraph) {
    zoom = Math.max(ORCHESTRATION_DEFAULT_MIN_ZOOM, Math.min(1, fitBoth))
  } else if (fitX >= ORCHESTRATION_READABLE_MIN_ZOOM) {
    zoom = Math.max(ORCHESTRATION_READABLE_MIN_ZOOM, Math.min(1, fitBoth))
  } else {
    zoom = Math.max(ORCHESTRATION_DEFAULT_MIN_ZOOM, Math.min(1, fitX))
  }

  const scaledW = bounds.width * zoom
  const scaledH = bounds.height * zoom
  const x =
    scaledW <= availW
      ? (paneWidth - scaledW) / 2 - bounds.x * zoom
      : VIEWPORT_PAD_X - bounds.x * zoom
  const maxYOffset = VIEWPORT_PAD_Y - bounds.y * zoom
  const minYOffset = paneHeight - VIEWPORT_PAD_Y - (bounds.y + bounds.height) * zoom
  let y = scaledH <= availH ? (paneHeight - scaledH) / 2 - bounds.y * zoom : maxYOffset

  if (focusNodeId) {
    const focusBox = layout.positions.get(focusNodeId)
    if (focusBox) {
      const nodeTop = focusBox.y * zoom + y
      const nodeBottom = (focusBox.y + focusBox.height + DEFAULT_BOTTOM_LABEL_HEIGHT) * zoom + y
      if (nodeTop < VIEWPORT_PAD_Y) {
        y += VIEWPORT_PAD_Y - nodeTop
      } else if (nodeBottom > paneHeight - VIEWPORT_PAD_Y) {
        y -= nodeBottom - (paneHeight - VIEWPORT_PAD_Y)
      }
    }
  } else if (scaledH > availH) {
    const ownerBox = layout.positions.get(OWNER_NODE_ID)
    if (ownerBox) {
      const ownerCenterY = ownerBox.y + ownerBox.height / 2
      const ownerBottomScreen = (ownerBox.y + ownerBox.height + 40) * zoom + y
      if (bigGraph) {
        const centeredOnOwner = paneHeight / 2 - ownerCenterY * zoom
        y = Math.max(minYOffset, Math.min(maxYOffset, centeredOnOwner))
      } else if (ownerBottomScreen > paneHeight - VIEWPORT_PAD_Y) {
        const minTopSafeOffset = 4 - bounds.y * zoom
        const shifted = y - (ownerBottomScreen - (paneHeight - VIEWPORT_PAD_Y))
        y = Math.max(minYOffset, Math.max(minTopSafeOffset, shifted))
      }
    }
  }

  return { x, y, zoom }
}

export function computeUnfoldRevealViewport({
  nodeId,
  layout,
  botSubCounts,
  currentViewport,
  paneWidth,
  paneHeight
}: {
  nodeId: string
  layout: OrchestrationLayoutResult
  botSubCounts: ReadonlyMap<string, number>
  currentViewport: OrchestrationViewportTarget
  paneWidth: number
  paneHeight: number
}): OrchestrationViewportTarget | null {
  if (paneWidth <= 0 || paneHeight <= 0) {
    return null
  }
  const revealIds = new Set<string>([nodeId])
  for (const node of layout.visibleNodes) {
    if (node.parentId === nodeId) {
      revealIds.add(node.id)
    }
  }
  const bounds = computeLayoutContentBounds(layout, botSubCounts, revealIds)
  if (!bounds) {
    return null
  }

  const { x: vx, y: vy, zoom } = currentViewport
  const left = bounds.x * zoom + vx
  const right = (bounds.x + bounds.width) * zoom + vx
  const top = bounds.y * zoom + vy
  const bottom = (bounds.y + bounds.height) * zoom + vy

  const fitsInCurrentView =
    left >= VIEWPORT_PAD_X &&
    right <= paneWidth - VIEWPORT_PAD_X &&
    top >= VIEWPORT_PAD_Y &&
    bottom <= paneHeight - VIEWPORT_PAD_Y
  if (fitsInCurrentView) {
    return null
  }

  const availW = Math.max(1, paneWidth - VIEWPORT_PAD_X * 2)
  const availH = Math.max(1, paneHeight - VIEWPORT_PAD_Y * 2)

  if (bounds.width * zoom <= availW && bounds.height * zoom <= availH) {
    let nextX = vx
    let nextY = vy
    if (left < VIEWPORT_PAD_X) {
      nextX += VIEWPORT_PAD_X - left
    } else if (right > paneWidth - VIEWPORT_PAD_X) {
      nextX -= right - (paneWidth - VIEWPORT_PAD_X)
    }
    if (top < VIEWPORT_PAD_Y) {
      nextY += VIEWPORT_PAD_Y - top
    } else if (bottom > paneHeight - VIEWPORT_PAD_Y) {
      nextY -= bottom - (paneHeight - VIEWPORT_PAD_Y)
    }
    return { x: nextX, y: nextY, zoom }
  }

  const nextZoom = Math.max(
    ORCHESTRATION_CANVAS_MIN_ZOOM,
    Math.min(zoom, availW / bounds.width, availH / bounds.height)
  )
  const scaledW = bounds.width * nextZoom
  const scaledH = bounds.height * nextZoom
  return {
    x: (paneWidth - scaledW) / 2 - bounds.x * nextZoom,
    y: (paneHeight - scaledH) / 2 - bounds.y * nextZoom,
    zoom: nextZoom
  }
}
