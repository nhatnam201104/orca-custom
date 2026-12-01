import { describe, expect, it } from 'vitest'
import {
  botNodeId,
  chatNodeId,
  dispatchNodeId,
  OWNER_NODE_ID,
  UNKNOWN_PARENT_NODE_ID,
  type OrchestrationGraph,
  type OrchestrationGraphNode
} from '../../../../../shared/bots/orchestration-graph-model'
import { V3_GRAPH } from './orchestration-canvas-fixtures'
import {
  buildChatPhaseRows,
  buildNodeDrawerModel,
  buildWorkerTimeline,
  collectAssignedByChain,
  type OrchestrationDrawerAttempt
} from './orchestration-node-drawer-model'

const T0 = 1_764_600_000_000 - 10 * 60_000

function v3Node(id: string): OrchestrationGraphNode {
  const node = V3_GRAPH.nodes.find((candidate) => candidate.id === id)
  if (!node) {
    throw new Error(`No node ${id}`)
  }
  return node
}

function attempt(overrides: Partial<OrchestrationDrawerAttempt> = {}): OrchestrationDrawerAttempt {
  return {
    relation: 'start',
    state: 'working',
    startedAt: T0,
    settledAt: null,
    lastActivityAt: T0 + 60_000,
    summary: null,
    ...overrides
  }
}

describe('collectAssignedByChain', () => {
  it('lists who assigned the node from the owner down to its parent', () => {
    expect(collectAssignedByChain(V3_GRAPH, v3Node(OWNER_NODE_ID)).map((node) => node.id)).toEqual(
      []
    )
    expect(
      collectAssignedByChain(V3_GRAPH, v3Node(botNodeId('lt'))).map((node) => node.id)
    ).toEqual([OWNER_NODE_ID])
    expect(
      collectAssignedByChain(V3_GRAPH, v3Node(chatNodeId('c3'))).map((node) => node.id)
    ).toEqual([OWNER_NODE_ID, botNodeId('uc')])
    expect(
      collectAssignedByChain(V3_GRAPH, v3Node(dispatchNodeId('r1'))).map((node) => node.id)
    ).toEqual([OWNER_NODE_ID, botNodeId('lt'), chatNodeId('c2'), dispatchNodeId('a1')])
    expect(collectAssignedByChain(V3_GRAPH, v3Node(dispatchNodeId('o1')))).toEqual([
      v3Node(OWNER_NODE_ID),
      v3Node(UNKNOWN_PARENT_NODE_ID)
    ])
  })

  it('stops at a parent the graph no longer lists and at a parent cycle', () => {
    const base = v3Node(dispatchNodeId('u2'))
    const lone: OrchestrationGraphNode = { ...base, id: 'dispatch:lone', parentId: 'dispatch:gone' }
    const first: OrchestrationGraphNode = { ...base, id: 'dispatch:a', parentId: 'dispatch:b' }
    const second: OrchestrationGraphNode = { ...base, id: 'dispatch:b', parentId: 'dispatch:a' }
    const graph: OrchestrationGraph = { edges: [], nodes: [lone, first, second] }

    expect(collectAssignedByChain(graph, lone)).toEqual([])
    expect(collectAssignedByChain(graph, first).map((node) => node.id)).toEqual(['dispatch:b'])
    expect(collectAssignedByChain(graph, second).map((node) => node.id)).toEqual(['dispatch:a'])
  })
})

describe('buildChatPhaseRows', () => {
  it("marks passed phases done, the approve gate as waiting, and counts each phase's workers", () => {
    expect(buildChatPhaseRows(V3_GRAPH, v3Node(chatNodeId('c1')))).toEqual([
      { phase: 'idea', state: 'done', workers: 0 },
      { phase: 'spec', state: 'done', workers: 2 },
      { phase: 'approve', state: 'gate', workers: 1 },
      { phase: 'code', state: 'todo', workers: 0 },
      { phase: 'review', state: 'todo', workers: 0 },
      { phase: 'rebase', state: 'todo', workers: 0 },
      { phase: 'pr', state: 'todo', workers: 0 }
    ])
  })

  it("marks the phase a running chat is in as current and a finished chat's last phase as done", () => {
    const running = buildChatPhaseRows(V3_GRAPH, v3Node(chatNodeId('c3')))
    const finished = buildChatPhaseRows(V3_GRAPH, v3Node(chatNodeId('c2')))

    expect(running?.map((row) => [row.phase, row.state, row.workers])).toEqual([
      ['idea', 'done', 0],
      ['spec', 'done', 0],
      ['approve', 'done', 0],
      ['code', 'cur', 3],
      ['review', 'todo', 0],
      ['rebase', 'todo', 0],
      ['pr', 'todo', 0]
    ])
    expect(finished?.map((row) => [row.phase, row.state, row.workers])).toEqual([
      ['idea', 'done', 0],
      ['spec', 'done', 0],
      ['approve', 'done', 0],
      ['code', 'done', 1],
      ['review', 'done', 2],
      ['rebase', 'done', 0],
      ['pr', 'done', 1]
    ])
  })

  it('answers nothing for a chat whose workers reported no phase', () => {
    const chat = v3Node(chatNodeId('c3'))
    const unphased: OrchestrationGraphNode = {
      ...chat,
      aggregates: { ...chat.aggregates, phaseIndex: null }
    }

    expect(buildChatPhaseRows(V3_GRAPH, unphased)).toBeNull()
  })
})

