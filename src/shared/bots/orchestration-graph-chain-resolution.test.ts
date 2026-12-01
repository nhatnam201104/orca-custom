import { describe, expect, it } from 'vitest'
import {
  buildOrchestrationGraph,
  chatNodeId,
  dispatchNodeId,
  UNKNOWN_PARENT_NODE_ID,
  type OrchestrationGraphBotInput,
  type OrchestrationGraphChatInput,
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

describe('buildOrchestrationGraph tip tie-break, creator walk, and prUrl lineage', () => {
  it('breaks equal-createdAt retry branch ties by liveness (working/pending/dispatched > asking > settled), then lastActivityAt, then id', () => {
    const bots = [makeBot()]
    const chats = [makeChat({ id: 'chat-1' })]
    const rows: OrchestrationGraphRow[] = [
      makeRow({ dispatchId: 'n2a-0', state: 'failed', createdAt: 100, lastActivityAt: 150 }),
      makeRow({
        dispatchId: 'n2a-dead',
        retryOf: 'n2a-0',
        state: 'failed',
        createdAt: 500,
        lastActivityAt: 900,
        phase: 'pr',
        prUrl: 'https://example/pr/dead-a'
      }),
      makeRow({
        dispatchId: 'n2a-live',
        retryOf: 'n2a-0',
        state: 'working',
        createdAt: 500,
        lastActivityAt: 600,
        phase: 'code'
      }),
      makeRow({ dispatchId: 'n2b-0', state: 'failed', createdAt: 100, lastActivityAt: 150 }),
      makeRow({
        dispatchId: 'n2b-eq-z',
        retryOf: 'n2b-0',
        state: 'failed',
        createdAt: 500,
        lastActivityAt: 600,
        prUrl: 'https://example/pr/dead-z'
      }),
      makeRow({
        dispatchId: 'n2b-eq-a',
        retryOf: 'n2b-0',
        state: 'working',
        createdAt: 500,
        lastActivityAt: 600
      }),
      makeRow({ dispatchId: 'n2c-0', state: 'failed', createdAt: 100, lastActivityAt: 150 }),
      makeRow({
        dispatchId: 'n2c-a1',
        retryOf: 'n2c-0',
        state: 'failed',
        createdAt: 200,
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 'n2c-a2',
        retryOf: 'n2c-a1',
        state: 'failed',
        createdAt: 500,
        lastActivityAt: 550,
        prUrl: 'https://example/pr/dead-a2'
      }),
      makeRow({
        dispatchId: 'n2c-b1',
        retryOf: 'n2c-0',
        state: 'working',
        createdAt: 500,
        lastActivityAt: 520
      }),
      makeRow({ dispatchId: 'n2d-0', state: 'failed', createdAt: 100, lastActivityAt: 150 }),
      makeRow({
        dispatchId: 'n2d-sa',
        retryOf: 'n2d-0',
        state: 'completed',
        createdAt: 500,
        lastActivityAt: 600
      }),
      makeRow({
        dispatchId: 'n2d-sb',
        retryOf: 'n2d-0',
        state: 'failed',
        createdAt: 500,
        lastActivityAt: 600
      }),
      makeRow({ dispatchId: 'n2e-0', state: 'failed', createdAt: 100, lastActivityAt: 150 }),
      makeRow({
        dispatchId: 'n2e-ask',
        retryOf: 'n2e-0',
        state: 'asking',
        createdAt: 500,
        lastActivityAt: 900
      }),
      makeRow({
        dispatchId: 'n2e-pend',
        retryOf: 'n2e-0',
        state: 'pending',
        createdAt: 500,
        lastActivityAt: 510
      }),
      makeRow({ dispatchId: 'n2f-0', state: 'failed', createdAt: 100, lastActivityAt: 150 }),
      makeRow({
        dispatchId: 'n2f-ask',
        retryOf: 'n2f-0',
        state: 'asking',
        createdAt: 500,
        lastActivityAt: 900
      }),
      makeRow({
        dispatchId: 'n2f-disp',
        retryOf: 'n2f-0',
        state: 'dispatched',
        createdAt: 500,
        lastActivityAt: 510
      }),
      makeRow({ dispatchId: 'n2g-0', state: 'failed', createdAt: 100, lastActivityAt: 150 }),
      makeRow({
        dispatchId: 'n2g-fail',
        retryOf: 'n2g-0',
        state: 'failed',
        createdAt: 500,
        lastActivityAt: 900
      }),
      makeRow({
        dispatchId: 'n2g-ask',
        retryOf: 'n2g-0',
        state: 'asking',
        createdAt: 500,
        lastActivityAt: 510
      })
    ]

    const forward = buildOrchestrationGraph({ bots, chats, rows })
    const reverse = buildOrchestrationGraph({ bots, chats, rows: rows.toReversed() })
    expect(forward).toEqual(reverse)

    const byId = new Map(forward.nodes.map((node) => [node.id, node]))
    expect(byId.get(dispatchNodeId('n2a-0'))?.latestDispatchId).toBe('n2a-live')
    expect(byId.get(dispatchNodeId('n2a-0'))?.status).toBe('working')
    expect(byId.get(dispatchNodeId('n2a-0'))?.prUrl).toBeNull()
    expect(byId.get(dispatchNodeId('n2b-0'))?.latestDispatchId).toBe('n2b-eq-a')
    expect(byId.get(dispatchNodeId('n2b-0'))?.prUrl).toBeNull()
    expect(byId.get(dispatchNodeId('n2c-0'))?.latestDispatchId).toBe('n2c-b1')
    expect(byId.get(dispatchNodeId('n2c-0'))?.prUrl).toBeNull()
    expect(byId.get(dispatchNodeId('n2d-0'))?.latestDispatchId).toBe('n2d-sb')
    expect(byId.get(dispatchNodeId('n2e-0'))?.latestDispatchId).toBe('n2e-pend')
    expect(byId.get(dispatchNodeId('n2f-0'))?.latestDispatchId).toBe('n2f-disp')
    expect(byId.get(dispatchNodeId('n2g-0'))?.latestDispatchId).toBe('n2g-ask')
  })

  it('walks chain members from root to find the first resolvable creator before falling back to unknown-parent', () => {
    const bots = [makeBot({ id: 'bot-1' }), makeBot({ id: 'bot-2', name: 'Bot 2' })]
    const chats = [
      makeChat({ id: 'chat-1', botId: 'bot-1', liveSessionId: 'coord-1-live' }),
      makeChat({ id: 'chat-2', botId: 'bot-2', title: 'Chat 2' })
    ]
    const rows: OrchestrationGraphRow[] = [
      makeRow({
        dispatchId: 'boss',
        creatorSessionId: 'chat-2',
        assigneeSessionId: 'sess-boss',
        state: 'working',
        createdAt: 50,
        lastActivityAt: 2000
      }),
      makeRow({
        dispatchId: 'future-worker',
        creatorSessionId: 'chat-2',
        assigneeSessionId: 'sess-future',
        state: 'working',
        createdAt: 500,
        lastActivityAt: 600
      }),
      makeRow({
        dispatchId: 'x0',
        creatorSessionId: 'coord-1-OLD',
        assigneeSessionId: 'sess-x0',
        state: 'failed',
        createdAt: 100,
        lastActivityAt: 200
      }),
      makeRow({
        dispatchId: 'x1',
        retryOf: 'x0',
        creatorSessionId: 'coord-1-live',
        assigneeSessionId: 'sess-x1',
        state: 'working',
        createdAt: 300,
        lastActivityAt: 400
      }),
      makeRow({
        dispatchId: 'u0',
        creatorDispatchId: 'missing-dispatch',
        creatorSessionId: 'stale-session',
        state: 'failed',
        createdAt: 100,
        lastActivityAt: 150
      }),
      makeRow({
        dispatchId: 'u1',
        retryOf: 'u0',
        creatorDispatchId: 'boss',
        creatorSessionId: null,
        state: 'working',
        createdAt: 200,
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 's0',
        creatorSessionId: 'sess-future',
        state: 'failed',
        createdAt: 100,
        lastActivityAt: 150
      }),
      makeRow({
        dispatchId: 's1',
        retryOf: 's0',
        creatorSessionId: 'chat-1',
        state: 'working',
        createdAt: 200,
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 'self-fallback-0',
        creatorSessionId: 'sess-self-only',
        assigneeSessionId: null,
        state: 'failed',
        createdAt: 100,
        lastActivityAt: 150
      }),
      makeRow({
        dispatchId: 'self-fallback-1',
        retryOf: 'self-fallback-0',
        creatorSessionId: 'chat-1',
        assigneeSessionId: 'sess-self-only',
        state: 'working',
        createdAt: 50,
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 'desc-fallback-0',
        creatorSessionId: 'sess-desc-only',
        assigneeSessionId: null,
        state: 'failed',
        createdAt: 100,
        lastActivityAt: 150
      }),
      makeRow({
        dispatchId: 'desc-fallback-child',
        creatorDispatchId: 'desc-fallback-0',
        creatorSessionId: null,
        assigneeSessionId: 'sess-desc-only',
        state: 'working',
        createdAt: 50,
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 'desc-fallback-1',
        retryOf: 'desc-fallback-0',
        creatorSessionId: 'chat-1',
        state: 'working',
        createdAt: 200,
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 'z0',
        creatorDispatchId: 'missing-1',
        creatorSessionId: 'dead-sess-1',
        state: 'failed',
        createdAt: 100,
        lastActivityAt: 150
      }),
      makeRow({
        dispatchId: 'z1',
        retryOf: 'z0',
        creatorDispatchId: 'missing-2',
        creatorSessionId: 'dead-sess-2',
        state: 'working',
        createdAt: 200,
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 'r-root-wins',
        creatorSessionId: 'chat-1',
        state: 'failed',
        createdAt: 100,
        lastActivityAt: 150
      }),
      makeRow({
        dispatchId: 'r-root-wins-retry',
        retryOf: 'r-root-wins',
        creatorDispatchId: 'boss',
        creatorSessionId: 'chat-2',
        state: 'working',
        createdAt: 200,
        lastActivityAt: 250
      })
    ]

    const graph = buildOrchestrationGraph({ bots, chats, rows })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.get(dispatchNodeId('x0'))?.parentId).toBe(chatNodeId('chat-1'))
    expect(byId.get(dispatchNodeId('u0'))?.parentId).toBe(dispatchNodeId('boss'))
    expect(byId.get(dispatchNodeId('s0'))?.parentId).toBe(chatNodeId('chat-1'))
    expect(byId.get(dispatchNodeId('self-fallback-0'))?.parentId).toBe(chatNodeId('chat-1'))
    expect(byId.get(dispatchNodeId('desc-fallback-0'))?.parentId).toBe(chatNodeId('chat-1'))
    expect(byId.get(dispatchNodeId('z0'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
    expect(byId.get(dispatchNodeId('r-root-wins'))?.parentId).toBe(chatNodeId('chat-1'))
  })

  it('resolves prUrl from tip or nearest ancestor across both retry-of-follow-up and follow-up-of-retry without sibling bleed', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot()],
      chats: [makeChat({ id: 'chat-1' })],
      rows: [
        makeRow({
          dispatchId: 'rf-nearest-0',
          createdAt: 100,
          lastActivityAt: 100,
          prUrl: 'https://example/pr/rf-root'
        }),
        makeRow({
          dispatchId: 'rf-nearest-1',
          followUpOf: 'rf-nearest-0',
          createdAt: 200,
          lastActivityAt: 200,
          prUrl: 'https://example/pr/rf-fup'
        }),
        makeRow({
          dispatchId: 'rf-nearest-2',
          retryOf: 'rf-nearest-1',
          createdAt: 300,
          lastActivityAt: 300,
          prUrl: null
        }),
        makeRow({
          dispatchId: 'rf-root-0',
          createdAt: 100,
          lastActivityAt: 100,
          prUrl: 'https://example/pr/rf-only-root'
        }),
        makeRow({
          dispatchId: 'rf-root-1',
          followUpOf: 'rf-root-0',
          createdAt: 200,
          lastActivityAt: 200,
          prUrl: null
        }),
        makeRow({
          dispatchId: 'rf-root-2',
          retryOf: 'rf-root-1',
          createdAt: 300,
          lastActivityAt: 300,
          prUrl: null
        }),
        makeRow({
          dispatchId: 'rf-tip-0',
          createdAt: 100,
          lastActivityAt: 100,
          prUrl: 'https://example/pr/rf-old'
        }),
        makeRow({
          dispatchId: 'rf-tip-1',
          followUpOf: 'rf-tip-0',
          createdAt: 200,
          lastActivityAt: 200,
          prUrl: 'https://example/pr/rf-mid'
        }),
        makeRow({
          dispatchId: 'rf-tip-2',
          retryOf: 'rf-tip-1',
          createdAt: 300,
          lastActivityAt: 300,
          prUrl: 'https://example/pr/rf-tip'
        }),
        makeRow({
          dispatchId: 'fr-nearest-0',
          createdAt: 100,
          lastActivityAt: 100,
          prUrl: 'https://example/pr/fr-root'
        }),
        makeRow({
          dispatchId: 'fr-nearest-1',
          retryOf: 'fr-nearest-0',
          createdAt: 200,
          lastActivityAt: 200,
          prUrl: 'https://example/pr/fr-retry'
        }),
        makeRow({
          dispatchId: 'fr-nearest-2',
          followUpOf: 'fr-nearest-1',
          createdAt: 300,
          lastActivityAt: 300,
          prUrl: null
        }),
        makeRow({
          dispatchId: 'fr-root-0',
          createdAt: 100,
          lastActivityAt: 100,
          prUrl: 'https://example/pr/fr-only-root'
        }),
        makeRow({
          dispatchId: 'fr-root-1',
          retryOf: 'fr-root-0',
          createdAt: 200,
          lastActivityAt: 200,
          prUrl: null
        }),
        makeRow({
          dispatchId: 'fr-root-2',
          followUpOf: 'fr-root-1',
          createdAt: 300,
          lastActivityAt: 300,
          prUrl: null
        }),
        makeRow({
          dispatchId: 'fr-tip-0',
          createdAt: 100,
          lastActivityAt: 100,
          prUrl: 'https://example/pr/fr-old'
        }),
        makeRow({
          dispatchId: 'fr-tip-1',
          retryOf: 'fr-tip-0',
          createdAt: 200,
          lastActivityAt: 200,
          prUrl: 'https://example/pr/fr-mid'
        }),
        makeRow({
          dispatchId: 'fr-tip-2',
          followUpOf: 'fr-tip-1',
          createdAt: 300,
          lastActivityAt: 300,
          prUrl: 'https://example/pr/fr-tip'
        }),
        makeRow({
          dispatchId: 'sib-0',
          createdAt: 100,
          lastActivityAt: 100,
          prUrl: 'https://example/pr/sib-root'
        }),
        makeRow({
          dispatchId: 'sib-dead',
          followUpOf: 'sib-0',
          state: 'failed',
          createdAt: 200,
          lastActivityAt: 200,
          prUrl: 'https://example/pr/sib-dead'
        }),
        makeRow({
          dispatchId: 'sib-live',
          retryOf: 'sib-0',
          state: 'working',
          createdAt: 300,
          lastActivityAt: 300,
          prUrl: null
        })
      ]
    })

    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    expect(byId.get(dispatchNodeId('rf-nearest-0'))?.prUrl).toBe('https://example/pr/rf-fup')
    expect(byId.get(dispatchNodeId('rf-root-0'))?.prUrl).toBe('https://example/pr/rf-only-root')
    expect(byId.get(dispatchNodeId('rf-tip-0'))?.prUrl).toBe('https://example/pr/rf-tip')
    expect(byId.get(dispatchNodeId('fr-nearest-0'))?.prUrl).toBe('https://example/pr/fr-retry')
    expect(byId.get(dispatchNodeId('fr-root-0'))?.prUrl).toBe('https://example/pr/fr-only-root')
    expect(byId.get(dispatchNodeId('fr-tip-0'))?.prUrl).toBe('https://example/pr/fr-tip')
    expect(byId.get(dispatchNodeId('sib-0'))?.prUrl).toBe('https://example/pr/sib-root')
  })
})
