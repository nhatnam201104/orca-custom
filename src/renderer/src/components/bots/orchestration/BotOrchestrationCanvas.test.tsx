import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type * as XyFlow from '@xyflow/react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import {
  botNodeId,
  chatNodeId,
  dispatchNodeId
} from '../../../../../shared/bots/orchestration-graph-model'
import {
  getDefaultCollapsedNodeIds,
  layoutOrchestrationGraph
} from '../../../../../shared/bots/orchestration-graph-layout'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { FIXED_NOW } from './orchestration-canvas-fixtures'
import {
  CHAT_TREE_BOT,
  CHAT_TREE_FIXTURE_CHATS,
  CHAT_TREE_FIXTURE_GRAPH
} from './orchestration-bot-chat-tree-fixtures'
import { buildBotChatTreeOrchestrationGraph } from './orchestration-canvas-presentation'
import { ORCHESTRATION_DRAWER_WIDTH } from './orchestration-canvas-viewport'
import {
  installOrchestrationTestWindow,
  resetOrchestrationTestPane,
  resizeOrchestrationTestPane
} from './orchestration-canvas-test-window.test-support'
import { BotOrchestrationCanvas } from './BotOrchestrationCanvas'

const { setViewportSpy, getViewportSpy, stopWorkerSpy } = vi.hoisted(() => ({
  setViewportSpy: vi.fn(),
  getViewportSpy: vi.fn<() => { x: number; y: number; zoom: number } | null>(() => null),
  stopWorkerSpy: vi.fn<(dispatchId: string) => Promise<void>>(() => Promise.resolve())
}))

function readViewportArg(value: unknown): { x: number; y: number; zoom: number } | undefined {
  return typeof value === 'object' &&
    value !== null &&
    'x' in value &&
    typeof value.x === 'number' &&
    'y' in value &&
    typeof value.y === 'number' &&
    'zoom' in value &&
    typeof value.zoom === 'number'
    ? { x: value.x, y: value.y, zoom: value.zoom }
    : undefined
}

vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof XyFlow>()
  return {
    ...actual,
    useReactFlow: () => {
      const flow = actual.useReactFlow()
      return {
        ...flow,
        getViewport: () => getViewportSpy() ?? flow.getViewport(),
        setViewport: setViewportSpy
      }
    }
  }
})

vi.mock('@/lib/stop-orchestration-worker', () => ({
  stopOrchestrationWorker: (dispatchId: string) => stopWorkerSpy(dispatchId)
}))

beforeAll(() => {
  installOrchestrationTestWindow()
})

afterEach(() => {
  cleanup()
  resetOrchestrationTestPane()
  setViewportSpy.mockReset()
  getViewportSpy.mockReset()
  stopWorkerSpy.mockReset()
  stopWorkerSpy.mockImplementation(() => Promise.resolve())
})

const BOT = makeTestBot({
  id: CHAT_TREE_BOT.id,
  name: CHAT_TREE_BOT.name,
  agent: CHAT_TREE_BOT.agent
})

function clickNode(container: HTMLElement, nodeId: string): HTMLElement {
  const el = container.querySelector<HTMLElement>(`[data-node-id="${nodeId}"]`)
  if (!el) {
    throw new Error(`Missing node ${nodeId}`)
  }
  fireEvent.click(el)
  return el
}

