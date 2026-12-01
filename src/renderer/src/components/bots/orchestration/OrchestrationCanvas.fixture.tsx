import { defineFixture } from '../../../component-fixtures/component-fixture'
import { chatNodeId, dispatchNodeId } from '../../../../../shared/bots/orchestration-graph-model'
import { OrchestrationCanvas } from './OrchestrationCanvas'
import {
  FIXED_NOW,
  OVERVIEW_300_GRAPH,
  V3_BOT_SUBS,
  V3_BOT_SUBTITLES,
  V3_CHAT_NOTES,
  V3_GRAPH
} from './orchestration-canvas-fixtures'

async function waitForFlowReady(frame: HTMLElement): Promise<void> {
  for (let i = 0; i < 30; i += 1) {
    if (frame.querySelector('.react-flow__edge path')) {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  await new Promise((resolve) => setTimeout(resolve, 280))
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
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
})

export const v3AttentionFilter = defineFixture({
  width: 1100,
  render: () => renderV3Canvas(null),
  interact: async (frame) => {
    await waitForFlowReady(frame)
    frame.querySelector<HTMLButtonElement>('.orchestration-chip[data-filter="attention"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
})

export const v3ExpandedReview = defineFixture({
  width: 1100,
  render: () => renderV3Canvas(null),
  interact: async (frame) => {
    await waitForFlowReady(frame)
    const c2Selector = `[data-node-id="${CSS.escape(chatNodeId('c2'))}"] .orchestration-fold-btn`
    frame.querySelector<HTMLButtonElement>(c2Selector)?.click()
    await new Promise((resolve) => setTimeout(resolve, 220))
    frame.querySelector<HTMLButtonElement>('[data-viewport-action="fit"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 260))
  }
})

export const overview300Workers = defineFixture({
  width: 1100,
  render: () => (
    <div className="flex h-[760px] w-full flex-col bg-background">
      <OrchestrationCanvas graph={OVERVIEW_300_GRAPH} now={FIXED_NOW} />
    </div>
  ),
  interact: waitForFlowReady
})

export const v3Width768 = defineFixture({
  width: 768,
  render: () => renderV3Canvas(null),
  interact: waitForFlowReady
})

export const v3KeyboardFocus = defineFixture({
  width: 1100,
  render: () => renderV3Canvas(null),
  interact: async (frame) => {
    await waitForFlowReady(frame)
    const targetNode = frame.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${CSS.escape(chatNodeId('c1'))}"]`
    )
    if (targetNode) {
      targetNode.focus()
      targetNode.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    }
    await new Promise((resolve) => setTimeout(resolve, 120))
  }
})
