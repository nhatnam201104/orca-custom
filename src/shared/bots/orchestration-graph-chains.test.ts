import { describe, expect, it } from 'vitest'
import {
  botNodeId,
  buildOrchestrationGraph,
  chatNodeId,
  dispatchNodeId,
  ORCHESTRATION_PHASES,
  OWNER_NODE_ID,
  UNKNOWN_PARENT_NODE_ID,
  type OrchestrationGraphBotInput,
  type OrchestrationGraphChatInput,
  type OrchestrationGraphInput,
  type OrchestrationGraphRow
} from './orchestration-graph-model'

function makeBot(overrides: Partial<OrchestrationGraphBotInput> = {}): OrchestrationGraphBotInput {
  return {
    id: 'bot-1',
    name: 'Lauren Tan',
    agent: 'claude',
    model: 'claude-opus-5-5',
    ...overrides
  }
}

function makeChat(
  overrides: Partial<OrchestrationGraphChatInput> = {}
): OrchestrationGraphChatInput {
  return {
    id: 'chat-1',
    botId: 'bot-1',
    title: 'Main thread',
    liveSessionId: null,
    ...overrides
  }
}

function makeRow(overrides: Partial<OrchestrationGraphRow> = {}): OrchestrationGraphRow {
  return {
    dispatchId: 'disp-1',
    creatorDispatchId: null,
    creatorSessionId: 'chat-1',
    assigneeSessionId: null,
    depth: 1,
    role: null,
    agent: 'zcode',
    model: 'glm-4',
    state: 'completed',
    title: 'Implement feature',
    progressNote: null,
    createdAt: overrides.lastActivityAt ?? 1000,
    lastActivityAt: 1000,
    phase: null,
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

describe('buildOrchestrationGraph chains, cycles, and session resolution', () => {
  it('resolves parents in priority order including live-at-createdAt and completed session parents', () => {
    const bot = makeBot()
    const chat = makeChat({ id: 'chat-root', liveSessionId: 'chat-live' })
    const rows: OrchestrationGraphRow[] = [
      makeRow({
        dispatchId: 'w-root',
        creatorSessionId: 'chat-root',
        assigneeSessionId: 'sess-root',
        state: 'working',
        createdAt: 100,
        lastActivityAt: 100
      }),
      makeRow({
        dispatchId: 'w-other-live',
        creatorSessionId: 'chat-live',
        assigneeSessionId: 'sess-other',
        state: 'working',
        createdAt: 200,
        lastActivityAt: 200
      }),
      makeRow({
        dispatchId: 'w-by-creator-dispatch',
        creatorDispatchId: 'w-root',
        creatorSessionId: 'sess-other',
        state: 'working',
        createdAt: 300,
        lastActivityAt: 300
      }),
      makeRow({
        dispatchId: 'w-settled-early',
        creatorSessionId: 'chat-root',
        assigneeSessionId: 'sess-shared',
        state: 'completed',
        createdAt: 100,
        lastActivityAt: 150
      }),
      makeRow({
        dispatchId: 'w-live-at-child-created',
        creatorSessionId: 'chat-root',
        assigneeSessionId: 'sess-shared',
        state: 'completed',
        createdAt: 200,
        lastActivityAt: 450
      }),
      makeRow({
        dispatchId: 'w-created-after-child',
        creatorSessionId: 'chat-root',
        assigneeSessionId: 'sess-shared',
        state: 'working',
        createdAt: 500,
        lastActivityAt: 600
      }),
      makeRow({
        dispatchId: 'w-by-live-at-createdAt',
        creatorSessionId: 'sess-shared',
        state: 'completed',
        createdAt: 400,
        lastActivityAt: 420
      }),
      makeRow({
        dispatchId: 'w-by-cleared-chat',
        creatorDispatchId: 'missing-dispatch',
        creatorSessionId: 'chat-live',
        state: 'completed',
        createdAt: 450,
        lastActivityAt: 450
      }),
      makeRow({
        dispatchId: 'w-completed-parent',
        creatorSessionId: 'chat-root',
        assigneeSessionId: 'sess-done',
        state: 'completed',
        createdAt: 120,
        lastActivityAt: 140
      }),
      makeRow({
        dispatchId: 'w-child-of-completed',
        creatorSessionId: 'sess-done',
        state: 'completed',
        createdAt: 500,
        lastActivityAt: 510
      })
    ]

    const graph = buildOrchestrationGraph({ bots: [bot], chats: [chat], rows })
    const parentOf = new Map(graph.nodes.map((node) => [node.id, node.parentId]))

    expect(parentOf.get(dispatchNodeId('w-root'))).toBe(chatNodeId('chat-root'))
    expect(parentOf.get(dispatchNodeId('w-other-live'))).toBe(chatNodeId('chat-root'))
    expect(parentOf.get(dispatchNodeId('w-by-creator-dispatch'))).toBe(dispatchNodeId('w-root'))
    expect(parentOf.get(dispatchNodeId('w-by-live-at-createdAt'))).toBe(
      dispatchNodeId('w-live-at-child-created')
    )
    expect(parentOf.get(dispatchNodeId('w-by-cleared-chat'))).toBe(chatNodeId('chat-root'))
    expect(parentOf.get(dispatchNodeId('w-child-of-completed'))).toBe(
      dispatchNodeId('w-completed-parent')
    )
  })

  it('prefers live-at-createdAt over later-created dispatches and picks latest created before child when none live', () => {
    const bot = makeBot()
    const chat = makeChat({ id: 'chat-1' })
    const rows: OrchestrationGraphRow[] = [
      makeRow({
        dispatchId: 'p-early',
        creatorSessionId: 'chat-1',
        assigneeSessionId: 'sess-x',
        state: 'completed',
        createdAt: 100,
        lastActivityAt: 120
      }),
      makeRow({
        dispatchId: 'p-mid',
        creatorSessionId: 'chat-1',
        assigneeSessionId: 'sess-x',
        state: 'completed',
        createdAt: 200,
        lastActivityAt: 220
      }),
      makeRow({
        dispatchId: 'p-future',
        creatorSessionId: 'chat-1',
        assigneeSessionId: 'sess-x',
        state: 'working',
        createdAt: 500,
        lastActivityAt: 550
      }),
      makeRow({
        dispatchId: 'c-after-settled',
        creatorSessionId: 'sess-x',
        state: 'working',
        createdAt: 300,
        lastActivityAt: 310
      }),
      makeRow({
        dispatchId: 'c-before-any',
        creatorSessionId: 'sess-x',
        state: 'completed',
        createdAt: 50,
        lastActivityAt: 60
      })
    ]

    const graph = buildOrchestrationGraph({ bots: [bot], chats: [chat], rows })
    const parentOf = new Map(graph.nodes.map((node) => [node.id, node.parentId]))

    expect(parentOf.get(dispatchNodeId('c-after-settled'))).toBe(dispatchNodeId('p-mid'))
    expect(parentOf.get(dispatchNodeId('c-before-any'))).toBe(UNKNOWN_PARENT_NODE_ID)
  })

  it('ignores self-chain links on retries and keeps inline chat-session workers under their chat', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot()],
      chats: [makeChat({ id: 'chat-1' })],
      rows: [
        makeRow({
          dispatchId: 'd-root',
          creatorDispatchId: null,
          creatorSessionId: 'chat-1',
          state: 'failed',
          createdAt: 100,
          lastActivityAt: 100
        }),
        makeRow({
          dispatchId: 'd-retry',
          retryOf: 'd-root',
          creatorDispatchId: 'd-root',
          creatorSessionId: 'chat-1',
          state: 'completed',
          createdAt: 200,
          lastActivityAt: 200
        }),
        makeRow({
          dispatchId: 'w-inline-1',
          creatorSessionId: 'chat-1',
          assigneeSessionId: 'chat-1',
          state: 'working',
          createdAt: 100,
          lastActivityAt: 100
        }),
        makeRow({
          dispatchId: 'w-inline-2',
          creatorSessionId: 'chat-1',
          assigneeSessionId: 'chat-1',
          state: 'working',
          createdAt: 200,
          lastActivityAt: 200
        })
      ]
    })

    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    expect(byId.get(dispatchNodeId('d-root'))?.parentId).toBe(chatNodeId('chat-1'))
    expect(byId.get(dispatchNodeId('w-inline-1'))?.parentId).toBe(chatNodeId('chat-1'))
    expect(byId.get(dispatchNodeId('w-inline-2'))?.parentId).toBe(chatNodeId('chat-1'))
  })

  it('selects deepest link in follow-up/retry chain even when root has higher lastActivityAt', () => {
    const bot = makeBot()
    const chat = makeChat()
    const rows: OrchestrationGraphRow[] = [
      makeRow({
        dispatchId: 'd-1',
        title: 'Original task',
        agent: 'claude',
        model: 'sonnet-5.5',
        state: 'failed',
        progressNote: 'Timed out (late teardown)',
        createdAt: 100,
        lastActivityAt: 900,
        phase: 'code',
        creatorSessionId: 'chat-1'
      }),
      makeRow({
        dispatchId: 'd-2',
        retryOf: 'd-1',
        title: 'Retry attempt',
        agent: 'zcode',
        model: 'glm-4.5',
        state: 'completed',
        progressNote: 'Fixed tests',
        createdAt: 200,
        lastActivityAt: 200,
        phase: null,
        creatorSessionId: 'chat-1'
      }),
      makeRow({
        dispatchId: 'd-3',
        followUpOf: 'd-2',
        title: 'Send PR link',
        agent: 'zcode',
        model: 'glm-4.5',
        state: 'working',
        progressNote: 'Opening PR',
        createdAt: 300,
        lastActivityAt: 300,
        phase: 'pr',
        prUrl: 'https://github.com/org/repo/pull/99',
        assigneeSessionId: 'sess-d3',
        creatorSessionId: 'chat-1'
      }),
      makeRow({
        dispatchId: 'child-of-d2',
        creatorDispatchId: 'd-2',
        creatorSessionId: null,
        state: 'completed',
        createdAt: 250,
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 'rev-of-d3',
        reviewOfDispatchId: 'd-3',
        reviewVerdict: 'pass',
        state: 'completed',
        createdAt: 310,
        lastActivityAt: 310
      }),
      makeRow({
        dispatchId: 'child-via-session',
        creatorDispatchId: null,
        creatorSessionId: 'sess-d3',
        state: 'working',
        createdAt: 320,
        lastActivityAt: 320
      }),
      makeRow({
        dispatchId: 'orphan-followup-root-missing',
        followUpOf: 'missing-root',
        creatorSessionId: 'chat-1',
        state: 'completed',
        createdAt: 150,
        lastActivityAt: 150
      })
    ]

    const graph = buildOrchestrationGraph({ bots: [bot], chats: [chat], rows })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    const collapsed = byId.get(dispatchNodeId('d-1'))
    expect(collapsed?.attempts).toBe(3)
    expect(collapsed?.label).toBe('Original task')
    expect(collapsed?.status).toBe('working')
    expect(collapsed?.progressNote).toBe('Opening PR')
    expect(collapsed?.agent).toBe('zcode')
    expect(collapsed?.model).toBe('glm-4.5')
    expect(collapsed?.phase).toBe('pr')
    expect(collapsed?.prUrl).toBe('https://github.com/org/repo/pull/99')
    expect(collapsed?.latestDispatchId).toBe('d-3')

    expect(byId.get(dispatchNodeId('child-of-d2'))?.parentId).toBe(dispatchNodeId('d-1'))
    expect(byId.get(dispatchNodeId('rev-of-d3'))?.parentId).toBe(dispatchNodeId('d-1'))
    expect(byId.get(dispatchNodeId('child-via-session'))?.parentId).toBe(dispatchNodeId('d-1'))
    expect(byId.get(dispatchNodeId('orphan-followup-root-missing'))?.attempts).toBe(1)
    expect(byId.get(dispatchNodeId('orphan-followup-root-missing'))?.parentId).toBe(
      chatNodeId('chat-1')
    )
  })

  it('breaks parent, review, self-loop, and follow-up cycles and places cyclic rows in unknown-parent', () => {
    const bot = makeBot()
    const chat = makeChat()
    const rows: OrchestrationGraphRow[] = [
      makeRow({ dispatchId: 'c-self', creatorDispatchId: 'c-self', creatorSessionId: null }),
      makeRow({ dispatchId: 'c-a', creatorDispatchId: 'c-b', creatorSessionId: null }),
      makeRow({ dispatchId: 'c-b', creatorDispatchId: 'c-a', creatorSessionId: null }),
      makeRow({ dispatchId: 'c-child', creatorDispatchId: 'c-a', creatorSessionId: null }),
      makeRow({ dispatchId: 'r-x', reviewOfDispatchId: 'r-y', creatorSessionId: null }),
      makeRow({ dispatchId: 'r-y', reviewOfDispatchId: 'r-x', creatorSessionId: null }),
      makeRow({ dispatchId: 'f-1', followUpOf: 'f-2', creatorSessionId: 'chat-1' }),
      makeRow({ dispatchId: 'f-2', retryOf: 'f-1', creatorSessionId: 'chat-1' }),
      makeRow({ dispatchId: 'f-3', followUpOf: 'f-1', creatorSessionId: 'chat-1' })
    ]

    const graph = buildOrchestrationGraph({ bots: [bot], chats: [chat], rows })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.get(dispatchNodeId('c-self'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
    expect(byId.get(dispatchNodeId('c-a'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
    expect(byId.get(dispatchNodeId('c-b'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
    expect(byId.get(dispatchNodeId('c-child'))?.parentId).toBe(dispatchNodeId('c-a'))
    expect(byId.get(dispatchNodeId('r-x'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
    expect(byId.get(dispatchNodeId('r-y'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
    expect(byId.get(dispatchNodeId('f-1'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
    expect(byId.get(dispatchNodeId('f-2'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
    expect(byId.get(dispatchNodeId('f-3'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
  })

  it('handles 12,000-deep linear worker and follow-up chains iteratively without throwing', () => {
    const depth = 12_000
    const deepWorkers: OrchestrationGraphRow[] = Array.from({ length: depth }, (_, i) =>
      makeRow({
        dispatchId: `deep_${String(i).padStart(5, '0')}`,
        creatorDispatchId: i === 0 ? null : `deep_${String(i - 1).padStart(5, '0')}`,
        creatorSessionId: i === 0 ? 'chat-1' : null,
        depth: i + 1,
        createdAt: i + 1,
        lastActivityAt: i + 1
      })
    )
    const graph = buildOrchestrationGraph({
      bots: [makeBot()],
      chats: [makeChat()],
      rows: deepWorkers
    })
    expect(graph.nodes.length).toBe(depth + 3)
    expect(graph.nodes.at(-1)?.depth).toBe(depth + 2)

    const deepFollowUps: OrchestrationGraphRow[] = Array.from({ length: depth }, (_, i) =>
      makeRow({
        dispatchId: `fup_${String(i).padStart(5, '0')}`,
        followUpOf: i === 0 ? null : `fup_${String(i - 1).padStart(5, '0')}`,
        creatorSessionId: 'chat-1',
        createdAt: i + 1,
        lastActivityAt: i + 1
      })
    )
    const collapsedGraph = buildOrchestrationGraph({
      bots: [makeBot()],
      chats: [makeChat()],
      rows: deepFollowUps
    })
    expect(collapsedGraph.nodes.length).toBe(4)
    expect(collapsedGraph.nodes.find((n) => n.id === dispatchNodeId('fup_00000'))?.attempts).toBe(
      depth
    )
  })

  it('supports determinism and immutability checks across shuffled inputs', () => {
    const bots = [makeBot({ id: 'b2', name: 'Beta' }), makeBot({ id: 'b1', name: 'Alpha' })]
    const chats = [
      makeChat({ id: 'c2', botId: 'b2', title: 'Two' }),
      makeChat({ id: 'c1', botId: 'b1', title: 'One' })
    ]
    const rows = [
      makeRow({ dispatchId: 'w2', creatorSessionId: 'c1', createdAt: 200, lastActivityAt: 200 }),
      makeRow({ dispatchId: 'w1', creatorSessionId: 'c1', createdAt: 100, lastActivityAt: 100 }),
      makeRow({
        dispatchId: 'r1',
        reviewOfDispatchId: 'w1',
        reviewVerdict: 'pass',
        createdAt: 150,
        lastActivityAt: 150
      })
    ]

    const inputA: OrchestrationGraphInput = {
      bots: Object.freeze(bots.map((b) => Object.freeze({ ...b }))),
      chats: Object.freeze(chats.map((c) => Object.freeze({ ...c }))),
      rows: Object.freeze(rows.map((r) => Object.freeze({ ...r })))
    }
    const inputB: OrchestrationGraphInput = {
      bots: bots.toReversed(),
      chats: chats.toReversed(),
      rows: rows.toReversed()
    }

    expect(buildOrchestrationGraph(inputA)).toEqual(buildOrchestrationGraph(inputB))
    expect(ORCHESTRATION_PHASES.length).toBe(7)
    expect(botNodeId('b1')).toBe('bot:b1')
    expect(OWNER_NODE_ID).toBe('owner')
  })

  it('uses the creator member createdAt for collapsed chains and prioritizes known chat sessions over session index', () => {
    const graphA = buildOrchestrationGraph({
      bots: [makeBot()],
      chats: [makeChat({ id: 'chat-1' })],
      rows: [
        makeRow({
          dispatchId: 'p-coord',
          creatorSessionId: 'chat-1',
          assigneeSessionId: 'sess-coord',
          state: 'working',
          createdAt: 200,
          lastActivityAt: 400
        }),
        makeRow({
          dispatchId: 'c-null-root',
          creatorDispatchId: null,
          creatorSessionId: null,
          state: 'failed',
          createdAt: 100,
          lastActivityAt: 110
        }),
        makeRow({
          dispatchId: 'c-sess-retry',
          retryOf: 'c-null-root',
          creatorDispatchId: null,
          creatorSessionId: 'sess-coord',
          state: 'working',
          createdAt: 300,
          lastActivityAt: 350
        })
      ]
    })
    expect(graphA.nodes.find((n) => n.id === dispatchNodeId('c-null-root'))?.parentId).toBe(
      dispatchNodeId('p-coord')
    )

    const graphB = buildOrchestrationGraph({
      bots: [makeBot()],
      chats: [makeChat({ id: 'chat-1' })],
      rows: [
        makeRow({
          dispatchId: 'w-parent',
          creatorSessionId: 'chat-1',
          assigneeSessionId: 'sess-p',
          state: 'working',
          createdAt: 1000,
          lastActivityAt: 1100
        }),
        makeRow({
          dispatchId: 'w-child',
          creatorSessionId: 'sess-p',
          assigneeSessionId: 'chat-1',
          state: 'working',
          createdAt: 1000,
          lastActivityAt: 1050
        })
      ]
    })
    const byIdB = new Map(graphB.nodes.map((n) => [n.id, n]))
    expect(byIdB.get(dispatchNodeId('w-parent'))?.parentId).toBe(chatNodeId('chat-1'))
    expect(byIdB.get(dispatchNodeId('w-child'))?.parentId).toBe(dispatchNodeId('w-parent'))
  })

  it('resolves chain parent from the single earliest member with creator info and rejects self or descendant session parents', () => {
    const graphConsistentMember = buildOrchestrationGraph({
      bots: [makeBot()],
      chats: [makeChat({ id: 'chat-1', liveSessionId: 'chat-live-1' })],
      rows: [
        makeRow({
          dispatchId: 'w-other',
          creatorSessionId: 'chat-1',
          state: 'completed',
          createdAt: 50,
          lastActivityAt: 60
        }),
        makeRow({
          dispatchId: 'ch-root',
          creatorDispatchId: null,
          creatorSessionId: 'chat-live-1',
          state: 'failed',
          createdAt: 100,
          lastActivityAt: 110
        }),
        makeRow({
          dispatchId: 'ch-retry',
          retryOf: 'ch-root',
          creatorDispatchId: 'w-other',
          creatorSessionId: 'chat-live-1',
          state: 'working',
          createdAt: 300,
          lastActivityAt: 350
        })
      ]
    })
    expect(
      graphConsistentMember.nodes.find((n) => n.id === dispatchNodeId('ch-root'))?.parentId
    ).toBe(chatNodeId('chat-1'))

    const graphLiveChatAndDescendant = buildOrchestrationGraph({
      bots: [makeBot()],
      chats: [makeChat({ id: 'chat-1', liveSessionId: 'chat-live-1' })],
      rows: [
        makeRow({
          dispatchId: 'p-real',
          creatorSessionId: 'chat-1',
          assigneeSessionId: 'sess-0',
          state: 'working',
          createdAt: 50,
          lastActivityAt: 600
        }),
        makeRow({
          dispatchId: 'w-parent',
          creatorSessionId: 'sess-0',
          assigneeSessionId: 'sess-p',
          state: 'working',
          createdAt: 500,
          lastActivityAt: 600
        }),
        makeRow({
          dispatchId: 'w-mid',
          creatorDispatchId: 'w-parent',
          creatorSessionId: null,
          assigneeSessionId: 'sess-mid',
          state: 'working',
          createdAt: 300,
          lastActivityAt: 600
        }),
        makeRow({
          dispatchId: 'w-grandchild',
          creatorDispatchId: null,
          creatorSessionId: 'sess-mid',
          assigneeSessionId: 'sess-0',
          state: 'working',
          createdAt: 400,
          lastActivityAt: 600
        }),
        makeRow({
          dispatchId: 'w-live-parent',
          creatorSessionId: 'chat-live-1',
          assigneeSessionId: 'sess-lp',
          state: 'working',
          createdAt: 1000,
          lastActivityAt: 1100
        }),
        makeRow({
          dispatchId: 'w-live-child',
          creatorSessionId: 'sess-lp',
          assigneeSessionId: 'chat-live-1',
          state: 'working',
          createdAt: 1000,
          lastActivityAt: 1050
        }),
        makeRow({
          dispatchId: 'w-self-root',
          creatorSessionId: 'sess-self-loop',
          assigneeSessionId: null,
          state: 'failed',
          createdAt: 200,
          lastActivityAt: 210
        }),
        makeRow({
          dispatchId: 'w-self-retry',
          retryOf: 'w-self-root',
          creatorSessionId: null,
          assigneeSessionId: 'sess-self-loop',
          state: 'working',
          createdAt: 100,
          lastActivityAt: 250
        })
      ]
    })
    const byId = new Map(graphLiveChatAndDescendant.nodes.map((n) => [n.id, n]))
    expect(byId.get(dispatchNodeId('w-parent'))?.parentId).toBe(dispatchNodeId('p-real'))
    expect(byId.get(dispatchNodeId('w-mid'))?.parentId).toBe(dispatchNodeId('w-parent'))
    expect(byId.get(dispatchNodeId('w-grandchild'))?.parentId).toBe(dispatchNodeId('w-mid'))
    expect(byId.get(dispatchNodeId('w-live-parent'))?.parentId).toBe(chatNodeId('chat-1'))
    expect(byId.get(dispatchNodeId('w-live-child'))?.parentId).toBe(dispatchNodeId('w-live-parent'))
    expect(byId.get(dispatchNodeId('w-self-root'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
  })

  it('picks the most recently created leaf across branching retries without bleeding fields from dead sibling branches', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot()],
      chats: [makeChat({ id: 'chat-1' })],
      rows: [
        makeRow({
          dispatchId: 'r0',
          creatorSessionId: 'chat-1',
          state: 'failed',
          createdAt: 100,
          lastActivityAt: 150,
          phase: 'spec',
          prUrl: 'https://example/pr/stale-root'
        }),
        makeRow({
          dispatchId: 'bA-1',
          retryOf: 'r0',
          creatorSessionId: 'chat-1',
          state: 'failed',
          createdAt: 200,
          lastActivityAt: 250,
          phase: 'code'
        }),
        makeRow({
          dispatchId: 'bA-2',
          retryOf: 'bA-1',
          creatorSessionId: 'chat-1',
          state: 'failed',
          createdAt: 300,
          lastActivityAt: 350,
          phase: 'review',
          progressNote: 'Abandoned branch note',
          pendingQuestion: 'Stale branch question?',
          prUrl: 'https://example/pr/abandoned-branch-a'
        }),
        makeRow({
          dispatchId: 'bB-1',
          retryOf: 'r0',
          creatorSessionId: 'chat-1',
          state: 'working',
          createdAt: 500,
          lastActivityAt: 600,
          phase: 'code',
          progressNote: 'Active branch note',
          pendingQuestion: null,
          prUrl: null
        }),
        makeRow({
          dispatchId: 'eq-0',
          creatorSessionId: 'chat-1',
          state: 'failed',
          createdAt: 100,
          lastActivityAt: 120,
          phase: 'spec'
        }),
        makeRow({
          dispatchId: 'eq-old',
          retryOf: 'eq-0',
          creatorSessionId: 'chat-1',
          state: 'failed',
          createdAt: 200,
          lastActivityAt: 900,
          phase: 'review',
          progressNote: 'Old late teardown',
          pendingQuestion: 'Old question?',
          prUrl: 'https://example/pr/closed-old'
        }),
        makeRow({
          dispatchId: 'eq-new',
          retryOf: 'eq-0',
          creatorSessionId: 'chat-1',
          state: 'working',
          createdAt: 500,
          lastActivityAt: 600,
          phase: null,
          progressNote: 'Fresh retry working',
          pendingQuestion: null,
          prUrl: null
        }),
        makeRow({
          dispatchId: 'tie-0',
          creatorSessionId: 'chat-1',
          state: 'failed',
          createdAt: 100,
          lastActivityAt: 100
        }),
        makeRow({
          dispatchId: 'tie-a',
          retryOf: 'tie-0',
          creatorSessionId: 'chat-1',
          state: 'failed',
          createdAt: 300,
          lastActivityAt: 400
        }),
        makeRow({
          dispatchId: 'tie-b',
          retryOf: 'tie-0',
          creatorSessionId: 'chat-1',
          state: 'completed',
          createdAt: 300,
          lastActivityAt: 450
        })
      ]
    })
    const byId = new Map(graph.nodes.map((n) => [n.id, n]))
    const asymNode = byId.get(dispatchNodeId('r0'))
    expect(asymNode?.attempts).toBe(4)
    expect(asymNode?.latestDispatchId).toBe('bB-1')
    expect(asymNode?.status).toBe('working')
    expect(asymNode?.phase).toBe('code')
    expect(asymNode?.progressNote).toBe('Active branch note')
    expect(asymNode?.pendingQuestion).toBeNull()
    expect(asymNode?.prUrl).toBeNull()
    expect(asymNode?.aggregates.running).toBe(1)
    expect(asymNode?.aggregates.attention).toBe(0)

    const eqNode = byId.get(dispatchNodeId('eq-0'))
    expect(eqNode?.attempts).toBe(3)
    expect(eqNode?.latestDispatchId).toBe('eq-new')
    expect(eqNode?.status).toBe('working')
    expect(eqNode?.phase).toBeNull()
    expect(eqNode?.progressNote).toBe('Fresh retry working')
    expect(eqNode?.pendingQuestion).toBeNull()
    expect(eqNode?.prUrl).toBeNull()

    const tieNode = byId.get(dispatchNodeId('tie-0'))
    expect(tieNode?.attempts).toBe(3)
    expect(tieNode?.latestDispatchId).toBe('tie-b')
    expect(tieNode?.status).toBe('completed')
  })

  it('handles 50k persistent-session rows under 500ms', () => {
    const rows: OrchestrationGraphRow[] = []
    for (let i = 0; i < 15_000; i += 1) {
      rows.push(
        makeRow({
          dispatchId: `sp_${i}`,
          creatorSessionId: 'c1',
          assigneeSessionId: 'sess-daemon',
          state: i === 14_999 ? 'working' : 'completed',
          createdAt: i * 2 + 1,
          lastActivityAt: i * 2 + 2
        }),
        makeRow({
          dispatchId: `sc_${i}`,
          creatorDispatchId: null,
          creatorSessionId: 'sess-daemon',
          state: 'completed',
          createdAt: i * 2 + 2,
          lastActivityAt: i * 2 + 2
        })
      )
    }
    for (let i = 0; i < 20_000; i += 1) {
      rows.push(
        makeRow({
          dispatchId: `m_${i}`,
          creatorSessionId: 'c1',
          state: 'completed',
          createdAt: 100_000 + i,
          lastActivityAt: 100_000 + i
        })
      )
    }
    const t0 = performance.now()
    const graph = buildOrchestrationGraph({
      bots: [makeBot({ id: 'b1' })],
      chats: [makeChat({ id: 'c1', botId: 'b1' })],
      rows
    })
    const elapsed = performance.now() - t0
    expect(graph.nodes.length).toBe(50_003)
    expect(elapsed).toBeLessThan(500)
  })
})
