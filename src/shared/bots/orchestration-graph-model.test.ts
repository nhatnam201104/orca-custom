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

describe('buildOrchestrationGraph', () => {
  it('handles empty input with a synthetic owner root and no edges or unknown-parent group', () => {
    const graph = buildOrchestrationGraph({ bots: [], chats: [], rows: [] })
    expect(graph.edges).toEqual([])
    expect(graph.nodes).toEqual([
      {
        id: OWNER_NODE_ID,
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

  it('isolates node id namespaces across owner, bot, chat, group, and dispatch kinds including empty chat ids', () => {
    const graph = buildOrchestrationGraph({
      bots: [
        makeBot({ id: 'owner', name: 'Owner Bot' }),
        makeBot({ id: 'unknown-parent', name: 'Unknown Bot' }),
        makeBot({ id: 'ops', name: 'Ops Bot' })
      ],
      chats: [
        makeChat({ id: '', botId: 'owner', title: 'Home Chat' }),
        makeChat({ id: '', botId: 'unknown-parent', title: 'Home Chat' }),
        makeChat({ id: 'ops', botId: 'ops', title: 'Ops Chat' })
      ],
      rows: [
        makeRow({ dispatchId: 'owner', creatorSessionId: 'ops', state: 'working' }),
        makeRow({ dispatchId: 'orphan', creatorSessionId: 'missing-sess', state: 'completed' })
      ]
    })

    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    expect(byId.get(OWNER_NODE_ID)?.kind).toBe('owner')
    expect(byId.get(botNodeId('owner'))?.kind).toBe('bot')
    expect(byId.get(botNodeId('unknown-parent'))?.kind).toBe('bot')
    expect(byId.get(UNKNOWN_PARENT_NODE_ID)?.kind).toBe('group')
    expect(byId.get(botNodeId('ops'))?.kind).toBe('bot')
    expect(byId.get(chatNodeId('ops'))?.parentId).toBe(botNodeId('ops'))
    expect(byId.get(dispatchNodeId('owner'))?.parentId).toBe(chatNodeId('ops'))
    expect(byId.get(dispatchNodeId('orphan'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
    expect(graph.nodes.filter((node) => node.kind === 'chat').length).toBe(3)
  })

  it('keeps node ids injective across a property-style corpus of colons, percents, empty strings, synthetic markers, unicode, and lone surrogates', () => {
    const tokens = [
      '',
      ':',
      '::',
      '%',
      '%3A',
      '%23',
      '%25',
      '%ED%A0%80',
      '#dup:1',
      '#empty:b1',
      'empty:b1',
      'owner',
      'unknown-parent',
      'team',
      '1',
      'cà phê',
      '☕',
      '🚀',
      '日本語',
      '\uD800',
      '\uDC00',
      '\uDFFF',
      '\uFFFD',
      '\uD83D',
      '\uDE80'
    ]
    const rawIdSet = new Set<string>(tokens)
    for (const left of tokens) {
      for (const right of tokens) {
        rawIdSet.add(`${left}${right}`)
      }
    }
    const rawIds = [...rawIdSet]
    const allEncoded = new Set<string>([OWNER_NODE_ID, UNKNOWN_PARENT_NODE_ID])
    for (const raw of rawIds) {
      for (const encoded of [botNodeId(raw), chatNodeId(raw), dispatchNodeId(raw)]) {
        expect(encoded.includes('#')).toBe(false)
        expect(allEncoded.has(encoded)).toBe(false)
        allEncoded.add(encoded)
      }
    }
    expect(allEncoded.size).toBe(rawIds.length * 3 + 2)
    expect(dispatchNodeId('\uD800')).not.toBe(dispatchNodeId('\uFFFD'))

    const graph = buildOrchestrationGraph({
      bots: [
        makeBot({ id: 'b1', name: 'B1' }),
        makeBot({ id: 'team', name: 'Team Primary' }),
        makeBot({ id: 'team', name: 'Team Duplicate' }),
        makeBot({ id: 'team:1', name: 'Team Colon One' }),
        makeBot({ id: 'team#dup:1', name: 'Team Hash Dup' }),
        makeBot({ id: 'team%3A1', name: 'Team Percent' }),
        makeBot({ id: '日本語:1%25', name: 'Unicode Colon Bot' }),
        makeBot({ id: '\uD800', name: 'Lone Surrogate Bot' }),
        makeBot({ id: '\uFFFD', name: 'Replacement Char Bot' })
      ],
      chats: [
        makeChat({ id: '', botId: 'b1', title: 'Unstarted Home A' }),
        makeChat({ id: '', botId: 'b1', title: 'Unstarted Home B' }),
        makeChat({ id: '', botId: '\uD800', title: 'Lone Surrogate Empty Chat' }),
        makeChat({ id: 'empty:b1', botId: 'b1', title: 'Real Colon Chat' }),
        makeChat({ id: '#empty:b1', botId: 'b1', title: 'Hash Empty Chat' }),
        makeChat({ id: '%23empty%3Ab1', botId: 'b1', title: 'Encoded Empty Chat' }),
        makeChat({ id: 'c-colon', botId: 'team:1', title: 'Colon Bot Chat' }),
        makeChat({ id: 'c-hash', botId: 'team#dup:1', title: 'Hash Bot Chat' }),
        makeChat({ id: 'cà phê ☕', botId: 'team%3A1', title: 'Unicode Chat' }),
        makeChat({ id: '🚀:100%', botId: '日本語:1%25', title: 'Emoji Percent Chat' })
      ],
      rows: [
        makeRow({ dispatchId: 'w-colon', creatorSessionId: 'empty:b1', state: 'working' }),
        makeRow({ dispatchId: 'w:hash#dup:1', creatorSessionId: '#empty:b1', state: 'completed' }),
        makeRow({ dispatchId: 'w-uni', creatorSessionId: 'cà phê ☕', state: 'completed' }),
        makeRow({ dispatchId: 'w-emoji%', creatorSessionId: '🚀:100%', state: 'working' }),
        makeRow({ dispatchId: '\uD800', creatorSessionId: 'empty:b1', state: 'working' }),
        makeRow({ dispatchId: '\uFFFD', creatorSessionId: 'empty:b1', state: 'completed' }),
        makeRow({ dispatchId: 'ctx_\uDC00x', creatorSessionId: 'empty:b1', state: 'completed' })
      ]
    })

    const byId = new Map(graph.nodes.map((node) => [node.id, node]))
    expect(byId.size).toBe(graph.nodes.length)
    expect(byId.get(chatNodeId('empty:b1'))?.label).toBe('Real Colon Chat')
    expect(byId.get(chatNodeId('#empty:b1'))?.label).toBe('Hash Empty Chat')
    expect(byId.get(chatNodeId('%23empty%3Ab1'))?.label).toBe('Encoded Empty Chat')
    expect(byId.get(dispatchNodeId('w-colon'))?.parentId).toBe(chatNodeId('empty:b1'))
    expect(byId.get(dispatchNodeId('w:hash#dup:1'))?.parentId).toBe(chatNodeId('#empty:b1'))
    expect(byId.get(botNodeId('team:1'))?.label).toBe('Team Colon One')
    expect(byId.get(botNodeId('team#dup:1'))?.label).toBe('Team Hash Dup')
    expect(byId.get(botNodeId('\uD800'))?.label).toBe('Lone Surrogate Bot')
    expect(byId.get(botNodeId('\uFFFD'))?.label).toBe('Replacement Char Bot')
    expect(byId.get(chatNodeId('c-colon'))?.parentId).toBe(botNodeId('team:1'))
    expect(byId.get(chatNodeId('c-hash'))?.parentId).toBe(botNodeId('team#dup:1'))
    expect(byId.get(chatNodeId('cà phê ☕'))?.parentId).toBe(botNodeId('team%3A1'))
    expect(byId.get(dispatchNodeId('w-uni'))?.parentId).toBe(chatNodeId('cà phê ☕'))
    expect(byId.get(chatNodeId('🚀:100%'))?.parentId).toBe(botNodeId('日本語:1%25'))
    expect(byId.get(dispatchNodeId('w-emoji%'))?.parentId).toBe(chatNodeId('🚀:100%'))
    expect(byId.get(dispatchNodeId('\uD800'))?.parentId).toBe(chatNodeId('empty:b1'))
    expect(byId.get(dispatchNodeId('\uFFFD'))?.parentId).toBe(chatNodeId('empty:b1'))
    expect(byId.get(dispatchNodeId('ctx_\uDC00x'))?.parentId).toBe(chatNodeId('empty:b1'))
  })

  it('attaches reviewer rows, clears earlier fail with later pass on same author chain, and limits attention to asking/failed/latest-completed-fail', () => {
    const bot = makeBot()
    const chat = makeChat()
    const rows: OrchestrationGraphRow[] = [
      makeRow({ dispatchId: 'w-1', creatorSessionId: 'chat-1', state: 'completed', phase: 'code' }),
      makeRow({
        dispatchId: 'r-fail-only',
        creatorSessionId: 'chat-1',
        reviewOfDispatchId: 'w-1',
        reviewVerdict: 'fail',
        state: 'completed',
        phase: 'review',
        createdAt: 10,
        lastActivityAt: 10,
        progressNote: 'Missing key prop'
      }),
      makeRow({
        dispatchId: 'w-recheck',
        creatorSessionId: 'chat-1',
        state: 'completed',
        createdAt: 1,
        lastActivityAt: 1
      }),
      makeRow({
        dispatchId: 'r-old-fail',
        creatorSessionId: 'chat-1',
        reviewOfDispatchId: 'w-recheck',
        reviewVerdict: 'fail',
        state: 'completed',
        createdAt: 2,
        lastActivityAt: 2
      }),
      makeRow({
        dispatchId: 'w-recheck-fup',
        followUpOf: 'w-recheck',
        creatorSessionId: 'chat-1',
        state: 'completed',
        createdAt: 3,
        lastActivityAt: 3
      }),
      makeRow({
        dispatchId: 'r-new-pass',
        creatorSessionId: 'chat-1',
        reviewOfDispatchId: 'w-recheck-fup',
        reviewVerdict: 'pass',
        state: 'completed',
        createdAt: 4,
        lastActivityAt: 4
      }),
      makeRow({
        dispatchId: 'r-crashed',
        creatorSessionId: 'chat-1',
        reviewOfDispatchId: 'w-1',
        reviewVerdict: null,
        state: 'failed',
        phase: 'review',
        createdAt: 5,
        lastActivityAt: 5
      }),
      makeRow({
        dispatchId: 'r-stopped',
        creatorSessionId: 'chat-1',
        reviewOfDispatchId: 'w-1',
        reviewVerdict: 'fail',
        state: 'stopped',
        createdAt: 6,
        lastActivityAt: 6
      }),
      makeRow({
        dispatchId: 'r-working',
        creatorSessionId: 'chat-1',
        reviewOfDispatchId: 'w-1',
        reviewVerdict: 'fail',
        state: 'working',
        createdAt: 7,
        lastActivityAt: 7
      }),
      makeRow({
        dispatchId: 'w-nonrev-verdict',
        creatorSessionId: 'chat-1',
        reviewOfDispatchId: null,
        reviewVerdict: 'fail',
        state: 'completed',
        createdAt: 8,
        lastActivityAt: 8
      }),
      makeRow({
        dispatchId: 'r-missing-target',
        creatorSessionId: 'chat-1',
        reviewOfDispatchId: 'non-existent',
        reviewVerdict: null,
        state: 'working',
        createdAt: 9,
        lastActivityAt: 9
      })
    ]

    const graph = buildOrchestrationGraph({ bots: [bot], chats: [chat], rows })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.get(dispatchNodeId('r-fail-only'))?.kind).toBe('reviewer')
    expect(byId.get(dispatchNodeId('r-fail-only'))?.parentId).toBe(dispatchNodeId('w-1'))
    expect(byId.get(dispatchNodeId('r-fail-only'))?.status).toBe('fail')
    expect(byId.get(dispatchNodeId('r-fail-only'))?.aggregates.attention).toBe(1)

    expect(byId.get(dispatchNodeId('r-old-fail'))?.aggregates.attention).toBe(0)
    expect(byId.get(dispatchNodeId('r-new-pass'))?.status).toBe('pass')
    expect(byId.get(dispatchNodeId('r-new-pass'))?.aggregates.attention).toBe(0)
    expect(byId.get(dispatchNodeId('w-recheck'))?.aggregates.attention).toBe(0)

    expect(byId.get(dispatchNodeId('r-crashed'))?.status).toBe('failed')
    expect(byId.get(dispatchNodeId('r-crashed'))?.aggregates.attention).toBe(1)
    expect(byId.get(dispatchNodeId('r-stopped'))?.status).toBe('stopped')
    expect(byId.get(dispatchNodeId('r-stopped'))?.aggregates.attention).toBe(0)
    expect(byId.get(dispatchNodeId('r-working'))?.status).toBe('working')
    expect(byId.get(dispatchNodeId('r-working'))?.aggregates.running).toBe(1)
    expect(byId.get(dispatchNodeId('r-working'))?.aggregates.attention).toBe(0)
    expect(byId.get(dispatchNodeId('w-nonrev-verdict'))?.status).toBe('completed')
    expect(byId.get(dispatchNodeId('w-nonrev-verdict'))?.aggregates.attention).toBe(0)
    expect(byId.get(dispatchNodeId('r-missing-target'))?.parentId).toBe(chatNodeId('chat-1'))

    expect(graph.edges).toContainEqual({
      from: dispatchNodeId('w-1'),
      to: dispatchNodeId('r-fail-only'),
      kind: 'review'
    })
    expect(graph.edges).toContainEqual({
      from: dispatchNodeId('w-recheck'),
      to: dispatchNodeId('r-new-pass'),
      kind: 'review'
    })
  })

  it('deduplicates tied timestamps deterministically by state rank then row content, and keeps empty containers idle', () => {
    const bot = makeBot({ id: 'bot-1' })
    const idleBot = makeBot({ id: 'bot-idle', name: 'Idle Bot' })
    const chat = makeChat({ id: 'chat-1', botId: 'bot-1' })
    const emptyChat = makeChat({ id: 'chat-empty', botId: 'bot-idle' })
    const stoppedChat = makeChat({ id: 'chat-stopped', botId: 'bot-1' })

    const rowWorking = makeRow({
      dispatchId: 'dup-tie',
      creatorSessionId: 'chat-1',
      state: 'working',
      progressNote: 'running',
      lastActivityAt: 500
    })
    const rowCompleted = makeRow({
      dispatchId: 'dup-tie',
      creatorSessionId: 'chat-1',
      state: 'completed',
      progressNote: 'done',
      lastActivityAt: 500
    })
    const stoppedRow = makeRow({
      dispatchId: 'w-stopped',
      creatorSessionId: 'chat-stopped',
      state: 'stopped'
    })

    const gForward = buildOrchestrationGraph({
      bots: [bot, idleBot],
      chats: [chat, emptyChat, stoppedChat],
      rows: [rowWorking, rowCompleted, stoppedRow]
    })
    const gReverse = buildOrchestrationGraph({
      bots: [bot, idleBot],
      chats: [chat, emptyChat, stoppedChat],
      rows: [rowCompleted, rowWorking, stoppedRow]
    })

    expect(gForward).toEqual(gReverse)
    const byId = new Map(gForward.nodes.map((node) => [node.id, node]))
    expect(byId.get(dispatchNodeId('dup-tie'))?.status).toBe('working')
    expect(byId.get(dispatchNodeId('dup-tie'))?.progressNote).toBe('running')
    expect(byId.get(chatNodeId('chat-empty'))?.status).toBe('idle')
    expect(byId.get(botNodeId('bot-idle'))?.status).toBe('idle')
    expect(byId.get(chatNodeId('chat-stopped'))?.status).toBe('completed')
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

    expect(byId.get(UNKNOWN_PARENT_NODE_ID)?.kind).toBe('group')
    expect(byId.get(UNKNOWN_PARENT_NODE_ID)?.parentId).toBe(OWNER_NODE_ID)
    expect(byId.get(dispatchNodeId('w-orphan'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
    expect(byId.get(chatNodeId('chat-orphan-bot'))?.parentId).toBe(UNKNOWN_PARENT_NODE_ID)
    expect(byId.get(dispatchNodeId('w-in-orphan-chat'))?.parentId).toBe(
      chatNodeId('chat-orphan-bot')
    )
    expect(byId.get(UNKNOWN_PARENT_NODE_ID)?.aggregates).toEqual({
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

    expect(byId.get(chatNodeId('chat-approve'))?.phase).toBe('approve')
    expect(byId.get(chatNodeId('chat-approve'))?.aggregates).toEqual({
      running: 1,
      attention: 1,
      phaseIndex: ORCHESTRATION_PHASES.indexOf('approve'),
      gate: true
    })

    expect(byId.get(chatNodeId('chat-code'))?.phase).toBe('review')
    expect(byId.get(chatNodeId('chat-code'))?.aggregates).toEqual({
      running: 1,
      attention: 2,
      phaseIndex: ORCHESTRATION_PHASES.indexOf('review'),
      gate: false
    })

    expect(byId.get(chatNodeId('chat-empty'))?.phase).toBeNull()
    expect(byId.get(chatNodeId('chat-empty'))?.status).toBe('idle')
    expect(byId.get(botNodeId('bot-1'))?.aggregates).toEqual({
      running: 2,
      attention: 3,
      phaseIndex: null,
      gate: false
    })
    expect(byId.get(OWNER_NODE_ID)?.aggregates).toEqual({
      running: 2,
      attention: 3,
      phaseIndex: null,
      gate: false
    })
  })

  it('sets container status to failed when no workers run and at least one needs attention', () => {
    const graph = buildOrchestrationGraph({
      bots: [makeBot()],
      chats: [makeChat()],
      rows: [makeRow({ dispatchId: 'w-fail', creatorSessionId: 'chat-1', state: 'failed' })]
    })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.get(chatNodeId('chat-1'))?.status).toBe('failed')
    expect(byId.get(botNodeId('bot-1'))?.status).toBe('failed')
    expect(byId.get(OWNER_NODE_ID)?.status).toBe('failed')
  })

  it('ignores fail reviews on superseded attempts once the chain tip has a pass review, while preserving tip fail verdicts and unpassed chains', () => {
    const bot = makeBot()
    const chats = [
      makeChat({ id: 'c-late-superseded-fail', title: 'Late Superseded Fail' }),
      makeChat({ id: 'c-tip-fail-late-superseded-pass', title: 'Tip Fail Late Superseded Pass' }),
      makeChat({ id: 'c-tip-re-fail', title: 'Tip Re-Fail' }),
      makeChat({ id: 'c-no-tip-pass-yet', title: 'No Tip Pass Yet' })
    ]
    const rows: OrchestrationGraphRow[] = [
      makeRow({
        dispatchId: 'r0',
        creatorSessionId: 'c-late-superseded-fail',
        state: 'failed',
        createdAt: 100,
        lastActivityAt: 150
      }),
      makeRow({
        dispatchId: 'rA',
        retryOf: 'r0',
        creatorSessionId: 'c-late-superseded-fail',
        state: 'failed',
        createdAt: 200,
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 'rB',
        retryOf: 'r0',
        creatorSessionId: 'c-late-superseded-fail',
        state: 'working',
        createdAt: 500,
        lastActivityAt: 600
      }),
      makeRow({
        dispatchId: 'rv-rB-pass',
        reviewOfDispatchId: 'rB',
        reviewVerdict: 'pass',
        creatorSessionId: 'c-late-superseded-fail',
        state: 'completed',
        phase: 'review',
        createdAt: 700,
        lastActivityAt: 720
      }),
      makeRow({
        dispatchId: 'rv-rA-late-fail',
        reviewOfDispatchId: 'rA',
        reviewVerdict: 'fail',
        creatorSessionId: 'c-late-superseded-fail',
        state: 'completed',
        phase: 'review',
        createdAt: 800,
        lastActivityAt: 820
      }),
      makeRow({
        dispatchId: 't0',
        creatorSessionId: 'c-tip-fail-late-superseded-pass',
        state: 'failed',
        createdAt: 100,
        lastActivityAt: 150
      }),
      makeRow({
        dispatchId: 'tA',
        retryOf: 't0',
        creatorSessionId: 'c-tip-fail-late-superseded-pass',
        state: 'failed',
        createdAt: 200,
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 'tB',
        retryOf: 't0',
        creatorSessionId: 'c-tip-fail-late-superseded-pass',
        state: 'working',
        createdAt: 500,
        lastActivityAt: 600
      }),
      makeRow({
        dispatchId: 'rv-tB-fail',
        reviewOfDispatchId: 'tB',
        reviewVerdict: 'fail',
        creatorSessionId: 'c-tip-fail-late-superseded-pass',
        state: 'completed',
        phase: 'review',
        createdAt: 700,
        lastActivityAt: 720
      }),
      makeRow({
        dispatchId: 'rv-tA-late-pass',
        reviewOfDispatchId: 'tA',
        reviewVerdict: 'pass',
        creatorSessionId: 'c-tip-fail-late-superseded-pass',
        state: 'completed',
        phase: 'review',
        createdAt: 800,
        lastActivityAt: 820
      }),
      makeRow({
        dispatchId: 'u0',
        creatorSessionId: 'c-tip-re-fail',
        state: 'failed',
        createdAt: 100,
        lastActivityAt: 150
      }),
      makeRow({
        dispatchId: 'uB',
        retryOf: 'u0',
        creatorSessionId: 'c-tip-re-fail',
        state: 'completed',
        createdAt: 500,
        lastActivityAt: 600
      }),
      makeRow({
        dispatchId: 'rv-uB-pass',
        reviewOfDispatchId: 'uB',
        reviewVerdict: 'pass',
        creatorSessionId: 'c-tip-re-fail',
        state: 'completed',
        phase: 'review',
        createdAt: 700,
        lastActivityAt: 720
      }),
      makeRow({
        dispatchId: 'rv-uB-fail',
        reviewOfDispatchId: 'uB',
        reviewVerdict: 'fail',
        creatorSessionId: 'c-tip-re-fail',
        state: 'completed',
        phase: 'review',
        createdAt: 800,
        lastActivityAt: 820
      }),
      makeRow({
        dispatchId: 'v0',
        creatorSessionId: 'c-no-tip-pass-yet',
        state: 'failed',
        createdAt: 100,
        lastActivityAt: 150
      }),
      makeRow({
        dispatchId: 'vA',
        retryOf: 'v0',
        creatorSessionId: 'c-no-tip-pass-yet',
        state: 'failed',
        createdAt: 200,
        lastActivityAt: 250
      }),
      makeRow({
        dispatchId: 'vB',
        retryOf: 'v0',
        creatorSessionId: 'c-no-tip-pass-yet',
        state: 'working',
        createdAt: 500,
        lastActivityAt: 600
      }),
      makeRow({
        dispatchId: 'rv-vA-fail',
        reviewOfDispatchId: 'vA',
        reviewVerdict: 'fail',
        creatorSessionId: 'c-no-tip-pass-yet',
        state: 'completed',
        phase: 'review',
        createdAt: 300,
        lastActivityAt: 320
      }),
      makeRow({
        dispatchId: 'rv-vB-working',
        reviewOfDispatchId: 'vB',
        reviewVerdict: null,
        creatorSessionId: 'c-no-tip-pass-yet',
        state: 'working',
        phase: 'review',
        createdAt: 650,
        lastActivityAt: 660
      })
    ]

    const graph = buildOrchestrationGraph({ bots: [bot], chats, rows })
    const byId = new Map(graph.nodes.map((node) => [node.id, node]))

    expect(byId.get(dispatchNodeId('rv-rA-late-fail'))?.aggregates.attention).toBe(0)
    expect(byId.get(dispatchNodeId('r0'))?.aggregates.attention).toBe(0)
    expect(byId.get(chatNodeId('c-late-superseded-fail'))?.aggregates.attention).toBe(0)

    expect(byId.get(dispatchNodeId('rv-tB-fail'))?.aggregates.attention).toBe(1)
    expect(byId.get(dispatchNodeId('t0'))?.aggregates.attention).toBe(1)

    expect(byId.get(dispatchNodeId('rv-uB-fail'))?.aggregates.attention).toBe(1)
    expect(byId.get(dispatchNodeId('u0'))?.aggregates.attention).toBe(1)

    expect(byId.get(dispatchNodeId('rv-vA-fail'))?.aggregates.attention).toBe(1)
    expect(byId.get(dispatchNodeId('v0'))?.aggregates.attention).toBe(1)
  })
})
