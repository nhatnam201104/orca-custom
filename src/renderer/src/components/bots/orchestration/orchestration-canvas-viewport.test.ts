import { describe, expect, it } from 'vitest'
import {
  botNodeId,
  buildOrchestrationGraph,
  chatNodeId,
  dispatchNodeId,
  OWNER_NODE_ID,
  type OrchestrationGraph,
  type OrchestrationGraphRow
} from '../../../../../shared/bots/orchestration-graph-model'
import {
  getDefaultCollapsedNodeIds,
  isAttentionNodeStatus,
  layoutOrchestrationGraph,
  type OrchestrationLayoutResult
} from '../../../../../shared/bots/orchestration-graph-layout'
import { FIXED_NOW, OVERVIEW_300_GRAPH, V3_GRAPH } from './orchestration-canvas-fixtures'
import { CHAT_TREE_BOT, CHAT_TREE_FIXTURE_GRAPH } from './orchestration-bot-chat-tree-fixtures'
import {
  computeInitialOrchestrationViewport,
  drawerObstruction,
  ORCHESTRATION_DRAWER_WIDTH
} from './orchestration-canvas-viewport'
import {
  computeNodesRevealViewport,
  computeSelectionRevealViewport,
  computeUnfoldRevealViewport
} from './orchestration-canvas-reveal-viewport'
import {
  computeNodeVisualRect,
  type OrchestrationViewportTarget
} from './orchestration-canvas-viewport-geometry'

const NO_SUBS = new Map<string, number>()
const CONTROLS_ZONE = { left: 0, right: 120, insetBottom: 52 }

type ScreenRect = { left: number; right: number; top: number; bottom: number }

function onScreen(
  layout: OrchestrationLayoutResult,
  viewport: OrchestrationViewportTarget,
  nodeId: string
): ScreenRect {
  const node = layout.visibleNodes.find((candidate) => candidate.id === nodeId)
  const box = layout.positions.get(nodeId)
  if (!node || !box) {
    throw new Error(`No laid-out node ${nodeId}`)
  }
  const rect = computeNodeVisualRect(node, box)
  return {
    left: rect.x * viewport.zoom + viewport.x,
    right: (rect.x + rect.width) * viewport.zoom + viewport.x,
    top: rect.y * viewport.zoom + viewport.y,
    bottom: (rect.y + rect.height) * viewport.zoom + viewport.y
  }
}

function expectInside(
  rect: ScreenRect,
  paneWidth: number,
  paneHeight: number,
  rightLimit = paneWidth
): void {
  expect(rect.left).toBeGreaterThanOrEqual(0)
  expect(rect.right).toBeLessThanOrEqual(rightLimit)
  expect(rect.top).toBeGreaterThanOrEqual(0)
  expect(rect.bottom).toBeLessThanOrEqual(paneHeight)
}

function expectClearOfControls(rect: ScreenRect, paneHeight: number): void {
  const overlapsX = rect.left < CONTROLS_ZONE.right && rect.right > CONTROLS_ZONE.left
  const overlapsY = rect.bottom > paneHeight - CONTROLS_ZONE.insetBottom
  expect(overlapsX && overlapsY).toBe(false)
}

function completedGraph(height: number): OrchestrationGraph {
  const bots = [{ id: 'b', name: 'Bot', agent: 'claude', model: null }]
  const chats = [
    { id: 'c', botId: 'b', title: 'Chat', liveSessionId: null },
    { id: 'd', botId: 'b', title: 'Done work', liveSessionId: null }
  ]
  const base: OrchestrationGraphRow = {
    dispatchId: '',
    creatorDispatchId: null,
    creatorSessionId: 'c',
    assigneeSessionId: null,
    depth: 1,
    agent: 'zcode',
    model: 'GLM',
    state: 'completed',
    title: 'Worker',
    progressNote: null,
    createdAt: FIXED_NOW - height * 60_000,
    lastActivityAt: FIXED_NOW - 60_000,
    phase: 'pr',
    reviewOfDispatchId: null,
    reviewVerdict: null,
    itemRef: null,
    prUrl: null,
    pendingQuestion: null,
    followUpOf: null,
    retryOf: null
  }
  const rows = Array.from({ length: height }, (_, index): OrchestrationGraphRow => ({
    ...base,
    dispatchId: `w${index}`,
    creatorSessionId: index % 2 === 0 ? 'c' : 'd'
  }))
  return buildOrchestrationGraph({ bots, chats, rows })
}

