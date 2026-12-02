import { defineFixture } from '../../../component-fixtures/component-fixture'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import type { Bot } from '../../../../../shared/bot-types'
import { BotOrchestrationCanvas } from './BotOrchestrationCanvas'
import { FIXED_NOW } from './orchestration-canvas-fixtures'
import {
  CHAT_TREE_BOT,
  CHAT_TREE_FIXTURE_CHATS,
  CHAT_TREE_FIXTURE_GRAPH
} from './orchestration-bot-chat-tree-fixtures'

const BOT: Bot = {
  ...fixtureCos,
  id: CHAT_TREE_BOT.id,
  name: CHAT_TREE_BOT.name,
  agent: CHAT_TREE_BOT.agent
}

const SETTLE_MS = 320

function renderCanvas(): React.JSX.Element {
  return (
    <div className="flex h-[760px] w-full flex-col bg-background">
      <BotOrchestrationCanvas
        bot={BOT}
        graph={CHAT_TREE_FIXTURE_GRAPH}
        chats={CHAT_TREE_FIXTURE_CHATS}
        now={FIXED_NOW}
      />
    </div>
  )
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForFlow(frame: HTMLElement): Promise<void> {
  for (let attempt = 0; attempt < 30 && !frame.querySelector('.react-flow__edge path'); attempt++) {
    await wait(40)
  }
  await wait(SETTLE_MS)
}

async function waitForDrawer(frame: HTMLElement): Promise<HTMLElement> {
  for (let attempt = 0; attempt < 30; attempt++) {
    const drawer = frame.querySelector<HTMLElement>('.orchestration-drawer')
    if (drawer) {
      await wait(SETTLE_MS)
      return drawer
    }
    await wait(40)
  }
  throw new Error('The node drawer did not open')
}

async function selectNode(frame: HTMLElement, nodeId: string): Promise<HTMLElement> {
  await waitForFlow(frame)
  const selector = `[data-node-id="${CSS.escape(nodeId)}"] .orchestration-node-box`
  frame.querySelector<HTMLElement>(selector)?.click()
  return waitForDrawer(frame)
}

export const drawerDefault = defineFixture({
  width: 1100,
  render: renderCanvas,
  interact: waitForFlow
})

export const drawerWorker = defineFixture({
  width: 1100,
  render: renderCanvas,
  interact: async (frame) => {
    await selectNode(frame, 'dispatch:u1')
  }
})

export const drawerAskingWorker = defineFixture({
  width: 1100,
  render: renderCanvas,
  interact: async (frame) => {
    await selectNode(frame, 'dispatch:u2')
  }
})

export const drawerChat = defineFixture({
  width: 1100,
  render: renderCanvas,
  interact: async (frame) => {
    await selectNode(frame, 'chat:c3')
  }
})

export const drawerStopConfirm = defineFixture({
  width: 1100,
  render: renderCanvas,
  interact: async (frame) => {
    const drawer = await selectNode(frame, 'dispatch:u1')
    drawer.querySelector<HTMLButtonElement>('[data-variant="ghost-destructive"]')?.click()
    await wait(120)
  }
})

export const drawerNarrowPanel = defineFixture({
  width: 340,
  render: renderCanvas,
  interact: async (frame) => {
    await selectNode(frame, 'dispatch:u1')
  }
})