describe('BotOrchestrationCanvas', () => {
  it('models fixture reviewer r1 as state done with reviewVerdict fail so superseded c2 is completed', () => {
    const c2Chat = CHAT_TREE_FIXTURE_CHATS.find((chat) => chat.chatId === 'c2')
    const r1 = c2Chat?.finished.find((worker) => worker.dispatchId === 'r1')
    expect(r1?.state).toBe('done')
    expect(r1?.reviewVerdict).toBe('fail')

    const c2Node = CHAT_TREE_FIXTURE_GRAPH.nodes.find((node) => node.id === chatNodeId('c2'))
    expect(c2Node?.status).toBe('completed')
    expect(c2Node?.aggregates.attention).toBe(0)
  })

  it('clears selection and unmounts the drawer host when the selected row disappears from live chats', async () => {
    const view = render(
      <BotOrchestrationCanvas
        bot={BOT}
        graph={CHAT_TREE_FIXTURE_GRAPH}
        chats={CHAT_TREE_FIXTURE_CHATS}
        now={FIXED_NOW}
      />
    )
    clickNode(view.container, dispatchNodeId('u1'))
    expect(view.container.querySelector('.orchestration-drawer-host')).not.toBeNull()
    const closeButton = view.getByRole('button', { name: 'Close' })
    closeButton.focus()
    expect(document.activeElement).toBe(closeButton)

    const withoutU1 = CHAT_TREE_FIXTURE_CHATS.map((chat) => ({
      ...chat,
      running: chat.running.filter((worker) => worker.dispatchId !== 'u1')
    }))
    const nextGraph = buildBotChatTreeOrchestrationGraph(CHAT_TREE_BOT, withoutU1)
    view.rerender(
      <BotOrchestrationCanvas bot={BOT} graph={nextGraph} chats={withoutU1} now={FIXED_NOW} />
    )
    await act(async () => {
      await Promise.resolve()
    })

    expect(view.container.querySelector('.orchestration-drawer-host')).toBeNull()
    expect(view.container.querySelector('.orchestration-drawer')).toBeNull()
    expect(document.activeElement).toBe(view.container.querySelector('[data-orchestration-pane]'))

    view.rerender(
      <BotOrchestrationCanvas
        bot={BOT}
        graph={CHAT_TREE_FIXTURE_GRAPH}
        chats={CHAT_TREE_FIXTURE_CHATS}
        now={FIXED_NOW}
      />
    )
    expect(view.container.querySelector('.orchestration-drawer-host')).toBeNull()
  })

  it('returns focus to the selected node and restores a clipped owner viewport on Close and Escape', async () => {
    resizeOrchestrationTestPane(1066, 688)
    getViewportSpy.mockReturnValue({ x: -80, y: 20, zoom: 1 })
    const view = render(
      <BotOrchestrationCanvas
        bot={BOT}
        graph={CHAT_TREE_FIXTURE_GRAPH}
        chats={CHAT_TREE_FIXTURE_CHATS}
        now={FIXED_NOW}
      />
    )
    const u1Id = dispatchNodeId('u1')
    clickNode(view.container, u1Id)
    setViewportSpy.mockClear()

    fireEvent.click(view.getByRole('button', { name: 'Close' }))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(view.container.querySelector('.orchestration-drawer-host')).toBeNull()
    const u1Wrapper = view.container.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${u1Id}"]`
    )
    expect(document.activeElement).toBe(u1Wrapper)
    expect(setViewportSpy).toHaveBeenCalled()

    clickNode(view.container, u1Id)
    setViewportSpy.mockClear()
    const heading = view.container.querySelector<HTMLElement>('.orchestration-drawer h3')
    expect(heading).not.toBeNull()
    if (heading) {
      fireEvent.keyDown(heading, { key: 'Escape' })
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(view.container.querySelector('.orchestration-drawer-host')).toBeNull()
    expect(document.activeElement).toBe(u1Wrapper)
    expect(setViewportSpy).toHaveBeenCalled()
  })

  it('returns focus to the selected node on Stop-confirm so Escape still dismisses, and scopes stopping per dispatchId', async () => {
    let resolveStopU1: (() => void) | null = null
    stopWorkerSpy.mockImplementation(
      (dispatchId) =>
        new Promise<void>((resolve) => {
          if (dispatchId === 'u1') {
            resolveStopU1 = resolve
          } else {
            resolve()
          }
        })
    )

    const view = render(
      <BotOrchestrationCanvas
        bot={BOT}
        graph={CHAT_TREE_FIXTURE_GRAPH}
        chats={CHAT_TREE_FIXTURE_CHATS}
        now={FIXED_NOW}
      />
    )
    const u1Id = dispatchNodeId('u1')
    const u2Id = dispatchNodeId('u2')
    clickNode(view.container, u1Id)

    fireEvent.click(view.getByRole('button', { name: 'Stop' }))
    fireEvent.click(view.getByRole('button', { name: 'Stop' }))

    const u1Wrapper = view.container.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${u1Id}"]`
    )
    expect(u1Wrapper).not.toBeNull()
    if (!u1Wrapper) {
      return
    }
    expect(document.activeElement).toBe(u1Wrapper)
    const isStopDisabled = (): boolean => {
      const button = view.getByRole('button', { name: 'Stop' })
      return 'disabled' in button && button.disabled === true
    }
    expect(isStopDisabled()).toBe(true)

    clickNode(view.container, u2Id)
    expect(isStopDisabled()).toBe(false)

    clickNode(view.container, u1Id)
    expect(isStopDisabled()).toBe(true)

    u1Wrapper.focus()
    fireEvent.keyDown(u1Wrapper, { key: 'Escape' })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(view.container.querySelector('.orchestration-drawer-host')).toBeNull()
    expect(document.activeElement).toBe(u1Wrapper)

    await act(async () => {
      resolveStopU1?.()
      await Promise.resolve()
    })
  })

  it('keeps focus on the node after Escape when opened by click, keyboard Enter, or after Stop-confirm', async () => {
    const view = render(
      <BotOrchestrationCanvas
        bot={BOT}
        graph={CHAT_TREE_FIXTURE_GRAPH}
        chats={CHAT_TREE_FIXTURE_CHATS}
        now={FIXED_NOW}
      />
    )
    const u1Id = dispatchNodeId('u1')
    const u1Wrapper = view.container.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${u1Id}"]`
    )
    expect(u1Wrapper).not.toBeNull()
    if (!u1Wrapper) {
      return
    }

    clickNode(view.container, u1Id)
    u1Wrapper.focus()
    fireEvent.keyDown(u1Wrapper, { key: 'Escape' })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(view.container.querySelector('.orchestration-drawer-host')).toBeNull()
    expect(document.activeElement).toBe(u1Wrapper)

    u1Wrapper.focus()
    fireEvent.keyDown(u1Wrapper, { key: 'Enter' })
    expect(view.container.querySelector('.orchestration-drawer-host')).not.toBeNull()
    fireEvent.keyDown(u1Wrapper, { key: 'Escape' })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(view.container.querySelector('.orchestration-drawer-host')).toBeNull()
    expect(document.activeElement).toBe(u1Wrapper)

    u1Wrapper.focus()
    fireEvent.keyDown(u1Wrapper, { key: 'Enter' })
    fireEvent.click(view.getByRole('button', { name: 'Stop' }))
    fireEvent.click(view.getByRole('button', { name: 'Stop' }))
    expect(document.activeElement).toBe(u1Wrapper)
    fireEvent.keyDown(u1Wrapper, { key: 'Escape' })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(view.container.querySelector('.orchestration-drawer-host')).toBeNull()
    expect(document.activeElement).toBe(u1Wrapper)
  })

  it('keeps focus off document.body when a worker settles while stop confirmation is open', async () => {
    const view = render(
      <BotOrchestrationCanvas
        bot={BOT}
        graph={CHAT_TREE_FIXTURE_GRAPH}
        chats={CHAT_TREE_FIXTURE_CHATS}
        now={FIXED_NOW}
      />
    )
    const u1Id = dispatchNodeId('u1')
    clickNode(view.container, u1Id)
    const stopBtn = view.getByRole('button', { name: 'Stop' })
    fireEvent.click(stopBtn)
    const cancelBtn = view.getByRole('button', { name: 'Cancel' })
    cancelBtn.focus()
    expect(document.activeElement).toBe(cancelBtn)

    const settledChats = CHAT_TREE_FIXTURE_CHATS.map((chat) =>
      chat.chatId === 'c3'
        ? {
            ...chat,
            running: chat.running.filter((worker) => worker.dispatchId !== 'u1'),
            finished: [
              ...chat.finished,
              ...chat.running
                .filter((worker) => worker.dispatchId === 'u1')
                .map((worker) => ({ ...worker, state: 'done' as const, settledAt: FIXED_NOW }))
            ]
          }
        : chat
    )
    const settledGraph = buildBotChatTreeOrchestrationGraph(CHAT_TREE_BOT, settledChats)
    view.rerender(
      <BotOrchestrationCanvas bot={BOT} graph={settledGraph} chats={settledChats} now={FIXED_NOW} />
    )
    await act(async () => {
      await Promise.resolve()
    })

    const u1Wrapper = view.container.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${u1Id}"]`
    )
    expect(document.activeElement).toBe(u1Wrapper)
  })

  it.each([
    { label: '1100', paneWidth: 1098, paneHeight: 716, dispatchId: 'u2' },
    { label: '768', paneWidth: 766, paneHeight: 716, dispatchId: 'u1' }
  ])(
    'pans the selected node clear of the drawer on the very first click at $label width',
    async ({ paneWidth, paneHeight, dispatchId }) => {
      resizeOrchestrationTestPane(paneWidth, paneHeight)
      const view = render(
        <BotOrchestrationCanvas
          bot={BOT}
          graph={CHAT_TREE_FIXTURE_GRAPH}
          chats={CHAT_TREE_FIXTURE_CHATS}
          now={FIXED_NOW}
        />
      )
      const nodeId = dispatchNodeId(dispatchId)
      const layout = layoutOrchestrationGraph(CHAT_TREE_FIXTURE_GRAPH, {
        collapsedIds: getDefaultCollapsedNodeIds(CHAT_TREE_FIXTURE_GRAPH),
        botSubCounts: new Map([[botNodeId(CHAT_TREE_BOT.id), 3]])
      })
      const box = layout.positions.get(nodeId)
      expect(box).toBeDefined()
      if (!box) {
        return
      }

      setViewportSpy.mockClear()
      clickNode(view.container, nodeId)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })

      expect(view.container.querySelector('.orchestration-drawer-host')).not.toBeNull()
      const target = readViewportArg(setViewportSpy.mock.lastCall?.[0])
      expect(target).toBeDefined()
      if (!target) {
        return
      }
      const boxRightOnScreen = (box.x + box.width) * target.zoom + target.x
      expect(boxRightOnScreen).toBeLessThanOrEqual(paneWidth - ORCHESTRATION_DRAWER_WIDTH)
    }
  )

  it('returns focus to the focusable pane instead of document.body when 768 Close unrenders the selected node', async () => {
    resizeOrchestrationTestPane(766, 716)
    const view = render(
      <BotOrchestrationCanvas
        bot={BOT}
        graph={CHAT_TREE_FIXTURE_GRAPH}
        chats={CHAT_TREE_FIXTURE_CHATS}
        now={FIXED_NOW}
      />
    )
    const pane = view.container.querySelector<HTMLElement>('[data-orchestration-pane]')
    expect(pane?.getAttribute('tabindex')).toBe('-1')
    const u1Id = dispatchNodeId('u1')

    clickNode(view.container, u1Id)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const openTarget = readViewportArg(setViewportSpy.mock.lastCall?.[0])
    expect(openTarget).toBeDefined()
    if (!openTarget) {
      return
    }
    getViewportSpy.mockReturnValue(openTarget)

    setViewportSpy.mockImplementation(async () => {
      view.container.querySelector(`.react-flow__node[data-id="${u1Id}"]`)?.remove()
      return true
    })

    const closeButton = view.getByRole('button', { name: 'Close' })
    closeButton.focus()
    fireEvent.click(closeButton)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(view.container.querySelector('.orchestration-drawer-host')).toBeNull()
    expect(document.activeElement).toBe(pane)
    expect(document.activeElement).not.toBe(document.body)
  })
})