describe('computeInitialOrchestrationViewport', () => {
  it('keeps the owner and every attention node on screen and clear of the zoom controls at 1100x760', () => {
    const layout = layoutOrchestrationGraph(V3_GRAPH, {
      collapsedIds: getDefaultCollapsedNodeIds(V3_GRAPH)
    })
    const paneWidth = 1066
    const paneHeight = 688
    const viewport = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: NO_SUBS,
      paneWidth,
      paneHeight
    })

    expect(viewport).not.toBeNull()
    if (!viewport) {
      return
    }
    for (const nodeId of [OWNER_NODE_ID, dispatchNodeId('u2'), dispatchNodeId('u3')]) {
      const rect = onScreen(layout, viewport, nodeId)
      expectInside(rect, paneWidth, paneHeight)
      expectClearOfControls(rect, paneHeight)
    }
    expect(viewport.zoom).toBeGreaterThan(0.92)
  })

  it('stays at or above 0.92 on the window that shows the most attention when they sit too far apart to show together', () => {
    const graph = completedGraph(12)
    const far = graph.nodes.find((node) => node.id === dispatchNodeId('w0'))
    expect(far).toBeDefined()
    const withAttention: OrchestrationGraph = {
      edges: graph.edges,
      nodes: graph.nodes.map((node) =>
        node.id === dispatchNodeId('w0') || node.id === dispatchNodeId('w11')
          ? { ...node, status: 'asking' as const }
          : node
      )
    }
    const layout = layoutOrchestrationGraph(withAttention, { collapsedIds: new Set() })
    const paneWidth = 1066
    const paneHeight = 688
    const viewport = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: NO_SUBS,
      paneWidth,
      paneHeight
    })

    expect(viewport).not.toBeNull()
    if (!viewport) {
      return
    }
    expect(viewport.zoom).toBeGreaterThanOrEqual(0.92)
    const shown = [dispatchNodeId('w0'), dispatchNodeId('w11')].map((nodeId) =>
      onScreen(layout, viewport, nodeId)
    )
    const fullyShown = shown.filter(
      (rect) =>
        rect.top >= 0 && rect.bottom <= paneHeight && rect.left >= 0 && rect.right <= paneWidth
    )
    expect(fullyShown.length).toBeGreaterThan(0)
    for (const rect of fullyShown) {
      expectClearOfControls(rect, paneHeight)
    }
  })

  it('frames a running worker at 0.92+ ahead of the owner when both cannot fit together', () => {
    const graph = completedGraph(10)
    const running: OrchestrationGraph = {
      edges: graph.edges,
      nodes: graph.nodes.map((node) =>
        node.id === dispatchNodeId('w9') ? { ...node, status: 'working' as const } : node
      )
    }
    const layout = layoutOrchestrationGraph(running, { collapsedIds: new Set() })
    const paneWidth = 1066
    const paneHeight = 600
    const viewport = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: NO_SUBS,
      paneWidth,
      paneHeight
    })

    expect(viewport).not.toBeNull()
    if (!viewport) {
      return
    }
    expect(viewport.zoom).toBeGreaterThanOrEqual(0.92)
    expectInside(onScreen(layout, viewport, dispatchNodeId('w9')), paneWidth, paneHeight)
    expectClearOfControls(onScreen(layout, viewport, dispatchNodeId('w9')), paneHeight)
  })

  it('frames approve-gate chats and attention workers at 0.92+ on 1100 and 768 widths, letting owner go off-screen at 768', () => {
    const subs = new Map([[botNodeId(CHAT_TREE_BOT.id), 3]])
    const layout = layoutOrchestrationGraph(CHAT_TREE_FIXTURE_GRAPH, {
      collapsedIds: getDefaultCollapsedNodeIds(CHAT_TREE_FIXTURE_GRAPH),
      botSubCounts: subs
    })

    const wide = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: subs,
      paneWidth: 1406,
      paneHeight: 830
    })
    expect(wide).not.toBeNull()
    if (wide) {
      expect(wide.zoom).toBeGreaterThanOrEqual(0.92)
      expect(wide.zoom).toBeLessThanOrEqual(1)
      for (const nodeId of [
        OWNER_NODE_ID,
        chatNodeId('c1'),
        dispatchNodeId('u2'),
        dispatchNodeId('u3')
      ]) {
        const rect = onScreen(layout, wide, nodeId)
        expectInside(rect, 1406, 830)
        expectClearOfControls(rect, 830)
      }
    }

    const medium = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: subs,
      paneWidth: 1066,
      paneHeight: 688
    })
    expect(medium).not.toBeNull()
    if (medium) {
      expect(medium.zoom).toBeGreaterThanOrEqual(0.92)
      expect(medium.zoom).toBeLessThanOrEqual(1)
      for (const nodeId of [OWNER_NODE_ID, chatNodeId('c1'), dispatchNodeId('u2')]) {
        const rect = onScreen(layout, medium, nodeId)
        expectInside(rect, 1066, 688)
        expectClearOfControls(rect, 688)
      }
    }

    const narrow = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: subs,
      paneWidth: 740,
      paneHeight: 688
    })
    expect(narrow).not.toBeNull()
    if (narrow) {
      expect(narrow.zoom).toBeGreaterThanOrEqual(0.92)
      expect(narrow.zoom).toBeLessThanOrEqual(1)
      for (const nodeId of [chatNodeId('c1'), dispatchNodeId('u2')]) {
        const rect = onScreen(layout, narrow, nodeId)
        expectInside(rect, 740, 688)
        expectClearOfControls(rect, 688)
      }
    }
  })

  it('ignores superseded fail reviews when choosing attention nodes to frame', () => {
    const graph = buildOrchestrationGraph({
      bots: [{ id: 'lt', name: 'Lauren Tan', agent: 'claude', model: null }],
      chats: [
        { id: 'c1', botId: 'lt', title: 'Gate chat', liveSessionId: null },
        { id: 'c2', botId: 'lt', title: 'Passed chat', liveSessionId: null }
      ],
      rows: [
        ...Array.from({ length: 8 }, (_, index): OrchestrationGraphRow => ({
          dispatchId: `g${index}`,
          creatorDispatchId: null,
          creatorSessionId: 'c1',
          assigneeSessionId: null,
          depth: 1,
          agent: 'claude',
          model: 'sonnet-5.5',
          state: 'completed',
          title: `Spec ${index}`,
          progressNote: null,
          createdAt: FIXED_NOW - (20 - index) * 60_000,
          lastActivityAt: FIXED_NOW - (20 - index) * 60_000,
          phase: index === 0 ? 'approve' : 'spec',
          reviewOfDispatchId: null,
          reviewVerdict: null,
          itemRef: null,
          prUrl: null,
          pendingQuestion: null,
          followUpOf: null,
          retryOf: null
        })),
        {
          dispatchId: 'a1',
          creatorDispatchId: null,
          creatorSessionId: 'c2',
          assigneeSessionId: null,
          depth: 1,
          agent: 'zcode',
          model: 'GLM',
          state: 'completed',
          title: 'Code',
          progressNote: null,
          createdAt: FIXED_NOW - 10 * 60_000,
          lastActivityAt: FIXED_NOW - 10 * 60_000,
          phase: 'code',
          reviewOfDispatchId: null,
          reviewVerdict: null,
          itemRef: null,
          prUrl: null,
          pendingQuestion: null,
          followUpOf: null,
          retryOf: null
        },
        {
          dispatchId: 'r1',
          creatorDispatchId: 'a1',
          creatorSessionId: 'c2',
          assigneeSessionId: null,
          depth: 2,
          agent: 'antigravity',
          model: 'carbon',
          state: 'completed',
          title: 'Review 1',
          progressNote: null,
          createdAt: FIXED_NOW - 9 * 60_000,
          lastActivityAt: FIXED_NOW - 9 * 60_000,
          phase: 'review',
          reviewOfDispatchId: 'a1',
          reviewVerdict: 'fail',
          itemRef: null,
          prUrl: null,
          pendingQuestion: null,
          followUpOf: null,
          retryOf: null
        },
        {
          dispatchId: 'r2',
          creatorDispatchId: 'a1',
          creatorSessionId: 'c2',
          assigneeSessionId: null,
          depth: 2,
          agent: 'antigravity',
          model: 'carbon',
          state: 'completed',
          title: 'Review 2',
          progressNote: null,
          createdAt: FIXED_NOW - 8 * 60_000,
          lastActivityAt: FIXED_NOW - 8 * 60_000,
          phase: 'review',
          reviewOfDispatchId: 'a1',
          reviewVerdict: 'pass',
          itemRef: null,
          prUrl: null,
          pendingQuestion: null,
          followUpOf: null,
          retryOf: null
        }
      ]
    })
    const layout = layoutOrchestrationGraph(graph, { collapsedIds: new Set() })
    const viewport = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: NO_SUBS,
      paneWidth: 740,
      paneHeight: 600
    })

    expect(viewport).not.toBeNull()
    if (!viewport) {
      return
    }
    expect(viewport.zoom).toBeGreaterThanOrEqual(0.92)
    expectInside(onScreen(layout, viewport, chatNodeId('c1')), 740, 600)
    expectClearOfControls(onScreen(layout, viewport, chatNodeId('c1')), 600)
  })

  it('stays at 0.92+ and frames running workers when what runs is too spread out to fit all together', () => {
    const graph = completedGraph(12)
    const running: OrchestrationGraph = {
      edges: graph.edges,
      nodes: graph.nodes.map((node) =>
        node.kind === 'worker' ? { ...node, status: 'working' as const } : node
      )
    }
    const layout = layoutOrchestrationGraph(running, { collapsedIds: new Set() })
    const paneWidth = 1066
    const paneHeight = 600
    const viewport = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: NO_SUBS,
      paneWidth,
      paneHeight
    })

    expect(viewport).not.toBeNull()
    if (!viewport) {
      return
    }
    expect(viewport.zoom).toBeGreaterThanOrEqual(0.92)
    const workersOnScreen = running.nodes
      .filter((node) => node.kind === 'worker')
      .map((node) => onScreen(layout, viewport, node.id))
      .filter(
        (rect) =>
          rect.top >= 0 && rect.bottom <= paneHeight && rect.left >= 0 && rect.right <= paneWidth
      )
    expect(workersOnScreen.length).toBeGreaterThan(0)
  })

  it('shows the whole graph, owner included, when nothing runs or waits', () => {
    const graph = completedGraph(3)
    const layout = layoutOrchestrationGraph(graph, { collapsedIds: new Set() })
    const paneWidth = 1066
    const paneHeight = 688
    const viewport = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: NO_SUBS,
      paneWidth,
      paneHeight,
      bigGraph: false
    })

    expect(viewport).not.toBeNull()
    if (!viewport) {
      return
    }
    expect(viewport.zoom).toBeGreaterThanOrEqual(0.92)
    for (const node of layout.visibleNodes) {
      expectInside(onScreen(layout, viewport, node.id), paneWidth, paneHeight)
    }
    const owner = onScreen(layout, viewport, OWNER_NODE_ID)
    expectClearOfControls(owner, paneHeight)
  })

  it('keeps a node selected on open out from under the drawer', () => {
    const layout = layoutOrchestrationGraph(V3_GRAPH, {
      collapsedIds: getDefaultCollapsedNodeIds(V3_GRAPH)
    })
    const paneWidth = 1066
    const paneHeight = 688
    const viewport = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: NO_SUBS,
      paneWidth,
      paneHeight,
      focusNodeId: dispatchNodeId('u2'),
      obstructedRight: ORCHESTRATION_DRAWER_WIDTH
    })

    expect(viewport).not.toBeNull()
    if (!viewport) {
      return
    }
    expectInside(
      onScreen(layout, viewport, dispatchNodeId('u2')),
      paneWidth,
      paneHeight,
      paneWidth - ORCHESTRATION_DRAWER_WIDTH
    )
    expect(viewport.zoom).toBeGreaterThanOrEqual(0.92)
  })

  it('opens a big graph as large as its owner and attention nodes allow', () => {
    const collapsed = getDefaultCollapsedNodeIds(OVERVIEW_300_GRAPH)
    const layout = layoutOrchestrationGraph(OVERVIEW_300_GRAPH, { collapsedIds: collapsed })
    const paneWidth = 1066
    const paneHeight = 688
    const viewport = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: NO_SUBS,
      paneWidth,
      paneHeight,
      bigGraph: true
    })

    expect(viewport).not.toBeNull()
    if (!viewport) {
      return
    }
    expect(viewport.zoom).toBeGreaterThan(0.9)
    expect(viewport.zoom).toBeLessThanOrEqual(1)
    for (const node of layout.visibleNodes) {
      if (node.id === OWNER_NODE_ID || isAttentionNodeStatus(node.status)) {
        expectInside(onScreen(layout, viewport, node.id), paneWidth, paneHeight)
      }
    }
  })

  it('answers nothing for a pane that has no size yet', () => {
    const layout = layoutOrchestrationGraph(V3_GRAPH)
    expect(
      computeInitialOrchestrationViewport({
        layout,
        botSubCounts: NO_SUBS,
        paneWidth: 0,
        paneHeight: 0
      })
    ).toBeNull()
  })
})

