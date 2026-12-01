import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { Window } from 'happy-dom'
import {
  botNodeId,
  buildOrchestrationGraph,
  chatNodeId,
  dispatchNodeId,
  OWNER_NODE_ID,
  UNKNOWN_PARENT_NODE_ID
} from '../../../../../shared/bots/orchestration-graph-model'
import { OrchestrationCanvas } from './OrchestrationCanvas'

beforeAll(() => {
  const domWindow = new Window({ url: 'http://localhost/' })
  const globals: Record<string, unknown> = {
    window: domWindow,
    document: domWindow.document,
    navigator: domWindow.navigator,
    location: domWindow.location,
    HTMLElement: domWindow.HTMLElement,
    SVGElement: domWindow.SVGElement,
    Element: domWindow.Element,
    Node: domWindow.Node,
    Event: domWindow.Event,
    MouseEvent: domWindow.MouseEvent,
    KeyboardEvent: domWindow.KeyboardEvent,
    CustomEvent: domWindow.CustomEvent,
    getComputedStyle: domWindow.getComputedStyle.bind(domWindow),
    requestAnimationFrame: (callback: FrameRequestCallback) =>
      setTimeout(() => callback(performance.now()), 0),
    cancelAnimationFrame: (handle: number) => clearTimeout(handle),
    ResizeObserver: class ResizeObserver {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
    DOMMatrixReadOnly: class DOMMatrixReadOnly {
      m22 = 1
    }
  }
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
})

afterEach(() => {
  cleanup()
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

    expect(view.getByText('Điều phối')).toBeTruthy()
    expect(view.getByText('Tất cả')).toBeTruthy()
    expect(view.getByText('Đang chạy')).toBeTruthy()
    expect(view.getByText('Cần chú ý')).toBeTruthy()
    expect(view.getByText('Lauren Tan')).toBeTruthy()
    expect(view.getByText('Upwork CEO')).toBeTruthy()
    expect(view.getByText('3/7 · Duyệt · chờ bạn duyệt')).toBeTruthy()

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

  it('unfolds a collapsed branch on fold button click and reveals its children', () => {
    const { container } = render(<OrchestrationCanvas graph={SAMPLE_GRAPH} now={FIXED_NOW} />)

    expect(container.querySelector(`[data-node-id="${dispatchNodeId('a1')}"]`)).toBeNull()
    const chatNode = container.querySelector(`[data-node-id="${chatNodeId('c2')}"]`)
    const foldButton = chatNode?.querySelector<HTMLButtonElement>('.orchestration-fold-btn')
    expect(foldButton?.textContent).toBe('+2')
    if (foldButton) {
      fireEvent.click(foldButton)
    }
    expect(container.querySelector(`[data-node-id="${dispatchNodeId('a1')}"]`)).toBeTruthy()
    expect(container.querySelector(`[data-node-id="${dispatchNodeId('r1')}"]`)).toBeTruthy()
  })

  it('dims non-matching nodes on Cần chú ý filter without moving layout and updates selection on node click', () => {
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

    fireEvent.click(view.getByRole('button', { name: 'Cần chú ý' }))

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
  })
})
