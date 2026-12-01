import {
  botNodeId,
  buildOrchestrationGraph,
  chatNodeId,
  type OrchestrationGraphRow
} from '../../../../../shared/bots/orchestration-graph-model'
import type { OrchestrationBotSubNode } from './orchestration-canvas-presentation'

export const FIXED_NOW = 1_764_600_000_000

function makeFixtureRow(
  overrides: Partial<OrchestrationGraphRow> &
    Pick<
      OrchestrationGraphRow,
      'dispatchId' | 'creatorSessionId' | 'state' | 'title' | 'createdAt' | 'lastActivityAt'
    >
): OrchestrationGraphRow {
  return {
    creatorDispatchId: null,
    assigneeSessionId: null,
    depth: 1,
    role: 'code',
    agent: 'claude',
    model: 'sonnet-5.5',
    progressNote: null,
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

export const V3_GRAPH = buildOrchestrationGraph({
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
    makeFixtureRow({
      dispatchId: 'w1',
      creatorSessionId: 'c1',
      role: 'search',
      state: 'completed',
      title: 'Điều tra lỗi msw',
      progressNote: '2 nguyên nhân: msw bị chặn có chủ ý + msw-acp không có trên PATH',
      createdAt: FIXED_NOW - 20 * 60_000,
      lastActivityAt: FIXED_NOW - 14 * 60_000,
      phase: 'spec',
      itemRef: 'Lỗi msw agent'
    }),
    makeFixtureRow({
      dispatchId: 'w1-f',
      creatorSessionId: 'c1',
      role: 'search',
      state: 'completed',
      title: 'Điều tra lỗi msw',
      progressNote: 'Follow-up: gửi chi tiết',
      createdAt: FIXED_NOW - 16 * 60_000,
      lastActivityAt: FIXED_NOW - 14 * 60_000,
      phase: 'spec',
      itemRef: 'Lỗi msw agent',
      followUpOf: 'w1'
    }),
    makeFixtureRow({
      dispatchId: 'w2',
      creatorSessionId: 'c1',
      role: 'doc',
      state: 'completed',
      title: 'Viết spec giao diện cây',
      progressNote: 'Spec v0 xong',
      createdAt: FIXED_NOW - 19 * 60_000,
      lastActivityAt: FIXED_NOW - 17 * 60_000,
      phase: 'approve',
      itemRef: 'UI cây điều phối'
    }),
    makeFixtureRow({
      dispatchId: 'w3',
      creatorSessionId: 'c1',
      role: 'db',
      agent: 'zcode',
      model: 'GLM',
      state: 'stopped',
      title: 'Prototype đọc DB',
      progressNote: 'Owner dừng: chưa bảo làm',
      createdAt: FIXED_NOW - 6 * 60_000,
      lastActivityAt: FIXED_NOW - 3 * 60_000,
      phase: 'spec',
      itemRef: 'UI cây điều phối'
    }),
    makeFixtureRow({
      dispatchId: 'a1',
      creatorSessionId: 'c2',
      agent: 'zcode',
      model: 'GLM',
      state: 'completed',
      title: 'Code /products/:slug',
      progressNote: '328/328 test xanh',
      createdAt: FIXED_NOW - 20 * 3_600_000,
      lastActivityAt: FIXED_NOW - 18 * 3_600_000,
      phase: 'code',
      itemRef: '#22 Trang chi tiết'
    }),
    makeFixtureRow({
      dispatchId: 'r1',
      creatorDispatchId: 'a1',
      creatorSessionId: 'c2',
      depth: 2,
      role: 'reviewer',
      agent: 'antigravity',
      model: 'carbon',
      state: 'completed',
      title: 'Review vòng 1',
      progressNote: 'FAIL: thiếu key={product.id}; option rỗng làm hỏng schema',
      createdAt: FIXED_NOW - 19 * 3_600_000,
      lastActivityAt: FIXED_NOW - 19 * 3_600_000,
      phase: 'review',
      reviewOfDispatchId: 'a1',
      reviewVerdict: 'fail'
    }),
    makeFixtureRow({
      dispatchId: 'r2',
      creatorDispatchId: 'a1',
      creatorSessionId: 'c2',
      depth: 2,
      role: 'reviewer',
      agent: 'antigravity',
      model: 'carbon',
      state: 'completed',
      title: 'Review vòng 2',
      progressNote: 'PASS: blocker đã sửa',
      createdAt: FIXED_NOW - 18 * 3_600_000,
      lastActivityAt: FIXED_NOW - 18 * 3_600_000,
      phase: 'review',
      reviewOfDispatchId: 'a1',
      reviewVerdict: 'pass'
    }),
    makeFixtureRow({
      dispatchId: 'a2',
      creatorDispatchId: 'a1',
      creatorSessionId: 'c2',
      depth: 2,
      role: 'pr',
      agent: 'zcode',
      model: 'GLM',
      state: 'completed',
      title: 'Rebase, push, mở PR',
      progressNote: 'PR #48 mở, CI xanh',
      createdAt: FIXED_NOW - 18 * 3_600_000,
      lastActivityAt: FIXED_NOW - 18 * 3_600_000,
      phase: 'pr',
      prUrl: 'https://github.com/stablyai/orca/pull/48'
    }),
    makeFixtureRow({
      dispatchId: 'u1',
      creatorSessionId: 'c3',
      role: 'doc',
      agent: 'antigravity',
      model: 'hydrogen',
      state: 'working',
      title: 'Viết lại Overview hồ sơ',
      progressNote: 'Đang viết bản 2',
      createdAt: FIXED_NOW - 5 * 60_000,
      lastActivityAt: FIXED_NOW - 40_000,
      phase: 'code'
    }),
    makeFixtureRow({
      dispatchId: 'u2',
      creatorSessionId: 'c3',
      role: 'search',
      agent: 'zcode',
      model: 'GLM',
      state: 'asking',
      title: 'Chọn 5 job để apply',
      progressNote: 'Đã lọc 23 job',
      createdAt: FIXED_NOW - 10 * 60_000,
      lastActivityAt: FIXED_NOW - 2 * 60_000,
      phase: 'code',
      pendingQuestion: 'Ưu tiên job fixed-price hay hourly?'
    }),
    makeFixtureRow({
      dispatchId: 'u3',
      creatorSessionId: 'c3',
      agent: 'zcode',
      model: 'GLM',
      state: 'failed',
      title: 'Chụp ảnh portfolio',
      progressNote: 'Không khởi động được trình duyệt',
      createdAt: FIXED_NOW - 9 * 60_000,
      lastActivityAt: FIXED_NOW - 6 * 60_000,
      phase: 'code'
    }),
    makeFixtureRow({
      dispatchId: 'o1',
      creatorSessionId: 'cleared-chat',
      role: 'search',
      model: null,
      state: 'completed',
      title: 'Check tasks independent of',
      progressNote: 'Không có ghi chú tiến độ',
      createdAt: FIXED_NOW - 7 * 3_600_000,
      lastActivityAt: FIXED_NOW - 6 * 3_600_000
    })
  ]
})

export const V3_BOT_SUBS = new Map<string, readonly OrchestrationBotSubNode[]>([
  [
    botNodeId('lt'),
    [
      { id: 'lt-m', name: 'Opus 5.5', portLabel: 'Model', iconKind: 'model' },
      { id: 'lt-mem', name: 'MEMORY.md', portLabel: 'Memory', iconKind: 'memory' },
      { id: 'lt-s', name: 'dev-pipeline', portLabel: 'Skill', iconKind: 'skill' }
    ]
  ],
  [
    botNodeId('uc'),
    [
      { id: 'uc-m', name: 'Gemini Carbon', portLabel: 'Model', iconKind: 'model' },
      { id: 'uc-mem', name: 'MEMORY.md', portLabel: 'Memory', iconKind: 'memory' }
    ]
  ]
])

export const V3_BOT_SUBTITLES = new Map<string, string>([
  [botNodeId('lt'), 'bot lead · chief of staff'],
  [botNodeId('uc'), 'bot lead · sample data']
])

export const V3_CHAT_NOTES = new Map<string, string>([
  [chatNodeId('c1'), 'waiting for design approval'],
  [chatNodeId('c2'), 'PR #48 open, waiting to merge'],
  [chatNodeId('c3'), '3 workers']
])

function build300WorkerGraph() {
  const bots = Array.from({ length: 6 }, (_, index) => ({
    id: `bot-${index + 1}`,
    name: `Coordinator Bot ${index + 1} with a long descriptive team title`,
    agent: index % 3 === 0 ? 'claude' : index % 3 === 1 ? 'zcode' : 'antigravity',
    model: index % 3 === 0 ? 'Opus 5.5' : index % 3 === 1 ? 'GLM' : 'Gemini Carbon'
  }))

  const chats = bots.flatMap((bot, botIndex) => [
    {
      id: `chat-${botIndex + 1}-a`,
      botId: bot.id,
      title: `Long thread ${botIndex + 1}A: full workspace audit and migration rollout`,
      liveSessionId: null
    },
    {
      id: `chat-${botIndex + 1}-b`,
      botId: bot.id,
      title: `Long thread ${botIndex + 1}B: regression checks and release verification`,
      liveSessionId: null
    }
  ])

  const rows = chats.flatMap((chat, chatIndex) => {
    const isActiveRunningChat = chatIndex === 0
    const isActiveAttentionChat = chatIndex === 3
    const workerCount = isActiveRunningChat || isActiveAttentionChat ? 4 : chatIndex < 4 ? 30 : 29
    return Array.from({ length: workerCount }, (_, workerIndex) => {
      const dispatchId = `b300-c${chatIndex + 1}-w${workerIndex + 1}`
      const parentWorker =
        workerIndex > 0 && workerIndex % 5 === 0 ? `b300-c${chatIndex + 1}-w${workerIndex}` : null
      const state =
        isActiveRunningChat && workerIndex === 0
          ? ('working' as const)
          : isActiveAttentionChat && workerIndex === 0
            ? ('asking' as const)
            : isActiveAttentionChat && workerIndex === 1
              ? ('failed' as const)
              : workerIndex % 7 === 0
                ? ('stopped' as const)
                : ('completed' as const)
      return makeFixtureRow({
        dispatchId,
        creatorDispatchId: parentWorker,
        creatorSessionId: chat.id,
        depth: parentWorker ? 2 : 1,
        role: workerIndex % 4 === 0 ? 'search' : 'code',
        agent: chatIndex % 2 === 0 ? 'claude' : 'zcode',
        model: chatIndex % 2 === 0 ? 'sonnet-5.5' : 'GLM',
        state,
        title: `Worker ${chatIndex + 1}.${workerIndex + 1}: verify orchestration canvas throughput and truncation`,
        createdAt: FIXED_NOW - (workerIndex + 1) * 60_000,
        lastActivityAt: FIXED_NOW - (workerIndex + 1) * 30_000,
        phase: state === 'completed' ? 'pr' : 'code',
        pendingQuestion: state === 'asking' ? 'Should we merge this batch now?' : null
      })
    })
  })

  return buildOrchestrationGraph({ bots, chats, rows })
}

export const OVERVIEW_300_GRAPH = build300WorkerGraph()