describe('computeUnfoldRevealViewport', () => {
  it('reveals the whole revealed subtree, grandchildren of an already expanded child included', () => {
    const collapsed = getDefaultCollapsedNodeIds(V3_GRAPH)
    const nextCollapsed = new Set([...collapsed].filter((id) => id !== chatNodeId('c2')))
    const nextLayout = layoutOrchestrationGraph(V3_GRAPH, { collapsedIds: nextCollapsed })
    const paneWidth = 718
    const paneHeight = 690
    const revealed = computeUnfoldRevealViewport({
      nodeId: chatNodeId('c2'),
      layout: nextLayout,
      botSubCounts: NO_SUBS,
      currentViewport: { x: 0, y: 0, zoom: 1 },
      paneWidth,
      paneHeight
    })

    expect(revealed).not.toBeNull()
    if (!revealed) {
      return
    }
    for (const nodeId of [
      chatNodeId('c2'),
      dispatchNodeId('a1'),
      dispatchNodeId('a2'),
      dispatchNodeId('r1'),
      dispatchNodeId('r2')
    ]) {
      expectInside(onScreen(nextLayout, revealed, nodeId), paneWidth, paneHeight)
    }
  })

  it('never zooms below 0.6 to fit a large chat: it keeps the unfolded chat and its nearest workers in view', () => {
    const collapsed = getDefaultCollapsedNodeIds(OVERVIEW_300_GRAPH)
    const bigChat = OVERVIEW_300_GRAPH.nodes.find(
      (node) => node.kind === 'chat' && collapsed.has(node.id)
    )
    expect(bigChat).toBeDefined()
    if (!bigChat) {
      return
    }
    const nextCollapsed = new Set([...collapsed].filter((id) => id !== bigChat.id))
    const nextLayout = layoutOrchestrationGraph(OVERVIEW_300_GRAPH, { collapsedIds: nextCollapsed })
    const paneWidth = 1066
    const paneHeight = 688
    const current = { x: 40, y: 300, zoom: 1 }
    const revealed = computeUnfoldRevealViewport({
      nodeId: bigChat.id,
      layout: nextLayout,
      botSubCounts: NO_SUBS,
      currentViewport: current,
      paneWidth,
      paneHeight
    })

    expect(revealed).not.toBeNull()
    if (!revealed) {
      return
    }
    expect(revealed.zoom).toBeGreaterThanOrEqual(0.6)
    expect(revealed.zoom).toBeLessThanOrEqual(current.zoom)
    expectInside(onScreen(nextLayout, revealed, bigChat.id), paneWidth, paneHeight)
    const childrenOnScreen = nextLayout.visibleNodes
      .filter((node) => node.parentId === bigChat.id)
      .map((node) => onScreen(nextLayout, revealed, node.id))
      .filter(
        (rect) =>
          rect.top >= 0 && rect.bottom <= paneHeight && rect.left >= 0 && rect.right <= paneWidth
      )
    expect(childrenOnScreen.length).toBeGreaterThan(0)
  })

  it('leaves a view that is already zoomed out at its zoom instead of zooming in', () => {
    const collapsed = getDefaultCollapsedNodeIds(V3_GRAPH)
    const nextCollapsed = new Set([...collapsed].filter((id) => id !== chatNodeId('c2')))
    const nextLayout = layoutOrchestrationGraph(V3_GRAPH, { collapsedIds: nextCollapsed })
    const paneWidth = 718
    const paneHeight = 690
    const revealed = computeUnfoldRevealViewport({
      nodeId: chatNodeId('c2'),
      layout: nextLayout,
      botSubCounts: NO_SUBS,
      currentViewport: { x: -150, y: 10, zoom: 0.3 },
      paneWidth,
      paneHeight
    })

    expect(revealed?.zoom).toBe(0.3)
    if (!revealed) {
      return
    }
    expectInside(onScreen(nextLayout, revealed, dispatchNodeId('a2')), paneWidth, paneHeight)
    expect(onScreen(nextLayout, revealed, chatNodeId('c2')).left).toBeGreaterThanOrEqual(0)
  })

  it('moves nothing when the revealed branch is already in view', () => {
    const collapsed = getDefaultCollapsedNodeIds(V3_GRAPH)
    const nextCollapsed = new Set([...collapsed].filter((id) => id !== botNodeId('uc')))
    const nextLayout = layoutOrchestrationGraph(V3_GRAPH, { collapsedIds: nextCollapsed })
    expect(
      computeUnfoldRevealViewport({
        nodeId: botNodeId('uc'),
        layout: nextLayout,
        botSubCounts: NO_SUBS,
        currentViewport: { x: 250, y: 120, zoom: 0.5 },
        paneWidth: 718,
        paneHeight: 690
      })
    ).toBeNull()
  })
})

