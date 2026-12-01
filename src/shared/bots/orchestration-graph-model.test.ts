import { describe, expect, it } from 'vitest'
import {
  buildOrchestrationGraph,
  ORCHESTRATION_PHASES,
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

describe('buildOrchestrationGraph', () => {
  it('handles empty input with a synthetic owner root and no edges or unknown-parent group', () => {
    const graph = buildOrchestrationGraph({ bots: [], chats: [], rows: [] })
    expect(graph.edges).toEqual([])
    expect(graph.nodes).toEqual([
      {
        id: 'owner',
        kind: 'owner',
        parentId: null,
        label: 'owner',
        agent: null,
        model: null,
        status: 'idle',
        phase: null,
        aggregates: { running: 0, attention: 0, phaseIndex: null, gate: false },
        depth: 0,
        attempts: 0,
        dispatchId: null,
        latestDispatchId: null,
        role: null,
        progressNote: null,
        lastActivityAt: null,
        itemRef: null,
        prUrl: null,
        pendingQuestion: null,
        reviewVerdict: null
      }
    ])
  })

  it('resolves parents in priority order: creatorDispatchId -> creatorSessionId live dispatch -> chat session -> unknown-parent', () => {
    const bot = makeBot()
    const chat = makeChat({ id: 'chat-root', liveSessionId: 'chat-live' })
    const rows: OrchestrationGraphRow[] = [
      makeRow({
        dispatchId: 'w-root',
        creatorDispatchId: null,
        creatorSessionId: 'chat-root',
        assigneeSessionId: 'sess-root',
        state: 'working',
        lastActivityAt: 100
      }),
      makeRow({
        dispatchId: 'w-other-live',
        creatorDispatchId: null,
        creatorSessionId: 'chat-live',
        assigneeSessionId: 'sess-other',
        state: 'working',
        lastActivityAt: 200
      }),
      makeRow({
        dispatchId: 'w-by-creator-dispatch',
        creatorDispatchId: 'w-root',
        creatorSessionId: 'sess-other',
        state: 'working',
        lastActivityAt: 300
      }),
      makeRow({
        dispatchId: 'w-settled-on-sess',
        creatorDispatchId: null,
        creatorSessionId: 'chat-root',
        assigneeSessionId: 'sess-shared',
        state: 'completed',
        lastActivityAt: 150
      }),
      makeRow({
        dispatchId: 'w-live-on-sess',
        creatorDispatchId: null,
        creatorSessionId: 'chat-root',
        assigneeSessionId: 'sess-shared',
        state: 'working',
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 'w-by-live-session',
        creatorDispatchId: null,
        creatorSessionId: 'sess-shared',
        state: 'completed',
        lastActivityAt: 400
      }),
      makeRow({
        dispatchId: 'w-by-cleared-chat',
        creatorDispatchId: 'missing-dispatch',
        creatorSessionId: 'chat-live',
        state: 'completed',
        lastActivityAt: 450
      }),
      makeRow({
        dispatchId: 'w-completed-only-sess',
        creatorDispatchId: null,
        creatorSessionId: 'chat-root',
        assigneeSessionId: 'sess-done',
        state: 'completed',
        lastActivityAt: 120
      }),
      makeRow({
        dispatchId: 'w-orphan-after-settled',
        creatorDispatchId: null,
        creatorSessionId: 'sess-done',
        state: 'completed',
        lastActivityAt: 500
      })
    ]

    const graph = buildOrchestrationGraph({ bots: [bot], chats: [chat], rows })
    const parentOf = new Map(graph.nodes.map((node) => [node.id, node.parentId]))

    expect(parentOf.get('w-root')).toBe('chat-root')
    expect(parentOf.get('w-other-live')).toBe('chat-root')
    expect(parentOf.get('w-by-creator-dispatch')).toBe('w-root')
    expect(parentOf.get('w-by-live-session')).toBe('w-live-on-sess')
    expect(parentOf.get('w-by-cleared-chat')).toBe('chat-root')
    expect(parentOf.get('w-orphan-after-settled')).toBe('unknown-parent')

    expect(graph.edges).toContainEqual({ from: 'owner', to: 'bot-1', kind: 'delegate' })
    expect(graph.edges).toContainEqual({ from: 'bot-1', to: 'chat-root', kind: 'delegate' })
    expect(graph.edges).toContainEqual({
      from: 'w-root',
      to: 'w-by-creator-dispatch',
      kind: 'delegate'
    })
  })

  it('attaches reviewer rows under the reviewed node with review edges and handles verdicts and missing targets', () => {
    const bot = makeBot()
    const chat = makeChat()
    const rows: OrchestrationGraphRow[] = [
      makeRow({ dispatchId: 'w-1', creatorSessionId: 'chat-1', state: 'completed', phase: 'code' }),
      makeRow({
        dispatchId: 'r-fail',
        creatorSessionId: 'chat-1',
        reviewOfDispatchId: 'w-1',
        reviewVerdict: 'fail',
        state: 'completed',
        phase: 'review',
        progressNote: 'Missing key prop'
      }),
      makeRow({
        dispatchId: 'r-pass',
        creatorSessionId: 'chat-1',
        reviewOfDispatchId: 'w-1',
        reviewVerdict: 'pass',
        state: 'completed',
        phase: 'review'
      }),
      makeRow({
        dispatchId: 'r-crashed',
        creatorSessionId: 'chat-1',
        reviewOfDispatchId: 'w-1',
        reviewVerdict: null,
        state: 'failed',
        phase: 'review'
      }),
      makeRow({
        dispatchId: 'r-missing-target',
        creatorSessionId: 'chat-1',
        reviewOfDispatchId: 'non-existent',
        reviewVerdict: null,
        state: 'working'
      })
    ]

    const graph = buildOrchestrationGraph({ bots: [bot], chats: [chat], rows })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.get('r-fail')?.kind).toBe('reviewer')
    expect(byId.get('r-fail')?.parentId).toBe('w-1')
    expect(byId.get('r-fail')?.status).toBe('fail')
    expect(byId.get('r-fail')?.aggregates.attention).toBe(1)

    expect(byId.get('r-pass')?.status).toBe('pass')
    expect(byId.get('r-pass')?.aggregates.attention).toBe(0)

    expect(byId.get('r-crashed')?.status).toBe('failed')
    expect(byId.get('r-crashed')?.aggregates.attention).toBe(1)

    expect(byId.get('r-missing-target')?.kind).toBe('reviewer')
    expect(byId.get('r-missing-target')?.parentId).toBe('chat-1')

    expect(graph.edges).toContainEqual({ from: 'w-1', to: 'r-fail', kind: 'review' })
    expect(graph.edges).toContainEqual({ from: 'w-1', to: 'r-pass', kind: 'review' })
    expect(graph.edges).toContainEqual({ from: 'chat-1', to: 'r-missing-target', kind: 'delegate' })
  })

  it('collapses follow-up and retry chains into the root node with count n and latest row status/progress', () => {
    const bot = makeBot()
    const chat = makeChat()
    const rows: OrchestrationGraphRow[] = [
      makeRow({
        dispatchId: 'd-1',
        title: 'Original task',
        agent: 'claude',
        model: 'sonnet-5.5',
        state: 'failed',
        progressNote: 'Timed out',
        lastActivityAt: 100,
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
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 'rev-of-d3',
        reviewOfDispatchId: 'd-3',
        reviewVerdict: 'pass',
        state: 'completed',
        lastActivityAt: 310
      }),
      makeRow({
        dispatchId: 'child-via-session',
        creatorDispatchId: null,
        creatorSessionId: 'sess-d3',
        state: 'working',
        lastActivityAt: 320
      }),
      makeRow({
        dispatchId: 'orphan-followup-root-missing',
        followUpOf: 'missing-root',
        creatorSessionId: 'chat-1',
        state: 'completed',
        lastActivityAt: 150
      })
    ]

    const graph = buildOrchestrationGraph({ bots: [bot], chats: [chat], rows })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.has('d-1')).toBe(true)
    expect(byId.has('d-2')).toBe(false)
    expect(byId.has('d-3')).toBe(false)

    const collapsed = byId.get('d-1')!
    expect(collapsed.attempts).toBe(3)
    expect(collapsed.label).toBe('Original task')
    expect(collapsed.status).toBe('working')
    expect(collapsed.progressNote).toBe('Opening PR')
    expect(collapsed.agent).toBe('zcode')
    expect(collapsed.model).toBe('glm-4.5')
    expect(collapsed.phase).toBe('pr')
    expect(collapsed.prUrl).toBe('https://github.com/org/repo/pull/99')
    expect(collapsed.latestDispatchId).toBe('d-3')

    expect(byId.get('child-of-d2')?.parentId).toBe('d-1')
    expect(byId.get('rev-of-d3')?.parentId).toBe('d-1')
    expect(byId.get('child-via-session')?.parentId).toBe('d-1')
    expect(byId.get('orphan-followup-root-missing')?.attempts).toBe(1)
    expect(byId.get('orphan-followup-root-missing')?.parentId).toBe('chat-1')
  })

  it('breaks parent, review, self-loop, and follow-up cycles and places cyclic rows in unknown-parent', () => {
    const bot = makeBot()
    const chat = makeChat()
    const rows: OrchestrationGraphRow[] = [
      makeRow({ dispatchId: 'c-self', creatorDispatchId: 'c-self', creatorSessionId: null }),
      makeRow({ dispatchId: 'c-a', creatorDispatchId: 'c-b', creatorSessionId: null }),
      makeRow({ dispatchId: 'c-b', creatorDispatchId: 'c-a', creatorSessionId: null }),
      makeRow({ dispatchId: 'c-child', creatorDispatchId: 'c-a', creatorSessionId: null }),
      makeRow({
        dispatchId: 'r-x',
        reviewOfDispatchId: 'r-y',
        creatorSessionId: null
      }),
      makeRow({
        dispatchId: 'r-y',
        reviewOfDispatchId: 'r-x',
        creatorSessionId: null
      }),
      makeRow({ dispatchId: 'f-1', followUpOf: 'f-2', creatorSessionId: 'chat-1' }),
      makeRow({ dispatchId: 'f-2', retryOf: 'f-1', creatorSessionId: 'chat-1' })
    ]

    const graph = buildOrchestrationGraph({ bots: [bot], chats: [chat], rows })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.get('c-self')?.parentId).toBe('unknown-parent')
    expect(byId.get('c-a')?.parentId).toBe('unknown-parent')
    expect(byId.get('c-b')?.parentId).toBe('unknown-parent')
    expect(byId.get('c-child')?.parentId).toBe('c-a')
    expect(byId.get('r-x')?.parentId).toBe('unknown-parent')
    expect(byId.get('r-y')?.parentId).toBe('unknown-parent')
    expect(byId.get('f-1')?.parentId).toBe('unknown-parent')
    expect(byId.get('f-2')?.parentId).toBe('unknown-parent')
    expect(graph.nodes.length).toBe(12)
  })

  it('handles 3-node cycles, nodes feeding into broken follow-up cycles, tied timestamps, and all row states', () => {
    const bot = makeBot({ id: 'bot-1' })
    const idleBot = makeBot({ id: 'bot-idle', name: 'Idle Bot' })
    const chat = makeChat({ id: 'chat-1', botId: 'bot-1' })
    const failedChat = makeChat({ id: 'chat-failed', botId: 'bot-1' })
    const doneChat = makeChat({ id: 'chat-done', botId: 'bot-1' })

    const rows: OrchestrationGraphRow[] = [
      makeRow({ dispatchId: 'cyc-1', creatorDispatchId: 'cyc-3', creatorSessionId: null }),
      makeRow({ dispatchId: 'cyc-2', creatorDispatchId: 'cyc-1', creatorSessionId: null }),
      makeRow({ dispatchId: 'cyc-3', creatorDispatchId: 'cyc-2', creatorSessionId: null }),
      makeRow({ dispatchId: 'cyc-tail', creatorDispatchId: 'cyc-1', creatorSessionId: null }),
      makeRow({ dispatchId: 'fc-1', followUpOf: 'fc-2', creatorSessionId: 'chat-1' }),
      makeRow({ dispatchId: 'fc-2', followUpOf: 'fc-1', creatorSessionId: 'chat-1' }),
      makeRow({ dispatchId: 'fc-3', followUpOf: 'fc-1', creatorSessionId: 'chat-1' }),
      makeRow({
        dispatchId: 'dup-1',
        creatorSessionId: 'chat-1',
        state: 'working',
        progressNote: 'stale',
        lastActivityAt: 100
      }),
      makeRow({
        dispatchId: 'dup-1',
        creatorSessionId: 'chat-1',
        state: 'completed',
        progressNote: 'fresh',
        lastActivityAt: 200
      }),
      makeRow({
        dispatchId: 'tie-1',
        creatorSessionId: 'chat-done',
        state: 'working',
        progressNote: 'first',
        lastActivityAt: 500
      }),
      makeRow({
        dispatchId: 'tie-2',
        followUpOf: 'tie-1',
        creatorSessionId: 'chat-done',
        state: 'completed',
        progressNote: 'second',
        lastActivityAt: 500
      }),
      makeRow({
        dispatchId: 'st-asking',
        creatorSessionId: 'chat-failed',
        state: 'asking',
        pendingQuestion: null
      }),
      makeRow({
        dispatchId: 'st-empty-q',
        creatorSessionId: 'chat-1',
        state: 'dispatched',
        pendingQuestion: ''
      }),
      makeRow({
        dispatchId: 'st-bool-q',
        creatorSessionId: 'chat-1',
        state: 'pending',
        pendingQuestion: true
      }),
      makeRow({
        dispatchId: 'st-unverifiable',
        creatorSessionId: 'chat-done',
        state: 'unverifiable'
      }),
      makeRow({
        dispatchId: 'st-failed-chat',
        creatorSessionId: 'chat-failed',
        state: 'failed'
      })
    ]

    const graph = buildOrchestrationGraph({
      bots: [bot, idleBot],
      chats: [chat, failedChat, doneChat],
      rows
    })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.get('cyc-1')?.parentId).toBe('unknown-parent')
    expect(byId.get('cyc-2')?.parentId).toBe('unknown-parent')
    expect(byId.get('cyc-3')?.parentId).toBe('unknown-parent')
    expect(byId.get('cyc-tail')?.parentId).toBe('cyc-1')
    expect(byId.get('fc-1')?.parentId).toBe('unknown-parent')
    expect(byId.get('fc-2')?.parentId).toBe('unknown-parent')
    expect(byId.get('fc-3')?.parentId).toBe('unknown-parent')

    expect(byId.get('dup-1')?.status).toBe('completed')
    expect(byId.get('dup-1')?.progressNote).toBe('fresh')

    expect(byId.get('tie-1')?.status).toBe('completed')
    expect(byId.get('tie-1')?.progressNote).toBe('second')
    expect(byId.get('tie-1')?.attempts).toBe(2)

    expect(byId.get('st-asking')?.status).toBe('asking')
    expect(byId.get('st-empty-q')?.status).toBe('working')
    expect(byId.get('st-bool-q')?.status).toBe('asking')
    expect(byId.get('st-unverifiable')?.status).toBe('unverifiable')

    expect(byId.get('bot-idle')?.status).toBe('idle')
    expect(byId.get('chat-done')?.status).toBe('completed')
    expect(byId.get('chat-failed')?.status).toBe('working')
  })

  it('sets container status to failed when no workers run and at least one needs attention', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot()],
      chats: [makeChat()],
      rows: [makeRow({ dispatchId: 'w-fail', creatorSessionId: 'chat-1', state: 'failed' })]
    })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.get('chat-1')?.status).toBe('failed')
    expect(byId.get('bot-1')?.status).toBe('failed')
    expect(byId.get('owner')?.status).toBe('failed')
  })

  it('places orphan dispatches and chats with unknown botId under unknown-parent', () => {
    const bot = makeBot({ id: 'bot-1' })
    const knownChat = makeChat({ id: 'chat-known', botId: 'bot-1' })
    const orphanChat = makeChat({ id: 'chat-orphan-bot', botId: 'bot-missing', title: 'Lost chat' })
    const rows: OrchestrationGraphRow[] = [
      makeRow({ dispatchId: 'w-orphan', creatorSessionId: 'unknown-session', state: 'working' }),
      makeRow({
        dispatchId: 'w-in-orphan-chat',
        creatorSessionId: 'chat-orphan-bot',
        state: 'asking',
        pendingQuestion: 'Need help?'
      })
    ]

    const graph = buildOrchestrationGraph({
      bots: [bot],
      chats: [knownChat, orphanChat],
      rows
    })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.get('unknown-parent')?.kind).toBe('group')
    expect(byId.get('unknown-parent')?.parentId).toBe('owner')
    expect(byId.get('w-orphan')?.parentId).toBe('unknown-parent')
    expect(byId.get('chat-orphan-bot')?.parentId).toBe('unknown-parent')
    expect(byId.get('w-in-orphan-chat')?.parentId).toBe('chat-orphan-bot')
    expect(byId.get('unknown-parent')?.aggregates).toEqual({
      running: 2,
      attention: 1,
      phaseIndex: null,
      gate: false
    })
  })

  it('computes running, attention, and chat furthest phase / approve gate aggregates accurately', () => {
    const bot = makeBot({ id: 'bot-1' })
    const chatApprove = makeChat({ id: 'chat-approve', botId: 'bot-1' })
    const chatCode = makeChat({ id: 'chat-code', botId: 'bot-1' })
    const chatEmpty = makeChat({ id: 'chat-empty', botId: 'bot-1' })

    const rows: OrchestrationGraphRow[] = [
      makeRow({
        dispatchId: 'a-1',
        creatorSessionId: 'chat-approve',
        state: 'completed',
        phase: 'idea'
      }),
      makeRow({
        dispatchId: 'a-2',
        creatorSessionId: 'chat-approve',
        state: 'working',
        pendingQuestion: 'Approve spec?',
        phase: 'approve'
      }),
      makeRow({
        dispatchId: 'c-1',
        creatorSessionId: 'chat-code',
        state: 'working',
        phase: 'code'
      }),
      makeRow({
        dispatchId: 'c-1-child',
        creatorDispatchId: 'c-1',
        creatorSessionId: null,
        state: 'failed',
        phase: 'spec'
      }),
      makeRow({
        dispatchId: 'c-1-rev',
        reviewOfDispatchId: 'c-1',
        creatorSessionId: null,
        state: 'completed',
        reviewVerdict: 'fail',
        phase: 'review'
      }),
      makeRow({
        dispatchId: 'c-2-stopped',
        creatorSessionId: 'chat-code',
        state: 'stopped',
        phase: null
      })
    ]

    const graph = buildOrchestrationGraph({
      bots: [bot],
      chats: [chatApprove, chatCode, chatEmpty],
      rows
    })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.get('chat-approve')?.phase).toBe('approve')
    expect(byId.get('chat-approve')?.aggregates).toEqual({
      running: 1,
      attention: 1,
      phaseIndex: ORCHESTRATION_PHASES.indexOf('approve'),
      gate: true
    })

    expect(byId.get('chat-code')?.phase).toBe('review')
    expect(byId.get('chat-code')?.aggregates).toEqual({
      running: 1,
      attention: 2,
      phaseIndex: ORCHESTRATION_PHASES.indexOf('review'),
      gate: false
    })

    expect(byId.get('chat-empty')?.phase).toBeNull()
    expect(byId.get('chat-empty')?.aggregates).toEqual({
      running: 0,
      attention: 0,
      phaseIndex: null,
      gate: false
    })

    expect(byId.get('bot-1')?.aggregates).toEqual({
      running: 2,
      attention: 3,
      phaseIndex: null,
      gate: false
    })

    expect(byId.get('owner')?.aggregates).toEqual({
      running: 2,
      attention: 3,
      phaseIndex: null,
      gate: false
    })
  })

  it('produces deterministic order regardless of input array order and never mutates inputs', () => {
    const bots = [makeBot({ id: 'b2', name: 'Beta' }), makeBot({ id: 'b1', name: 'Alpha' })]
    const chats = [
      makeChat({ id: 'c2', botId: 'b2', title: 'Two' }),
      makeChat({ id: 'c1', botId: 'b1', title: 'One' })
    ]
    const rows = [
      makeRow({ dispatchId: 'w2', creatorSessionId: 'c1', lastActivityAt: 200 }),
      makeRow({ dispatchId: 'w1', creatorSessionId: 'c1', lastActivityAt: 100 }),
      makeRow({
        dispatchId: 'r1',
        reviewOfDispatchId: 'w1',
        reviewVerdict: 'pass',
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

    const graphA = buildOrchestrationGraph(inputA)
    const graphB = buildOrchestrationGraph(inputB)

    expect(graphA).toEqual(graphB)
  })
})
