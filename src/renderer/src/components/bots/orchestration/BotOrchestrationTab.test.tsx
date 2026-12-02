import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { botNodeId } from '../../../../../shared/bots/orchestration-graph-model'
import {
  getDefaultCollapsedNodeIds,
  layoutOrchestrationGraph
} from '../../../../../shared/bots/orchestration-graph-layout'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import type { BotChatTree } from '../use-bot-chat-tree'
import { BotOrchestrationTabBody } from './BotOrchestrationTab'
import { FIXED_NOW } from './orchestration-canvas-fixtures'
import {
  CHAT_TREE_BOT,
  CHAT_TREE_FIXTURE_CHATS,
  CHAT_TREE_FIXTURE_GRAPH
} from './orchestration-bot-chat-tree-fixtures'
import { computeInitialOrchestrationViewport } from './orchestration-canvas-viewport'
import { installOrchestrationTestWindow } from './orchestration-canvas-test-window.test-support'

beforeAll(() => {
  installOrchestrationTestWindow()
})

afterEach(cleanup)

const NOW = FIXED_NOW
const BOT = makeTestBot({
  id: CHAT_TREE_BOT.id,
  name: CHAT_TREE_BOT.name,
  agent: CHAT_TREE_BOT.agent
})
const BOT_SUBS = new Map([[botNodeId(CHAT_TREE_BOT.id), 3]])

function tree(overrides: Partial<BotChatTree>): BotChatTree {
  return {
    chats: [],
    workspaceChats: {},
    loadMore: () => {},
    state: 'loading',
    refreshFailed: false,
    landed: false,
    changeUnread: false,
    retry: () => {},
    ...overrides
  }
}

function flowTransform(view: ReturnType<typeof render>): { x: number; zoom: number } {
  const transform =
    view.container.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? ''
  const match = /translate\(([-\d.e]+)px,\s*([-\d.e]+)px\)\s*scale\(([-\d.e]+)\)/.exec(transform)
  if (!match) {
    throw new Error(`No viewport transform in "${transform}"`)
  }
  return { x: Number(match[1]), zoom: Number(match[3]) }
}

describe('BotOrchestrationTabBody', () => {
  it('holds the canvas back until the first read lands, then frames the tree that read brought', () => {
    const view = render(
      <BotOrchestrationTabBody bot={BOT} tree={tree({ state: 'loading' })} now={NOW} />
    )
    expect(view.container.querySelector('[data-orchestration-pane]')).toBeNull()
    expect(view.getByRole('status').textContent).toContain('Loading chats')

    view.rerender(
      <BotOrchestrationTabBody
        bot={BOT}
        tree={tree({ state: 'ready', chats: CHAT_TREE_FIXTURE_CHATS })}
        now={NOW}
      />
    )

    const pane = view.container.querySelector('[data-orchestration-pane]')
    expect(pane).not.toBeNull()
    expect(pane?.querySelector('.react-flow__node[data-id="owner"]')).not.toBeNull()
    const layout = layoutOrchestrationGraph(CHAT_TREE_FIXTURE_GRAPH, {
      collapsedIds: getDefaultCollapsedNodeIds(CHAT_TREE_FIXTURE_GRAPH),
      botSubCounts: BOT_SUBS
    })
    const framed = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: BOT_SUBS,
      paneWidth: 1400,
      paneHeight: 1400
    })
    expect(framed).not.toBeNull()
    expect(flowTransform(view).x).toBeCloseTo(framed?.x ?? Number.NaN, 5)
    expect(flowTransform(view).zoom).toBeCloseTo(framed?.zoom ?? Number.NaN, 5)
  })

  it('says the tree could not be read and offers the retry, without mounting the canvas', () => {
    const retry = vi.fn()
    const view = render(
      <BotOrchestrationTabBody bot={BOT} tree={tree({ state: 'failed', retry })} now={NOW} />
    )

    expect(view.container.querySelector('[data-orchestration-pane]')).toBeNull()
    expect(view.getByText("Couldn't read this bot's chats.")).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('keeps the last good read on the canvas while a refresh fails', () => {
    const view = render(
      <BotOrchestrationTabBody
        bot={BOT}
        tree={tree({ state: 'failed', chats: CHAT_TREE_FIXTURE_CHATS })}
        now={NOW}
      />
    )

    expect(view.container.querySelector('[data-orchestration-pane]')).not.toBeNull()
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('remounts the canvas and resets viewport when switching to another cached bot', () => {
    const otherBot = makeTestBot({ id: 'bot-other', name: 'Other Bot', agent: 'claude' })
    const view = render(
      <BotOrchestrationTabBody
        bot={BOT}
        tree={tree({ state: 'ready', chats: CHAT_TREE_FIXTURE_CHATS })}
        now={NOW}
      />
    )
    const firstPane = view.container.querySelector('[data-orchestration-pane]')
    expect(firstPane).not.toBeNull()

    view.rerender(
      <BotOrchestrationTabBody
        bot={otherBot}
        tree={tree({ state: 'ready', chats: [] })}
        now={NOW}
      />
    )
    const secondPane = view.container.querySelector('[data-orchestration-pane]')
    expect(secondPane).not.toBeNull()
    expect(secondPane).not.toBe(firstPane)
  })

  it('computes a fresh initial viewport when a ready empty bot receives its first chat without remounting on later updates', () => {
    const view = render(
      <BotOrchestrationTabBody bot={BOT} tree={tree({ state: 'ready', chats: [] })} now={NOW} />
    )
    const emptyPane = view.container.querySelector('[data-orchestration-pane]')
    expect(emptyPane).not.toBeNull()

    view.rerender(
      <BotOrchestrationTabBody
        bot={BOT}
        tree={tree({ state: 'ready', chats: CHAT_TREE_FIXTURE_CHATS })}
        now={NOW}
      />
    )
    const graphPane = view.container.querySelector('[data-orchestration-pane]')
    expect(graphPane).not.toBeNull()
    expect(graphPane).not.toBe(emptyPane)

    const layout = layoutOrchestrationGraph(CHAT_TREE_FIXTURE_GRAPH, {
      collapsedIds: getDefaultCollapsedNodeIds(CHAT_TREE_FIXTURE_GRAPH),
      botSubCounts: BOT_SUBS
    })
    const framed = computeInitialOrchestrationViewport({
      layout,
      botSubCounts: BOT_SUBS,
      paneWidth: 1400,
      paneHeight: 1400
    })
    expect(framed).not.toBeNull()
    expect(flowTransform(view).x).toBeCloseTo(framed?.x ?? Number.NaN, 5)
    expect(flowTransform(view).zoom).toBeCloseTo(framed?.zoom ?? Number.NaN, 5)

    view.rerender(
      <BotOrchestrationTabBody
        bot={BOT}
        tree={tree({ state: 'ready', chats: CHAT_TREE_FIXTURE_CHATS.slice(0, 2) })}
        now={NOW}
      />
    )
    expect(view.container.querySelector('[data-orchestration-pane]')).toBe(graphPane)
  })
})
