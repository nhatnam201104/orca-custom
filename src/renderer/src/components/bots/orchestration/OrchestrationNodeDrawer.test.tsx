import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import {
  dispatchNodeId,
  type OrchestrationGraphNode
} from '../../../../../shared/bots/orchestration-graph-model'
import { FIXED_NOW, V3_GRAPH } from './orchestration-canvas-fixtures'
import { installOrchestrationTestWindow } from './orchestration-canvas-test-window.test-support'
import {
  buildNodeDrawerModel,
  type OrchestrationNodeDrawerModel
} from './orchestration-node-drawer-model'
import {
  OrchestrationNodeDrawer,
  type OrchestrationNodeDrawerProps
} from './OrchestrationNodeDrawer'

beforeAll(() => {
  installOrchestrationTestWindow()
})

afterEach(cleanup)

function v3Node(id: string): OrchestrationGraphNode {
  const node = V3_GRAPH.nodes.find((candidate) => candidate.id === id)
  if (!node) {
    throw new Error(`No node ${id}`)
  }
  return node
}

const RUNNING = v3Node(dispatchNodeId('u1'))
const FAILED = v3Node(dispatchNodeId('u3'))

function modelOf(
  node: OrchestrationGraphNode,
  overrides: { canStop?: boolean } = {}
): OrchestrationNodeDrawerModel {
  return buildNodeDrawerModel({
    graph: V3_GRAPH,
    node,
    canOpen: true,
    canMessage: true,
    canStop: overrides.canStop ?? true
  })
}

const stopWord = 'Stop'
const cancelWord = 'Cancel'
const confirmWord = `Stop ${RUNNING.label}?`

describe('OrchestrationNodeDrawer', () => {
  it('stops a worker only from a second click inside the drawer', () => {
    const onStop = vi.fn()
    const view = render(
      <OrchestrationNodeDrawer model={modelOf(RUNNING)} now={FIXED_NOW} onStop={onStop} />
    )

    fireEvent.click(view.getByRole('button', { name: stopWord }))
    expect(onStop).not.toHaveBeenCalled()
    expect(view.getByText(confirmWord)).toBeTruthy()

    fireEvent.click(view.getByRole('button', { name: stopWord }))
    expect(onStop).toHaveBeenCalledTimes(1)
    expect(view.queryByText(confirmWord)).toBeNull()
  })

  it('backs out of the stop step with Cancel or Escape and leaves Stop focused again', () => {
    const onStop = vi.fn()
    const view = render(
      <OrchestrationNodeDrawer model={modelOf(RUNNING)} now={FIXED_NOW} onStop={onStop} />
    )

    fireEvent.click(view.getByRole('button', { name: stopWord }))
    fireEvent.click(view.getByRole('button', { name: cancelWord }))
    expect(onStop).not.toHaveBeenCalled()
    expect(view.queryByText(confirmWord)).toBeNull()
    expect(document.activeElement).toBe(view.getByRole('button', { name: stopWord }))

    fireEvent.click(view.getByRole('button', { name: stopWord }))
    expect(view.getByText(confirmWord)).toBeTruthy()
    fireEvent.keyDown(view.getByText(confirmWord), { key: 'Escape' })
    expect(onStop).not.toHaveBeenCalled()
    expect(view.queryByText(confirmWord)).toBeNull()
    expect(document.activeElement).toBe(view.getByRole('button', { name: stopWord }))
  })

  it('drops a pending stop step when the drawer moves to another node', () => {
    const onStop = vi.fn()
    const props = { now: FIXED_NOW, onStop }
    const view = render(<OrchestrationNodeDrawer model={modelOf(RUNNING)} {...props} />)
    fireEvent.click(view.getByRole('button', { name: stopWord }))
    expect(view.getByText(confirmWord)).toBeTruthy()

    view.rerender(
      <OrchestrationNodeDrawer model={modelOf(FAILED, { canStop: false })} {...props} />
    )
    expect(view.queryByText(confirmWord)).toBeNull()
    expect(view.queryByRole('button', { name: stopWord })).toBeNull()

    view.rerender(<OrchestrationNodeDrawer model={modelOf(RUNNING)} {...props} />)
    expect(view.queryByText(confirmWord)).toBeNull()
    fireEvent.click(view.getByRole('button', { name: stopWord }))
    expect(onStop).not.toHaveBeenCalled()
  })

  it('keeps Stop from firing again while its request is out', () => {
    const onStop = vi.fn()
    const props: OrchestrationNodeDrawerProps = {
      model: modelOf(RUNNING),
      now: FIXED_NOW,
      onStop
    }
    const view = render(<OrchestrationNodeDrawer {...props} />)
    fireEvent.click(view.getByRole('button', { name: stopWord }))
    fireEvent.click(view.getByRole('button', { name: stopWord }))
    view.rerender(<OrchestrationNodeDrawer {...props} stopping />)

    const stop = view.getByRole('button', { name: stopWord })
    expect('disabled' in stop && stop.disabled).toBe(true)
    fireEvent.click(stop)
    expect(onStop).toHaveBeenCalledTimes(1)
  })

  it('shows chat waiting copy instead of the worker question banner for a chat with live needs-you', () => {
    const baseChat = V3_GRAPH.nodes.find((candidate) => candidate.kind === 'chat')
    expect(baseChat).toBeDefined()
    if (!baseChat) {
      return
    }
    const askingChat: OrchestrationGraphNode = {
      ...baseChat,
      status: 'asking',
      pendingQuestion: null
    }
    const view = render(
      <OrchestrationNodeDrawer
        model={buildNodeDrawerModel({ graph: V3_GRAPH, node: askingChat })}
        now={FIXED_NOW}
      />
    )

    expect(view.getByText('This chat is waiting for you')).toBeTruthy()
    expect(view.queryByText('This worker is waiting for your answer.')).toBeNull()
    expect(view.queryByText('?')).toBeNull()
  })

  it('stops Escape propagation when closing from drawer text and uses unique heading ids', () => {
    const onClose = vi.fn()
    const parentKeyDown = vi.fn()
    const view = render(
      <div onKeyDown={parentKeyDown}>
        <OrchestrationNodeDrawer model={modelOf(RUNNING)} now={FIXED_NOW} onClose={onClose} />
        <OrchestrationNodeDrawer model={modelOf(FAILED)} now={FIXED_NOW} />
      </div>
    )
    const drawers = view.container.querySelectorAll<HTMLElement>('.orchestration-drawer')
    expect(drawers).toHaveLength(2)
    const firstLabelId = drawers[0]?.getAttribute('aria-labelledby')
    const secondLabelId = drawers[1]?.getAttribute('aria-labelledby')
    expect(firstLabelId).toBeTruthy()
    expect(firstLabelId).not.toBe('orchestration-drawer-title')
    expect(firstLabelId).not.toBe(secondLabelId)
    expect(drawers[0]?.getAttribute('tabindex')).toBe('-1')

    const heading = drawers[0]?.querySelector('h3')
    expect(heading?.id).toBe(firstLabelId)
    if (heading) {
      fireEvent.keyDown(heading, { key: 'Escape' })
    }
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(parentKeyDown).not.toHaveBeenCalled()
  })
})
