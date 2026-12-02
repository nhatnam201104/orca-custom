import { describe, expect, it } from 'vitest'
import {
  botNodeId,
  buildOrchestrationGraph,
  chatNodeId,
  dispatchNodeId,
  OWNER_NODE_ID,
  UNKNOWN_PARENT_NODE_ID,
  type OrchestrationGraph,
  type OrchestrationGraphBotInput,
  type OrchestrationGraphChatInput,
  type OrchestrationGraphRow
} from './orchestration-graph-model'
import {
  columnXForDepth,
  computeOrchestrationStats,
  computeSubNodePositions,
  computeSubtreeFilterMatches,
  getDefaultCollapsedNodeIds,
  layoutOrchestrationGraph,
  ORCHESTRATION_BOT_SUB_CLEARANCE,
  ORCHESTRATION_BOT_SUB_GAP,
  ORCHESTRATION_GROUP_GAP,
  ORCHESTRATION_NODE_HEIGHT,
  ORCHESTRATION_ROW_HEIGHT
} from './orchestration-graph-layout'

function makeBot(overrides: Partial<OrchestrationGraphBotInput> = {}): OrchestrationGraphBotInput {
  return {
    id: 'lt',
    name: 'Lauren Tan',
    agent: 'claude',
    model: 'Opus 5.5',
    ...overrides
  }
}

function makeChat(
  overrides: Partial<OrchestrationGraphChatInput> = {}
): OrchestrationGraphChatInput {
  return {
    id: 'c1',
    botId: 'lt',
    title: 'Main chat',
    liveSessionId: null,
    ...overrides
  }
}

function makeRow(overrides: Partial<OrchestrationGraphRow> = {}): OrchestrationGraphRow {
  return {
    dispatchId: 'w1',
    creatorDispatchId: null,
    creatorSessionId: 'c1',
    assigneeSessionId: null,
    depth: 1,
    role: null,
    agent: 'zcode',
    model: 'GLM',
    state: 'working',
    title: 'Worker',
    progressNote: null,
    createdAt: 1000,
    lastActivityAt: 1000,
    phase: 'code',
    reviewOfDispatchId: null,
    reviewVerdict: null,
    itemRef: null,
    prUrl: null,
    pendingQuestion: null,
    followUpOf: null,
    retryOf: null,
    ...overrides
  }
}