describe('computeNodesRevealViewport', () => {
  it('pans a selected node out from under the drawer without changing the zoom', () => {
    const layout = layoutOrchestrationGraph(V3_GRAPH, {
      collapsedIds: getDefaultCollapsedNodeIds(V3_GRAPH)
    })
    const current = { x: 120, y: 20, zoom: 1 }
    const paneWidth = 1066
    const paneHeight = 688
    const underDrawer = onScreen(layout, current, dispatchNodeId('u2'))
    expect(underDrawer.left).toBeGreaterThan(paneWidth - ORCHESTRATION_DRAWER_WIDTH)

    const revealed = computeNodesRevealViewport({
      nodeIds: [dispatchNodeId('u2')],
      layout,
      botSubCounts: NO_SUBS,
      currentViewport: current,
      paneWidth,
      paneHeight,
      obstructedRight: ORCHESTRATION_DRAWER_WIDTH
    })

    expect(revealed).not.toBeNull()
    if (!revealed) {
      return
    }
    expect(revealed.zoom).toBe(1)
    expectInside(
      onScreen(layout, revealed, dispatchNodeId('u2')),
      paneWidth,
      paneHeight,
      paneWidth - ORCHESTRATION_DRAWER_WIDTH
    )
  })

  it('asks for no move while the selected node stays clear of the drawer and controls', () => {
    const layout = layoutOrchestrationGraph(V3_GRAPH, {
      collapsedIds: getDefaultCollapsedNodeIds(V3_GRAPH)
    })
    expect(
      computeNodesRevealViewport({
        nodeIds: [OWNER_NODE_ID],
        layout,
        botSubCounts: NO_SUBS,
        currentViewport: { x: 80, y: -200, zoom: 1 },
        paneWidth: 1066,
        paneHeight: 688,
        obstructedRight: ORCHESTRATION_DRAWER_WIDTH
      })
    ).toBeNull()
  })

  it('moves a revealed node clear of the bottom-left zoom controls zone', () => {
    const layout = layoutOrchestrationGraph(V3_GRAPH, {
      collapsedIds: getDefaultCollapsedNodeIds(V3_GRAPH)
    })
    const paneWidth = 1066
    const paneHeight = 688
    const current = { x: -40, y: -140, zoom: 1 }
    const revealed = computeSelectionRevealViewport({
      nodeId: null,
      drawerWidth: ORCHESTRATION_DRAWER_WIDTH,
      layout,
      botSubCounts: NO_SUBS,
      currentViewport: current,
      paneWidth,
      paneHeight
    })
    expect(revealed).not.toBeNull()
    if (!revealed) {
      return
    }
    const ownerRect = onScreen(layout, revealed, OWNER_NODE_ID)
    expectInside(ownerRect, paneWidth, paneHeight)
    expectClearOfControls(ownerRect, paneHeight)
  })

  it('asks for no move when the drawer covers the whole pane', () => {
    const layout = layoutOrchestrationGraph(V3_GRAPH, {
      collapsedIds: getDefaultCollapsedNodeIds(V3_GRAPH)
    })
    expect(
      computeNodesRevealViewport({
        nodeIds: [dispatchNodeId('u2')],
        layout,
        botSubCounts: NO_SUBS,
        currentViewport: { x: 120, y: 20, zoom: 1 },
        paneWidth: 340,
        paneHeight: 688,
        obstructedRight: 340
      })
    ).toBeNull()
  })
})