describe('buildWorkerTimeline', () => {
  it('dates a running attempt by its start and its last activity', () => {
    expect(buildWorkerTimeline([attempt()])).toEqual([
      { at: T0, event: 'started', attempt: 1, relation: 'start' },
      { at: T0 + 60_000, event: 'activity', attempt: 1 }
    ])
  })

  it('closes a settled attempt with its outcome and summary, and never dates an undated settle', () => {
    expect(
      buildWorkerTimeline([
        attempt({ state: 'completed', settledAt: T0 + 120_000, summary: '328 tests green' })
      ])
    ).toEqual([
      { at: T0, event: 'started', attempt: 1, relation: 'start' },
      {
        at: T0 + 120_000,
        event: 'settled',
        attempt: 1,
        outcome: 'completed',
        summary: '328 tests green'
      }
    ])
    expect(
      buildWorkerTimeline([
        attempt({ state: 'failed', settledAt: null }),
        attempt({ relation: 'retry', startedAt: T0 + 30_000 })
      ])
    ).toEqual([
      { at: T0, event: 'started', attempt: 1, relation: 'start' },
      { at: T0 + 30_000, event: 'started', attempt: 2, relation: 'retry' },
      { at: T0 + 60_000, event: 'activity', attempt: 2 }
    ])
  })

  it('orders a chain of attempts by time and numbers them root first', () => {
    const root = attempt({ state: 'failed', startedAt: T0, settledAt: T0 + 60_000 })
    const retry = attempt({
      relation: 'retry',
      startedAt: T0 + 90_000,
      lastActivityAt: T0 + 100_000
    })
    const followUp = attempt({
      relation: 'follow-up',
      state: 'stopped',
      startedAt: T0 + 200_000,
      settledAt: T0 + 260_000,
      lastActivityAt: T0 + 250_000
    })

    expect(buildWorkerTimeline([root, retry, followUp])).toEqual([
      { at: T0, event: 'started', attempt: 1, relation: 'start' },
      { at: T0 + 60_000, event: 'settled', attempt: 1, outcome: 'failed', summary: null },
      { at: T0 + 90_000, event: 'started', attempt: 2, relation: 'retry' },
      { at: T0 + 100_000, event: 'activity', attempt: 2 },
      { at: T0 + 200_000, event: 'started', attempt: 3, relation: 'follow-up' },
      { at: T0 + 260_000, event: 'settled', attempt: 3, outcome: 'stopped', summary: null }
    ])
    expect(buildWorkerTimeline([])).toBeNull()
  })
})

describe('buildNodeDrawerModel', () => {
  it('acts only on worker and reviewer nodes, and only when the host record allows it', () => {
    const worker = v3Node(dispatchNodeId('u2'))
    const acts = buildNodeDrawerModel({
      graph: V3_GRAPH,
      node: worker,
      canOpen: true,
      canMessage: true,
      canStop: true
    })
    expect(acts.actions).toEqual({ answer: true, open: true, message: true, stop: true })
    expect(acts.childCount).toBe(0)
    expect(acts.phaseRows).toBeNull()

    const settled = buildNodeDrawerModel({
      graph: V3_GRAPH,
      node: v3Node(dispatchNodeId('u3')),
      canOpen: true,
      canMessage: true,
      canStop: false
    })
    expect(settled.actions).toEqual({ answer: false, open: true, message: true, stop: false })

    const nothingToOpen = buildNodeDrawerModel({ graph: V3_GRAPH, node: worker })
    expect(nothingToOpen.actions).toEqual({
      answer: false,
      open: false,
      message: false,
      stop: false
    })

    for (const nodeId of [OWNER_NODE_ID, botNodeId('uc'), chatNodeId('c3')]) {
      expect(
        buildNodeDrawerModel({
          graph: V3_GRAPH,
          node: v3Node(nodeId),
          canOpen: true,
          canMessage: true,
          canStop: true
        }).actions
      ).toEqual({ answer: false, open: false, message: false, stop: false })
    }
  })

  it('counts direct children and carries the chain of attempts into the timeline', () => {
    const model = buildNodeDrawerModel({
      graph: V3_GRAPH,
      node: v3Node(dispatchNodeId('a1')),
      attempts: [
        attempt({ state: 'completed', settledAt: T0 + 30_000 }),
        attempt({ relation: 'follow-up', state: 'working', startedAt: T0 + 40_000 })
      ]
    })

    expect(model.childCount).toBe(3)
    expect(model.assignedBy.map((node) => node.id)).toEqual([
      OWNER_NODE_ID,
      botNodeId('lt'),
      chatNodeId('c2')
    ])
    expect(model.timeline?.map((entry) => entry.event)).toEqual([
      'started',
      'settled',
      'started',
      'activity'
    ])
    expect(
      buildNodeDrawerModel({ graph: V3_GRAPH, node: v3Node(chatNodeId('c1')) }).timeline
    ).toBeNull()
  })
})