describe('layoutOrchestrationGraph', () => {
  it('places an empty graph with only the owner node at origin', () => {
    const graph = buildOrchestrationGraph({ bots: [], chats: [], rows: [] })
    const layout = layoutOrchestrationGraph(graph)

    expect(layout.visibleNodes.map((n) => n.id)).toEqual([OWNER_NODE_ID])
    expect(layout.visibleEdges).toEqual([])
    expect(layout.positions.get(OWNER_NODE_ID)).toEqual({
      x: 0,
      y: 0,
      width: 64,
      height: 64
    })
  })

  it('orders numbered siblings as numbers, so worker 4 sits above worker 27', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot()],
      chats: [makeChat()],
      rows: ['w27', 'w4', 'w28'].map((dispatchId) => makeRow({ dispatchId }))
    })
    const layout = layoutOrchestrationGraph(graph)

    const topToBottom = layout.visibleNodes
      .filter((node) => node.kind === 'worker')
      .sort((a, b) => (layout.positions.get(a.id)?.y ?? 0) - (layout.positions.get(b.id)?.y ?? 0))
      .map((node) => node.dispatchId)

    expect(topToBottom).toEqual(['w4', 'w27', 'w28'])
  })

  it('assigns x strictly by depth and centers parents on their visible children', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot({ id: 'lt' })],
      chats: [makeChat({ id: 'c1', botId: 'lt' })],
      rows: [
        makeRow({ dispatchId: 'w1', creatorSessionId: 'c1' }),
        makeRow({ dispatchId: 'w2', creatorSessionId: 'c1' }),
        makeRow({ dispatchId: 'w3', creatorSessionId: 'c1' })
      ]
    })

    const layout = layoutOrchestrationGraph(graph)
    const w1 = layout.positions.get(dispatchNodeId('w1'))
    const w2 = layout.positions.get(dispatchNodeId('w2'))
    const w3 = layout.positions.get(dispatchNodeId('w3'))
    const chat = layout.positions.get(chatNodeId('c1'))
    const bot = layout.positions.get(botNodeId('lt'))
    const owner = layout.positions.get(OWNER_NODE_ID)

    expect(owner?.x).toBe(columnXForDepth(0))
    expect(bot?.x).toBe(columnXForDepth(1))
    expect(bot?.width).toBe(196)
    expect(chat?.x).toBe(columnXForDepth(2))
    expect(w1?.x).toBe(columnXForDepth(3))

    expect(w1?.y).toBe(0)
    expect(w2?.y).toBe(ORCHESTRATION_ROW_HEIGHT)
    expect(w3?.y).toBe(ORCHESTRATION_ROW_HEIGHT * 2)
    expect(chat?.y).toBe((0 + ORCHESTRATION_ROW_HEIGHT * 2) / 2)
    expect(bot?.y).toBe(chat?.y)
    expect(owner?.y).toBe(bot?.y)
  })

  it('extends column x cleanly past depth 4', () => {
    expect(columnXForDepth(0)).toBe(0)
    expect(columnXForDepth(1)).toBe(210)
    expect(columnXForDepth(2)).toBe(520)
    expect(columnXForDepth(3)).toBe(740)
    expect(columnXForDepth(4)).toBe(980)
    expect(columnXForDepth(5)).toBe(1220)
    expect(columnXForDepth(6)).toBe(1460)
  })

  it('reserves extra vertical room under bot nodes for sub-nodes so the next depth-1 branch does not overlap', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot({ id: 'b1', name: 'Bot 1' }), makeBot({ id: 'b2', name: 'Bot 2' })],
      chats: [
        makeChat({ id: 'c1', botId: 'b1', title: 'Chat 1' }),
        makeChat({ id: 'c2', botId: 'b2', title: 'Chat 2' })
      ],
      rows: [
        makeRow({ dispatchId: 'w1', creatorSessionId: 'c1' }),
        makeRow({ dispatchId: 'w2', creatorSessionId: 'c2' })
      ]
    })

    const layout = layoutOrchestrationGraph(graph)
    const b1 = layout.positions.get(botNodeId('b1'))
    const b2 = layout.positions.get(botNodeId('b2'))
    const expectedMinNextY =
      (b1?.y ?? 0) +
      ORCHESTRATION_NODE_HEIGHT +
      ORCHESTRATION_BOT_SUB_GAP +
      ORCHESTRATION_BOT_SUB_CLEARANCE +
      ORCHESTRATION_GROUP_GAP

    expect(b1?.y).toBe(0)
    expect(b2?.y).toBe(expectedMinNextY)
  })

  it('counts collapsed nodes as leaves, hides their descendants, and recenters parents', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot({ id: 'lt' })],
      chats: [
        makeChat({ id: 'c1', botId: 'lt', title: 'Chat 1' }),
        makeChat({ id: 'c2', botId: 'lt', title: 'Chat 2' })
      ],
      rows: [
        makeRow({ dispatchId: 'w1', creatorSessionId: 'c1', state: 'working' }),
        makeRow({ dispatchId: 'w2', creatorSessionId: 'c1', state: 'working' }),
        makeRow({ dispatchId: 'w3', creatorSessionId: 'c2', state: 'completed' }),
        makeRow({ dispatchId: 'w4', creatorSessionId: 'c2', state: 'completed' })
      ]
    })

    const collapsedIds = new Set([chatNodeId('c2')])
    const layout = layoutOrchestrationGraph(graph, { collapsedIds })

    expect(layout.visibleNodes.some((n) => n.id === chatNodeId('c2'))).toBe(true)
    expect(layout.visibleNodes.some((n) => n.id === dispatchNodeId('w3'))).toBe(false)
    expect(layout.visibleNodes.some((n) => n.id === dispatchNodeId('w4'))).toBe(false)
    expect(layout.visibleEdges.some((e) => e.from === chatNodeId('c2'))).toBe(false)

    const w1 = layout.positions.get(dispatchNodeId('w1'))
    const w2 = layout.positions.get(dispatchNodeId('w2'))
    const c1 = layout.positions.get(chatNodeId('c1'))
    const c2 = layout.positions.get(chatNodeId('c2'))
    const bot = layout.positions.get(botNodeId('lt'))

    expect(w1?.y).toBe(0)
    expect(w2?.y).toBe(ORCHESTRATION_ROW_HEIGHT)
    expect(c1?.y).toBe(ORCHESTRATION_ROW_HEIGHT / 2)
    expect(c2?.y).toBe(ORCHESTRATION_ROW_HEIGHT * 2)
    expect(bot?.y).toBe(((c1?.y ?? 0) + (c2?.y ?? 0)) / 2)
  })

  it('computes centered sub-node coordinates below a bot card', () => {
    const subs = computeSubNodePositions(210, 100, 3)
    expect(subs).toHaveLength(3)
    expect(subs[1].x).toBe(210 + 196 / 2 - 26)
    expect(subs[0].x).toBe(subs[1].x - 92)
    expect(subs[2].x).toBe(subs[1].x + 92)
    expect(subs[0].y).toBe(100 + ORCHESTRATION_NODE_HEIGHT + ORCHESTRATION_BOT_SUB_GAP - 30)
  })

  it('folds completed chat and unknown-parent branches by default while leaving active or failing branches open', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot({ id: 'lt' })],
      chats: [
        makeChat({ id: 'c1', botId: 'lt', title: 'Live' }),
        makeChat({ id: 'c2', botId: 'lt', title: 'Done' })
      ],
      rows: [
        makeRow({ dispatchId: 'w1', creatorSessionId: 'c1', state: 'working' }),
        makeRow({ dispatchId: 'a1', creatorSessionId: 'c2', state: 'completed' }),
        makeRow({
          dispatchId: 'r1',
          creatorSessionId: 'c2',
          reviewOfDispatchId: 'a1',
          reviewVerdict: 'pass',
          state: 'completed'
        }),
        makeRow({ dispatchId: 'o1', creatorSessionId: 'cleared', state: 'completed' })
      ]
    })

    const c2Id = chatNodeId('c2')
    const defaults = getDefaultCollapsedNodeIds(graph)
    expect(defaults.has(c2Id)).toBe(true)
    expect(defaults.has(UNKNOWN_PARENT_NODE_ID)).toBe(true)
    expect(defaults.has(chatNodeId('c1'))).toBe(false)
    expect(defaults.has(botNodeId('lt'))).toBe(false)
  })

  it('keeps approve-gate chats expanded by default even when no child is actively running', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot({ id: 'lt' })],
      chats: [
        makeChat({ id: 'c1', botId: 'lt', title: 'Gate chat' }),
        makeChat({ id: 'c2', botId: 'lt', title: 'Done chat' })
      ],
      rows: [
        makeRow({ dispatchId: 'w1', creatorSessionId: 'c1', state: 'completed', phase: 'spec' }),
        makeRow({
          dispatchId: 'w2',
          creatorSessionId: 'c1',
          state: 'completed',
          phase: 'approve'
        }),
        makeRow({ dispatchId: 'w3', creatorSessionId: 'c1', state: 'stopped', phase: 'spec' }),
        makeRow({ dispatchId: 'a1', creatorSessionId: 'c2', state: 'completed', phase: 'pr' })
      ]
    })

    const defaults = getDefaultCollapsedNodeIds(graph)
    expect(defaults.has(chatNodeId('c1'))).toBe(false)
    expect(defaults.has(chatNodeId('c2'))).toBe(true)
  })

  it('tracks multi-level descendant counts separately from direct child counts', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot({ id: 'lt' })],
      chats: [makeChat({ id: 'c2', botId: 'lt', title: 'PR flow' })],
      rows: [
        makeRow({ dispatchId: 'a1', creatorSessionId: 'c2', state: 'completed', phase: 'code' }),
        makeRow({
          dispatchId: 'r1',
          creatorDispatchId: 'a1',
          creatorSessionId: 'c2',
          reviewOfDispatchId: 'a1',
          reviewVerdict: 'fail',
          state: 'completed',
          phase: 'review',
          createdAt: 1000
        }),
        makeRow({
          dispatchId: 'r2',
          creatorDispatchId: 'a1',
          creatorSessionId: 'c2',
          reviewOfDispatchId: 'a1',
          reviewVerdict: 'pass',
          state: 'completed',
          phase: 'review',
          createdAt: 2000
        }),
        makeRow({
          dispatchId: 'a2',
          creatorDispatchId: 'a1',
          creatorSessionId: 'c2',
          state: 'completed',
          phase: 'pr'
        })
      ]
    })

    const layout = layoutOrchestrationGraph(graph, {
      collapsedIds: new Set([chatNodeId('c2')])
    })
    expect(layout.childCounts.get(chatNodeId('c2'))).toBe(1)
    expect(layout.descendantCounts.get(chatNodeId('c2'))).toBe(4)
    expect(layout.descendantCounts.get(dispatchNodeId('a1'))).toBe(3)
  })

  it('handles special characters in ids through S2 helpers without hard-coded id formats', () => {
    const botId = 'bot/a:b?c'
    const chatId = 'chat#1/2'
    const dispatchId = 'disp:a b/c'
    const graph = buildOrchestrationGraph({
      bots: [makeBot({ id: botId, name: 'Special Bot' })],
      chats: [makeChat({ id: chatId, botId, title: 'Special Chat' })],
      rows: [makeRow({ dispatchId, creatorSessionId: chatId, state: 'working' })]
    })

    const layout = layoutOrchestrationGraph(graph)
    expect(layout.positions.has(botNodeId(botId))).toBe(true)
    expect(layout.positions.has(chatNodeId(chatId))).toBe(true)
    expect(layout.positions.has(dispatchNodeId(dispatchId))).toBe(true)
  })

  it('matches approve gates in attention filter and ignores superseded historical fail reviews', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot({ id: 'lt' })],
      chats: [
        makeChat({ id: 'c1', botId: 'lt', title: 'Gate' }),
        makeChat({ id: 'c2', botId: 'lt', title: 'Passed after round 2' })
      ],
      rows: [
        makeRow({
          dispatchId: 'w1',
          creatorSessionId: 'c1',
          state: 'completed',
          phase: 'approve'
        }),
        makeRow({ dispatchId: 'a1', creatorSessionId: 'c2', state: 'completed', phase: 'code' }),
        makeRow({
          dispatchId: 'r1',
          creatorDispatchId: 'a1',
          creatorSessionId: 'c2',
          reviewOfDispatchId: 'a1',
          reviewVerdict: 'fail',
          state: 'completed',
          phase: 'review',
          createdAt: 1000
        }),
        makeRow({
          dispatchId: 'r2',
          creatorDispatchId: 'a1',
          creatorSessionId: 'c2',
          reviewOfDispatchId: 'a1',
          reviewVerdict: 'pass',
          state: 'completed',
          phase: 'review',
          createdAt: 2000
        })
      ]
    })

    const attention = computeSubtreeFilterMatches(graph, 'attention')
    expect(attention.has(botNodeId('lt'))).toBe(true)
    expect(attention.has(chatNodeId('c1'))).toBe(true)
    expect(attention.has(dispatchNodeId('w1'))).toBe(false)
    expect(attention.has(chatNodeId('c2'))).toBe(false)
    expect(attention.has(dispatchNodeId('r1'))).toBe(false)

    const stats = computeOrchestrationStats(graph)
    expect(stats).toEqual({ working: 0, asking: 1, failed: 0, completed: 3 })

    const askingGateGraph: OrchestrationGraph = {
      ...graph,
      nodes: graph.nodes.map((node) =>
        node.id === chatNodeId('c1') ? { ...node, status: 'asking' } : node
      )
    }
    expect(computeOrchestrationStats(askingGateGraph)).toEqual({
      working: 0,
      asking: 1,
      failed: 0,
      completed: 3
    })
  })

  it('computes subtree filter matches for running and attention without altering layout', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot({ id: 'lt' })],
      chats: [
        makeChat({ id: 'c1', botId: 'lt', title: 'Active' }),
        makeChat({ id: 'c2', botId: 'lt', title: 'Done' })
      ],
      rows: [
        makeRow({ dispatchId: 'u1', creatorSessionId: 'c1', state: 'working' }),
        makeRow({
          dispatchId: 'u2',
          creatorSessionId: 'c1',
          state: 'asking',
          pendingQuestion: 'Which one?'
        }),
        makeRow({ dispatchId: 'u3', creatorSessionId: 'c1', state: 'failed' }),
        makeRow({ dispatchId: 'd1', creatorSessionId: 'c2', state: 'completed' })
      ]
    })

    const runningMatches = computeSubtreeFilterMatches(graph, 'running')
    expect(runningMatches.has(OWNER_NODE_ID)).toBe(true)
    expect(runningMatches.has(botNodeId('lt'))).toBe(true)
    expect(runningMatches.has(chatNodeId('c1'))).toBe(true)
    expect(runningMatches.has(dispatchNodeId('u1'))).toBe(true)
    expect(runningMatches.has(dispatchNodeId('u2'))).toBe(true)
    expect(runningMatches.has(dispatchNodeId('u3'))).toBe(false)
    expect(runningMatches.has(chatNodeId('c2'))).toBe(false)

    const attentionMatches = computeSubtreeFilterMatches(graph, 'attention')
    expect(attentionMatches.has(dispatchNodeId('u1'))).toBe(false)
    expect(attentionMatches.has(dispatchNodeId('u2'))).toBe(true)
    expect(attentionMatches.has(dispatchNodeId('u3'))).toBe(true)
    expect(attentionMatches.has(chatNodeId('c2'))).toBe(false)

    const stats = computeOrchestrationStats(graph)
    expect(stats).toEqual({ working: 1, asking: 1, failed: 1, completed: 1 })
  })

  it('guards defensively against malformed cyclic edges in a raw graph', () => {
    const base = buildOrchestrationGraph({
      bots: [makeBot({ id: 'lt' })],
      chats: [],
      rows: []
    })
    const cyclicGraph: OrchestrationGraph = {
      nodes: base.nodes.map((node) =>
        node.id === OWNER_NODE_ID ? { ...node, parentId: botNodeId('lt') } : node
      ),
      edges: [...base.edges, { from: botNodeId('lt'), to: OWNER_NODE_ID, kind: 'delegate' }]
    }
    const layout = layoutOrchestrationGraph(cyclicGraph)
    expect(layout.visibleNodes.length).toBeGreaterThanOrEqual(1)
  })

  it('handles deep chains iteratively without call-stack overflow and folds non-active chats on big graphs', () => {
    const deepCount = 12_000
    const deepRows: OrchestrationGraphRow[] = Array.from({ length: deepCount }, (_, i) =>
      makeRow({
        dispatchId: `d-${i}`,
        creatorDispatchId: i === 0 ? null : `d-${i - 1}`,
        creatorSessionId: 'c1',
        depth: i + 1,
        state: i === deepCount - 1 ? 'working' : 'completed'
      })
    )
    const deepGraph = buildOrchestrationGraph({
      bots: [makeBot({ id: 'lt' })],
      chats: [makeChat({ id: 'c1', botId: 'lt', title: 'Deep' })],
      rows: deepRows
    })

    const layout = layoutOrchestrationGraph(deepGraph)
    expect(layout.visibleNodes).toHaveLength(deepCount + 3)
    expect(layout.descendantCounts.get(chatNodeId('c1'))).toBe(deepCount)
    const running = computeSubtreeFilterMatches(deepGraph, 'running')
    expect(running.has(dispatchNodeId(`d-${deepCount - 1}`))).toBe(true)
    expect(running.has(OWNER_NODE_ID)).toBe(true)

    const bigGraph = buildOrchestrationGraph({
      bots: [makeBot({ id: 'b1' }), makeBot({ id: 'b2' })],
      chats: [
        makeChat({ id: 'c-active', botId: 'b1', title: 'Running' }),
        makeChat({ id: 'c-stopped', botId: 'b1', title: 'Stopped' }),
        makeChat({ id: 'c-done', botId: 'b2', title: 'Done' })
      ],
      rows: [
        ...Array.from({ length: 20 }, (_, i) =>
          makeRow({
            dispatchId: `act-${i}`,
            creatorSessionId: 'c-active',
            state: i === 0 ? 'working' : 'completed'
          })
        ),
        ...Array.from({ length: 20 }, (_, i) =>
          makeRow({
            dispatchId: `stp-${i}`,
            creatorSessionId: 'c-stopped',
            state: 'stopped'
          })
        ),
        ...Array.from({ length: 20 }, (_, i) =>
          makeRow({
            dispatchId: `dn-${i}`,
            creatorSessionId: 'c-done',
            state: 'completed'
          })
        )
      ]
    })

    const collapsed = getDefaultCollapsedNodeIds(bigGraph)
    expect(collapsed.has(chatNodeId('c-active'))).toBe(false)
    expect(collapsed.has(chatNodeId('c-stopped'))).toBe(true)
    expect(collapsed.has(chatNodeId('c-done'))).toBe(true)
  })
})
