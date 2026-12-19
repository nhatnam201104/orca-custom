import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type * as XyFlow from '@xyflow/react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import {
  botNodeId,
  buildOrchestrationGraph,
  chatNodeId,
  dispatchNodeId,
  OWNER_NODE_ID,
  UNKNOWN_PARENT_NODE_ID
} from '../../../../../shared/bots/orchestration-graph-model'
import {
  buildBotChatTreeOrchestrationGraph,
  botChatTreeToOrchestrationInput
} from './orchestration-canvas-presentation'
import { computeInitialOrchestrationViewport } from './orchestration-canvas-viewport'
import { computeUnfoldRevealViewport } from './orchestration-canvas-reveal-viewport'
import { buildOrchestrationFlowElements } from './orchestration-canvas-flow'
import {
  computeOrchestrationStats,
  computeSubtreeFilterMatches,
  getDefaultCollapsedNodeIds,
  layoutOrchestrationGraph
} from '../../../../../shared/bots/orchestration-graph-layout'
import type { BotChatTreeChat } from '../../../../../shared/bots/bot-chat-tree'
import {
  installOrchestrationTestWindow,
  orchestrationTestObserverCount,
  resetOrchestrationTestPane,
  resizeOrchestrationTestPane
} from './orchestration-canvas-test-window.test-support'
import { OrchestrationCanvas } from './OrchestrationCanvas'

const { setViewportSpy } = vi.hoisted(() => ({ setViewportSpy: vi.fn() }))

vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof XyFlow>()
  return {
    ...actual,
    useReactFlow: () => ({ ...actual.useReactFlow(), setViewport: setViewportSpy })
  }
})

beforeAll(() => {
  installOrchestrationTestWindow()
})

afterEach(() => {
  cleanup()
  resetOrchestrationTestPane()
})

const FIXED_NOW = 1_764_600_000_000

