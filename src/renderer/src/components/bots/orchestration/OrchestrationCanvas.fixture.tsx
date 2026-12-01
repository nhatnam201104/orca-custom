import { defineFixture } from '../../../component-fixtures/component-fixture'
import {
  botNodeId,
  buildOrchestrationGraph,
  chatNodeId,
  dispatchNodeId
} from '../../../../../shared/bots/orchestration-graph-model'
import type { OrchestrationBotSubNode } from './orchestration-canvas-presentation'
import { OrchestrationCanvas } from './OrchestrationCanvas'

const FIXED_NOW = 1_764_600_000_000

const V3_GRAPH = buildOrchestrationGraph({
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
      progressNote: '2 nguyên nhân: msw bị chặn có chủ ý + msw-acp không có trên PATH',
      createdAt: FIXED_NOW - 20 * 60_000,
      lastActivityAt: FIXED_NOW - 14 * 60_000,
      phase: 'spec',
      reviewOfDispatchId: null,
      reviewVerdict: null,
      itemRef: 'Lỗi msw agent',
      prUrl: null,
      pendingQuestion: null,
      followUpOf: null,
      retryOf: null
    },
    {
      dispatchId: 'w1-f',
      creatorDispatchId: null,
      creatorSessionId: 'c1',
      assigneeSessionId: null,
      depth: 1,
      role: 'search',
      agent: 'claude',
      model: 'sonnet-5.5',
      state: 'completed',
      title: 'Điều tra lỗi msw',
      progressNote: 'Follow-up: gửi chi tiết',
      createdAt: FIXED_NOW - 16 * 60_000,
      lastActivityAt: FIXED_NOW - 14 * 60_000,
      phase: 'spec',
      reviewOfDispatchId: null,
      reviewVerdict: null,
      itemRef: 'Lỗi msw agent',
      prUrl: null,
      pendingQuestion: null,
      followUpOf: 'w1',
      retryOf: null
    },
    {
      dispatchId: 'w2',
      creatorDispatchId: null,
      creatorSessionId: 'c1',
      assigneeSessionId: null,
      depth: 1,
      role: 'doc',
      agent: 'claude',
      model: 'sonnet-5.5',
      state: 'completed',
      title: 'Viết spec giao diện cây',
      progressNote: 'Spec v0 xong',
      createdAt: FIXED_NOW - 19 * 60_000,
      lastActivityAt: FIXED_NOW - 17 * 60_000,
      phase: 'approve',
      reviewOfDispatchId: null,
      reviewVerdict: null,
      itemRef: 'UI cây điều phối',
      prUrl: null,
      pendingQuestion: null,
      followUpOf: null,
      retryOf: null
    },
    {
      dispatchId: 'w3',
      creatorDispatchId: null,
      creatorSessionId: 'c1',
      assigneeSessionId: null,
      depth: 1,
      role: 'db',
      agent: 'zcode',
      model: 'GLM',
      state: 'stopped',
      title: 'Prototype đọc DB',
      progressNote: 'Owner dừng: chưa bảo làm',
      createdAt: FIXED_NOW - 6 * 60_000,
      lastActivityAt: FIXED_NOW - 3 * 60_000,
      phase: 'spec',
      reviewOfDispatchId: null,
      reviewVerdict: null,
      itemRef: 'UI cây điều phối',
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
      progressNote: '328/328 test xanh',
      createdAt: FIXED_NOW - 20 * 3_600_000,
      lastActivityAt: FIXED_NOW - 18 * 3_600_000,
      phase: 'code',
      reviewOfDispatchId: null,
      reviewVerdict: null,
      itemRef: '#22 Trang chi tiết',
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
      title: 'Review vòng 1',
      progressNote: 'FAIL: thiếu key={product.id}; option rỗng làm hỏng schema',
      createdAt: FIXED_NOW - 19 * 3_600_000,
      lastActivityAt: FIXED_NOW - 19 * 3_600_000,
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
      reviewVerdict: 'pass',
      itemRef: null,
      prUrl: null,
      pendingQuestion: null,
      followUpOf: null,
      retryOf: null
    },
    {
      dispatchId: 'a2',
      creatorDispatchId: 'a1',
      creatorSessionId: 'c2',
      assigneeSessionId: null,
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
      reviewOfDispatchId: null,
      reviewVerdict: null,
      itemRef: null,
      prUrl: 'https://github.com/stablyai/orca/pull/48',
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
      progressNote: 'Đang viết bản 2',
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
      progressNote: 'Đã lọc 23 job',
      createdAt: FIXED_NOW - 10 * 60_000,
      lastActivityAt: FIXED_NOW - 2 * 60_000,
      phase: 'code',
      reviewOfDispatchId: null,
      reviewVerdict: null,
      itemRef: null,
      prUrl: null,
      pendingQuestion: 'Ưu tiên job fixed-price hay hourly?',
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
      progressNote: 'Không khởi động được trình duyệt',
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
      role: 'search',
      agent: 'claude',
      model: null,
      state: 'completed',
      title: 'Check tasks independent of',
      progressNote: 'Không có ghi chú tiến độ',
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

const V3_BOT_SUBS = new Map<string, readonly OrchestrationBotSubNode[]>([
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

const V3_BOT_SUBTITLES = new Map<string, string>([
  [botNodeId('lt'), 'bot lead · chief of staff'],
  [botNodeId('uc'), 'bot lead · dữ liệu mẫu']
])

const V3_CHAT_NOTES = new Map<string, string>([
  [chatNodeId('c1'), 'chờ bạn duyệt thiết kế'],
  [chatNodeId('c2'), 'PR #48 mở, chờ bạn merge'],
  [chatNodeId('c3'), '3 worker']
])

async function waitForFlowReady(frame: HTMLElement): Promise<void> {
  for (let i = 0; i < 30; i += 1) {
    if (frame.querySelector('.react-flow__edge path')) {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  await new Promise((resolve) => setTimeout(resolve, 250))
}

function renderV3Canvas(selectedId: string | null = null): React.JSX.Element {
  return (
    <div className="flex h-[760px] w-full flex-col bg-background">
      <OrchestrationCanvas
        graph={V3_GRAPH}
        botSubs={V3_BOT_SUBS}
        botSubtitles={V3_BOT_SUBTITLES}
        chatNotes={V3_CHAT_NOTES}
        defaultSelectedNodeId={selectedId}
        now={FIXED_NOW}
      />
    </div>
  )
}

export const v3Default = defineFixture({
  width: 1100,
  render: () => renderV3Canvas(null),
  interact: waitForFlowReady
})

export const v3Selected = defineFixture({
  width: 1100,
  render: () => renderV3Canvas(dispatchNodeId('u2')),
  interact: async (frame) => {
    await waitForFlowReady(frame)
    const targetSelector = `[data-node-id="${CSS.escape(dispatchNodeId('u2'))}"]`
    frame.querySelector<HTMLElement>(targetSelector)?.click()
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
})

export const v3AttentionFilter = defineFixture({
  width: 1100,
  render: () => renderV3Canvas(null),
  interact: async (frame) => {
    await waitForFlowReady(frame)
    const buttons = [...frame.querySelectorAll<HTMLButtonElement>('.orchestration-chip')]
    buttons.find((btn) => btn.textContent?.includes('Cần chú ý'))?.click()
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
})

export const v3ExpandedReview = defineFixture({
  width: 1100,
  render: () => renderV3Canvas(null),
  interact: async (frame) => {
    await waitForFlowReady(frame)
    const c2Selector = `[data-node-id="${CSS.escape(chatNodeId('c2'))}"] .orchestration-fold-btn`
    frame.querySelector<HTMLButtonElement>(c2Selector)?.click()
    await new Promise((resolve) => setTimeout(resolve, 180))
    frame.querySelector<HTMLButtonElement>('[aria-label="Vừa khung"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
})