describe('computeSelectionRevealViewport', () => {
  const layout = layoutOrchestrationGraph(V3_GRAPH, {
    collapsedIds: getDefaultCollapsedNodeIds(V3_GRAPH)
  })
  const base = {
    layout,
    botSubCounts: NO_SUBS,
    paneWidth: 1066,
    paneHeight: 688
  }

  it('brings the owner back once the selection clears over a clipped owner, and stays put while it shows', () => {
    const current = { x: -60, y: 20, zoom: 1 }
    expect(onScreen(layout, current, OWNER_NODE_ID).left).toBeLessThan(0)
    const shown = { x: 80, y: -200, zoom: 1 }

    const revealed = computeSelectionRevealViewport({
      ...base,
      nodeId: null,
      drawerWidth: ORCHESTRATION_DRAWER_WIDTH,
      currentViewport: current
    })

    expect(revealed?.zoom).toBe(1)
    if (revealed) {
      expectInside(onScreen(layout, revealed, OWNER_NODE_ID), base.paneWidth, base.paneHeight)
    }
    expect(
      computeSelectionRevealViewport({
        ...base,
        nodeId: null,
        drawerWidth: ORCHESTRATION_DRAWER_WIDTH,
        currentViewport: shown
      })
    ).toBeNull()
    expect(
      computeSelectionRevealViewport({
        ...base,
        nodeId: null,
        drawerWidth: 0,
        currentViewport: current
      })
    ).toBeNull()
  })

  it('pans a selected node out from under the drawer without zooming, and nowhere once it is in view', () => {
    const current = { x: 120, y: 20, zoom: 1 }
    const underDrawer = onScreen(layout, current, dispatchNodeId('u2'))
    expect(underDrawer.left).toBeGreaterThan(base.paneWidth - ORCHESTRATION_DRAWER_WIDTH)

    const revealed = computeSelectionRevealViewport({
      ...base,
      nodeId: dispatchNodeId('u2'),
      drawerWidth: ORCHESTRATION_DRAWER_WIDTH,
      currentViewport: current
    })

    expect(revealed).not.toBeNull()
    if (!revealed) {
      return
    }
    expect(revealed.zoom).toBe(1)
    expectInside(
      onScreen(layout, revealed, dispatchNodeId('u2')),
      base.paneWidth,
      base.paneHeight,
      base.paneWidth - ORCHESTRATION_DRAWER_WIDTH
    )
    for (const drawerWidth of [0, ORCHESTRATION_DRAWER_WIDTH]) {
      expect(
        computeSelectionRevealViewport({
          ...base,
          nodeId: dispatchNodeId('u2'),
          drawerWidth,
          currentViewport: revealed
        })
      ).toBeNull()
    }
  })
})

describe('drawerObstruction', () => {
  it('hides the drawer width while a usable canvas stays beside it, else the whole pane', () => {
    expect(drawerObstruction(ORCHESTRATION_DRAWER_WIDTH, 1066)).toBe(ORCHESTRATION_DRAWER_WIDTH)
    expect(drawerObstruction(ORCHESTRATION_DRAWER_WIDTH, 500)).toBe(ORCHESTRATION_DRAWER_WIDTH)
    expect(drawerObstruction(ORCHESTRATION_DRAWER_WIDTH, 499)).toBe(499)
    expect(drawerObstruction(ORCHESTRATION_DRAWER_WIDTH, 340)).toBe(340)
    expect(drawerObstruction(0, 340)).toBe(0)
  })
})