const SAMPLE_GRAPH = buildOrchestrationGraph({
  bots: [
    { id: 'lt', name: 'Lauren Tan', agent: 'claude', model: 'Opus 5.5' },
    { id: 'uc', name: 'Upwork CEO', agent: 'antigravity', model: 'Gemini Carbon' }
  ],
  chats: [
    { id: 'c1', botId: 'lt', title: 'Lỗi msw + giao diện cây', liveSessionId: null },
    { id: 'c2', botId: 'lt', title: 'ProjectSale #22 trang sản phẩm', liveSessionId: null },
    { id: 'c3', botId: 'uc', title: 'Hồ sơ Upwork', liveSessionId: null }
  ],
  rows: [
    {
      dispatchId: 'w1',
      creatorDispatchId: null,
      creatorSessionId: 'c1',
      assigneeSessionId: null,
      depth: 1,
      role: 'search',
      agent: 'claude',
      model: 'sonnet-5.5',
      state: 'completed',
      title: 'Điều tra lỗi msw',
      progressNote: null,
      createdAt: FIXED_NOW - 20 * 60_000,
      lastActivityAt: FIXED_NOW - 14 * 60_000,
      phase: 'approve',
      reviewOfDispatchId: null,
      reviewVerdict: null,
      itemRef: null,
      prUrl: null,
      pendingQuestion: null,
      followUpOf: null,
      retryOf: null
    },
    {
      dispatchId: 'w2',
      creatorDispatchId: null,
      creatorSessionId: 'c1',
      assigneeSessionId: null,
      depth: 1,
      role: 'code',
      agent: 'zcode',
      model: 'GLM',
      state: 'stopped',
      title: 'Prototype đọc DB',
      progressNote: null,
      createdAt: FIXED_NOW - 6 * 60_000,
      lastActivityAt: FIXED_NOW - 3 * 60_000,
      phase: 'spec',
      reviewOfDispatchId: null,
      reviewVerdict: null,
      itemRef: null,
      prUrl: null,
      pendingQuestion: null,
      followUpOf: null,
      retryOf: null
    },
    {
      dispatchId: 'a1',
      creatorDispatchId: null,
      creatorSessionId: 'c2',
      assigneeSessionId: null,
      depth: 1,
      role: 'code',
      agent: 'zcode',
      model: 'GLM',
      state: 'completed',
      title: 'Code /products/:slug',
      progressNote: null,
      createdAt: FIXED_NOW - 20 * 3_600_000,
      lastActivityAt: FIXED_NOW - 18 * 3_600_000,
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
      role: 'reviewer',
      agent: 'antigravity',
      model: 'carbon',
      state: 'completed',
      title: 'Review vòng 2',
      progressNote: null,
      createdAt: FIXED_NOW - 18 * 3_600_000,
      lastActivityAt: FIXED_NOW - 18 * 3_600_000,
      phase: 'review',
      reviewOfDispatchId: 'a1',
      reviewVerdict: 'pass',
      itemRef: null,
      prUrl: null,
      pendingQuestion: null,
      followUpOf: null,
      retryOf: null
    },
    {
      dispatchId: 'u1',
      creatorDispatchId: null,
      creatorSessionId: 'c3',
      assigneeSessionId: null,
      depth: 1,
      role: 'doc',
      agent: 'antigravity',
      model: 'hydrogen',
      state: 'working',
      title: 'Viết lại Overview hồ sơ',
      progressNote: null,
      createdAt: FIXED_NOW - 5 * 60_000,
      lastActivityAt: FIXED_NOW - 40_000,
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
      dispatchId: 'u2',
      creatorDispatchId: null,
      creatorSessionId: 'c3',
      assigneeSessionId: null,
      depth: 1,
      role: 'search',
      agent: 'zcode',
      model: 'GLM',
      state: 'asking',
      title: 'Chọn 5 job để apply',
      progressNote: null,
      createdAt: FIXED_NOW - 10 * 60_000,
      lastActivityAt: FIXED_NOW - 2 * 60_000,
      phase: 'code',
      reviewOfDispatchId: null,
      reviewVerdict: null,
      itemRef: null,
      prUrl: null,
      pendingQuestion: 'Fixed or hourly?',
      followUpOf: null,
      retryOf: null
    },
    {
      dispatchId: 'u3',
      creatorDispatchId: null,
      creatorSessionId: 'c3',
      assigneeSessionId: null,
      depth: 1,
      role: 'code',
      agent: 'zcode',
      model: 'GLM',
      state: 'failed',
      title: 'Chụp ảnh portfolio',
      progressNote: null,
      createdAt: FIXED_NOW - 9 * 60_000,
      lastActivityAt: FIXED_NOW - 6 * 60_000,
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
      dispatchId: 'o1',
      creatorDispatchId: null,
      creatorSessionId: 'cleared-chat',
      assigneeSessionId: null,
      depth: 1,
      role: null,
      agent: 'claude',
      model: null,
      state: 'completed',
      title: 'Orphan worker',
      progressNote: null,
      createdAt: FIXED_NOW - 7 * 3_600_000,
      lastActivityAt: FIXED_NOW - 6 * 3_600_000,
      phase: null,
      reviewOfDispatchId: null,
      reviewVerdict: null,
      itemRef: null,
      prUrl: null,
      pendingQuestion: null,
      followUpOf: null,
      retryOf: null
    }
  ]
})

describe('OrchestrationCanvas', () => {
  it('renders bar, stats, legend, nodes with folded completed branches, and sub-nodes', () => {
    const view = render(<OrchestrationCanvas graph={SAMPLE_GRAPH} now={FIXED_NOW} />)
    const { container } = view

    expect(view.getByText('Orchestration')).toBeTruthy()
    expect(view.getByText('All')).toBeTruthy()
    expect(view.getByText('Running')).toBeTruthy()
    expect(view.getByText('Needs attention')).toBeTruthy()
    expect(view.getByText('Lauren Tan')).toBeTruthy()
    expect(view.getByText('Upwork CEO')).toBeTruthy()
    expect(view.getByText('3/7 · Approve · waiting for your approval')).toBeTruthy()

    expect(container.querySelector(`[data-node-id="${OWNER_NODE_ID}"]`)).toBeTruthy()
    expect(container.querySelector(`[data-node-id="${botNodeId('lt')}"]`)).toBeTruthy()
    expect(container.querySelector(`[data-node-id="${chatNodeId('c1')}"]`)).toBeTruthy()
    expect(container.querySelector(`[data-node-id="${dispatchNodeId('w1')}"]`)).toBeTruthy()
    expect(container.querySelector(`[data-node-id="${dispatchNodeId('w2')}"]`)).toBeTruthy()
    expect(container.querySelector(`[data-node-id="${chatNodeId('c2')}"]`)).toBeTruthy()
    expect(container.querySelector(`[data-node-id="${UNKNOWN_PARENT_NODE_ID}"]`)).toBeTruthy()

    expect(container.querySelector(`[data-node-id="${dispatchNodeId('a1')}"]`)).toBeNull()
    expect(container.querySelector(`[data-node-id="${dispatchNodeId('o1')}"]`)).toBeNull()
    expect(container.querySelectorAll('.orchestration-node[data-kind="sub"]').length).toBe(6)
  })

  it('unfolds a collapsed branch on fold button click using direct child count badge', () => {
    const { container } = render(<OrchestrationCanvas graph={SAMPLE_GRAPH} now={FIXED_NOW} />)

    expect(container.querySelector(`[data-node-id="${dispatchNodeId('a1')}"]`)).toBeNull()
    const chatNode = container.querySelector(`[data-node-id="${chatNodeId('c2')}"]`)
    const foldButton = chatNode?.querySelector<HTMLButtonElement>('.orchestration-fold-btn')
    expect(foldButton?.textContent).toBe('+1')
    if (foldButton) {
      fireEvent.click(foldButton)
    }
    expect(container.querySelector(`[data-node-id="${dispatchNodeId('a1')}"]`)).toBeTruthy()
    expect(container.querySelector(`[data-node-id="${dispatchNodeId('r1')}"]`)).toBeTruthy()
  })

  it('dims non-matching nodes on Needs attention filter without moving layout and updates selection on click and keyboard', () => {
    const onSelectNode = vi.fn()
    const view = render(
      <OrchestrationCanvas graph={SAMPLE_GRAPH} onSelectNode={onSelectNode} now={FIXED_NOW} />
    )
    const { container } = view
    const readTransforms = (): string[] =>
      [...container.querySelectorAll<HTMLElement>('.react-flow__node')].map(
        (node) => node.style.transform
      )
    const beforeFilter = readTransforms()

    fireEvent.click(view.getByRole('button', { name: 'Needs attention' }))

    expect(readTransforms()).toEqual(beforeFilter)
    const c1 = container.querySelector(`[data-node-id="${chatNodeId('c1')}"]`)
    const c2 = container.querySelector(`[data-node-id="${chatNodeId('c2')}"]`)
    const u1 = container.querySelector(`[data-node-id="${dispatchNodeId('u1')}"]`)
    const u2 = container.querySelector(`[data-node-id="${dispatchNodeId('u2')}"]`)
    const u3 = container.querySelector(`[data-node-id="${dispatchNodeId('u3')}"]`)
    expect(c1?.getAttribute('data-dimmed')).toBeNull()
    expect(c2?.getAttribute('data-dimmed')).toBe('true')
    expect(u1?.getAttribute('data-dimmed')).toBe('true')
    expect(u2?.getAttribute('data-dimmed')).toBeNull()
    expect(u3?.getAttribute('data-dimmed')).toBeNull()

    if (u2) {
      fireEvent.click(u2)
    }
    expect(onSelectNode).toHaveBeenCalledWith(dispatchNodeId('u2'))
    expect(u2?.getAttribute('data-selected')).toBe('true')

    const c1Wrapper = container.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${chatNodeId('c1')}"]`
    )
    expect(c1Wrapper?.getAttribute('tabindex')).toBe('0')
    expect(c1Wrapper?.getAttribute('aria-label')).toBe(
      'Lỗi msw + giao diện cây, chat, waiting for your approval'
    )
    const subWrapper = container.querySelector<HTMLElement>(
      '.react-flow__node-orchestrationSubNode'
    )
    expect(subWrapper?.getAttribute('tabindex')).toBeNull()

    if (c1Wrapper) {
      fireEvent.keyDown(c1Wrapper, { key: 'Enter' })
    }
    expect(onSelectNode).toHaveBeenLastCalledWith(chatNodeId('c1'))

    const w1Wrapper = container.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${dispatchNodeId('w1')}"]`
    )
    if (w1Wrapper) {
      fireEvent.keyDown(w1Wrapper, { key: ' ' })
    }
    expect(onSelectNode).toHaveBeenLastCalledWith(dispatchNodeId('w1'))
  })

  it('maps asking-bot workers to working (never asking/attention) and treats chat live=needs-you as attention', () => {
    const askingBotWorker: BotChatTreeChat['running'][number] = {
      key: 'w-ask-bot',
      dispatchId: 'w-ask-bot',
      title: 'Waiting on bot lead',
      state: 'asking-bot',
      startedAt: FIXED_NOW - 60_000,
      createdAt: FIXED_NOW - 61_000,
      lastActivityAt: FIXED_NOW - 30_000,
      progressNote: null,
      model: null,
      depth: 1,
      agent: 'claude',
      pendingQuestion: true
    }
    const chats: BotChatTreeChat[] = [
      {
        chatId: 'chat-ask-bot',
        title: 'Worker asking coordinator',
        origin: 'home',
        live: 'idle',
        lastActiveAt: FIXED_NOW,
        unread: false,
        closed: false,
        running: [askingBotWorker],
        runningTotal: 1,
        finished: [],
        finishedTotal: 0,
        failedTotal: 0
      },
      {
        chatId: 'chat-needs-owner',
        title: 'Chat waiting on owner',
        origin: 'side',
        live: 'needs-you',
        lastActiveAt: FIXED_NOW,
        unread: false,
        closed: false,
        running: [],
        runningTotal: 0,
        finished: [
          {
            key: 'w-done',
            dispatchId: 'w-done',
            title: 'Already done',
            state: 'done',
            startedAt: FIXED_NOW - 120_000,
            createdAt: FIXED_NOW - 121_000,
            lastActivityAt: FIXED_NOW - 60_000,
            progressNote: null,
            model: null,
            depth: 1,
            settledAt: FIXED_NOW - 60_000,
            agent: 'claude'
          }
        ],
        finishedTotal: 1,
        failedTotal: 0
      }
    ]

    const input = botChatTreeToOrchestrationInput(
      { id: 'bot-1', name: 'Lead Bot', agent: 'claude' },
      chats
    )
    expect(input.rows[0]?.state).toBe('working')
    expect(input.rows[0]?.pendingQuestion).toBeNull()

    const graph = buildBotChatTreeOrchestrationGraph(
      { id: 'bot-1', name: 'Lead Bot', agent: 'claude' },
      chats
    )
    const askBotNode = graph.nodes.find((n) => n.id === dispatchNodeId('w-ask-bot'))
    expect(askBotNode?.status).toBe('working')

    const needsYouChat = graph.nodes.find((n) => n.id === chatNodeId('chat-needs-owner'))
    expect(needsYouChat?.status).toBe('asking')
    expect(needsYouChat?.aggregates.attention).toBeGreaterThan(0)

    const attention = computeSubtreeFilterMatches(graph, 'attention')
    expect(attention.has(dispatchNodeId('w-ask-bot'))).toBe(false)
    expect(attention.has(chatNodeId('chat-needs-owner'))).toBe(true)

    const stats = computeOrchestrationStats(graph)
    expect(stats).toEqual({ working: 1, asking: 1, failed: 0, completed: 1 })

    const collapsed = getDefaultCollapsedNodeIds(graph)
    expect(collapsed.has(chatNodeId('chat-needs-owner'))).toBe(false)
  })

  it('draws owner -> bot -> chat edges as live green-dashed when the chat waits on an approve gate', () => {
    const layout = layoutOrchestrationGraph(SAMPLE_GRAPH, {
      collapsedIds: getDefaultCollapsedNodeIds(SAMPLE_GRAPH)
    })
    const { flowEdges, flowNodes } = buildOrchestrationFlowElements({
      graph: SAMPLE_GRAPH,
      layout,
      filter: 'all',
      filterMatches: new Set(SAMPLE_GRAPH.nodes.map((n) => n.id)),
      resolvedBotSubs: new Map(),
      collapsedIds: getDefaultCollapsedNodeIds(SAMPLE_GRAPH),
      selectedNodeId: null,
      now: FIXED_NOW,
      t: (_key, fallback) => fallback
    })
    const ownerToLt = flowEdges.find(
      (e) => e.source === OWNER_NODE_ID && e.target === botNodeId('lt')
    )
    const ltToC1 = flowEdges.find(
      (e) => e.source === botNodeId('lt') && e.target === chatNodeId('c1')
    )
    const ltToC2 = flowEdges.find(
      (e) => e.source === botNodeId('lt') && e.target === chatNodeId('c2')
    )
    const c1ToW1 = flowEdges.find(
      (e) => e.source === chatNodeId('c1') && e.target === dispatchNodeId('w1')
    )

    expect(ownerToLt?.data?.edgeKind).toBe('live')
    expect(ltToC1?.data?.edgeKind).toBe('live')
    expect(ltToC2?.data?.edgeKind).toBe('delegate')
    expect(c1ToW1?.data?.edgeKind).toBe('delegate')
    expect(flowEdges.every((e) => e.focusable === false)).toBe(true)
    expect(
      flowNodes
        .filter((n) => n.type === 'orchestrationNode')
        .every(
          (n) =>
            n.focusable === true &&
            typeof n.ariaLabel === 'string' &&
            !n.ariaLabel.includes('dispatch:')
        )
    ).toBe(true)
  })

  it('opens v3 at readable ~1:1 scale on 1100x760 and pans unfolded children into view at 768 width', () => {
    const collapsed = getDefaultCollapsedNodeIds(SAMPLE_GRAPH)
    const layout = layoutOrchestrationGraph(SAMPLE_GRAPH, { collapsedIds: collapsed })
    const initial = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: new Map(),
      paneWidth: 1098,
      paneHeight: 690,
      bigGraph: false
    })
    expect(initial).not.toBeNull()
    expect(initial?.zoom ?? 0).toBeGreaterThanOrEqual(0.92)

    const revealed = computeUnfoldRevealViewport({
      nodeId: botNodeId('lt'),
      layout,
      botSubCounts: new Map(),
      currentViewport: { x: 250, y: 24, zoom: 1 },
      paneWidth: 718,
      paneHeight: 690
    })
    expect(revealed).not.toBeNull()
    const c2Pos = layout.positions.get(chatNodeId('c2'))
    expect(c2Pos).toBeDefined()
    if (revealed && c2Pos) {
      const rightEdgeOnScreen = (c2Pos.x + c2Pos.width + 18) * revealed.zoom + revealed.x
      expect(rightEdgeOnScreen).toBeLessThanOrEqual(718 - 20)
    }
  })

  function readTransform(view: ReturnType<typeof render>): { x: number; zoom: number } {
    const transform =
      view.container.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform
    const match = /translate\(([-\d.e]+)px,\s*([-\d.e]+)px\)\s*scale\(([-\d.e]+)\)/.exec(
      transform ?? ''
    )
    if (!match) {
      throw new Error(`No viewport transform in "${transform ?? ''}"`)
    }
    return { x: Number(match[1]), zoom: Number(match[3]) }
  }

  it('frames the flow for the pane it measured and shows the drawer only while a node is selected', async () => {
    const layout = layoutOrchestrationGraph(SAMPLE_GRAPH, {
      collapsedIds: getDefaultCollapsedNodeIds(SAMPLE_GRAPH)
    })
    const expected = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: new Map(),
      paneWidth: 1400,
      paneHeight: 1400,
      bigGraph: false,
      focusNodeId: dispatchNodeId('u2'),
      obstructedRight: 300
    })
    expect(expected).not.toBeNull()
    const view = render(
      <OrchestrationCanvas
        graph={SAMPLE_GRAPH}
        now={FIXED_NOW}
        defaultSelectedNodeId={dispatchNodeId('u2')}
        drawer={{ width: 300, content: <aside data-testid="node-drawer">Details</aside> }}
      />
    )

    expect(view.getByTestId('node-drawer')).toBeTruthy()
    expect(
      view.container.querySelector('[data-testid="node-drawer"]')?.closest('.react-flow__pane')
    ).toBeNull()
    if (expected) {
      expect(readTransform(view).x).toBeCloseTo(expected.x, 5)
      expect(readTransform(view).zoom).toBeCloseTo(expected.zoom, 5)
    }

    const u2Wrapper = view.container.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${dispatchNodeId('u2')}"]`
    )
    if (u2Wrapper) {
      u2Wrapper.focus()
      fireEvent.keyDown(u2Wrapper, { key: 'Escape' })
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(view.queryByTestId('node-drawer')).toBeNull()
    expect(document.activeElement).toBe(u2Wrapper)
  })

  it('pans a clicked node out from under the drawer without zooming', async () => {
    const drawerWidth = 400
    const view = render(
      <OrchestrationCanvas
        graph={SAMPLE_GRAPH}
        now={FIXED_NOW}
        drawer={{
          width: drawerWidth,
          content: <aside data-testid="node-drawer">Details</aside>
        }}
      />
    )
    const u2Box = layoutOrchestrationGraph(SAMPLE_GRAPH, {
      collapsedIds: getDefaultCollapsedNodeIds(SAMPLE_GRAPH)
    }).positions.get(dispatchNodeId('u2'))
    expect(u2Box).toBeDefined()
    const before = readTransform(view)
    if (!u2Box) {
      return
    }
    expect((u2Box.x + u2Box.width + 18) * before.zoom + before.x).toBeGreaterThan(
      1400 - drawerWidth
    )

    setViewportSpy.mockClear()
    const u2 = view.container.querySelector<HTMLElement>(`[data-node-id="${dispatchNodeId('u2')}"]`)
    if (u2) {
      fireEvent.click(u2)
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(view.getByTestId('node-drawer')).toBeTruthy()
    const rawTarget: unknown = setViewportSpy.mock.lastCall?.[0]
    const target =
      typeof rawTarget === 'object' &&
      rawTarget !== null &&
      'x' in rawTarget &&
      typeof rawTarget.x === 'number' &&
      'y' in rawTarget &&
      typeof rawTarget.y === 'number' &&
      'zoom' in rawTarget &&
      typeof rawTarget.zoom === 'number'
        ? { x: rawTarget.x, y: rawTarget.y, zoom: rawTarget.zoom }
        : undefined
    expect(target).toBeDefined()
    if (!target) {
      return
    }
    expect(target.zoom).toBe(before.zoom)
    expect((u2Box.x + u2Box.width + 18) * target.zoom + target.x).toBeLessThanOrEqual(
      1400 - drawerWidth
    )
  })

  it('tracks live pane resizes for drawer width and disconnects the ResizeObserver on unmount', () => {
    const view = render(
      <OrchestrationCanvas
        graph={SAMPLE_GRAPH}
        now={FIXED_NOW}
        defaultSelectedNodeId={dispatchNodeId('u2')}
        drawer={{ width: 300, content: <aside data-testid="node-drawer">Details</aside> }}
      />
    )
    const host = (): HTMLElement | null =>
      view.container.querySelector<HTMLElement>('.orchestration-drawer-host')
    expect(host()?.style.width).toBe('300px')
    expect(orchestrationTestObserverCount()).toBeGreaterThan(0)

    act(() => {
      resizeOrchestrationTestPane(360, 700)
    })
    expect(host()?.style.width).toBe('360px')

    act(() => {
      resizeOrchestrationTestPane(1100, 700)
    })
    expect(host()?.style.width).toBe('300px')

    view.unmount()
    expect(orchestrationTestObserverCount()).toBe(0)
  })

  it('unmounts the drawer host completely when the selected node disappears from the graph', () => {
    const view = render(
      <OrchestrationCanvas
        graph={SAMPLE_GRAPH}
        now={FIXED_NOW}
        defaultSelectedNodeId={dispatchNodeId('u2')}
        drawer={{ width: 300, content: <aside data-testid="node-drawer">Details</aside> }}
      />
    )
    expect(view.container.querySelector('.orchestration-drawer-host')).not.toBeNull()

    const withoutU2 = {
      nodes: SAMPLE_GRAPH.nodes.filter((node) => node.id !== dispatchNodeId('u2')),
      edges: SAMPLE_GRAPH.edges.filter(
        (edge) => edge.from !== dispatchNodeId('u2') && edge.to !== dispatchNodeId('u2')
      )
    }
    view.rerender(
      <OrchestrationCanvas
        graph={withoutU2}
        now={FIXED_NOW}
        drawer={{ width: 300, content: <aside data-testid="node-drawer">Details</aside> }}
      />
    )
    expect(view.container.querySelector('.orchestration-drawer-host')).toBeNull()
  })

  it('exposes aria-expanded on branch fold buttons', () => {
    const { container } = render(<OrchestrationCanvas graph={SAMPLE_GRAPH} now={FIXED_NOW} />)
    const chatNode = container.querySelector(`[data-node-id="${chatNodeId('c2')}"]`)
    const foldButton = chatNode?.querySelector<HTMLButtonElement>('.orchestration-fold-btn')
    expect(foldButton?.getAttribute('aria-expanded')).toBe('false')
    if (foldButton) {
      fireEvent.click(foldButton)
    }
    expect(foldButton?.getAttribute('aria-expanded')).toBe('true')
  })
})
