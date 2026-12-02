import { useCallback, useMemo } from 'react'
import type { OrchestrationLayoutResult } from '../../../../../shared/bots/orchestration-graph-layout'
import type { OrchestrationViewportTarget } from './orchestration-canvas-viewport'
import { isNodeVisibleInViewport } from './orchestration-canvas-reveal-viewport'

export type OrchestrationDrawerControls = {
  close: () => void
  restoreFocus: () => void
}

export type SetSelectedNodeFn = (
  nodeId: string | null,
  onRevealSettled?: () => void
) => OrchestrationViewportTarget | null

export function scheduleViewportReveal(
  setViewport: (
    viewport: OrchestrationViewportTarget,
    options?: { duration?: number }
  ) => Promise<boolean> | void,
  target: OrchestrationViewportTarget | null,
  duration: number,
  onSettled?: () => void
): void {
  if (!target) {
    onSettled?.()
    return
  }
  requestAnimationFrame(() => {
    void Promise.resolve(setViewport(target, { duration })).then(() => {
      if (onSettled) {
        requestAnimationFrame(onSettled)
      }
    })
  })
}

function focusFlowNodeOrPane(pane: HTMLDivElement | null, nodeId: string | null): void {
  if (!pane) {
    return
  }
  if (nodeId !== null) {
    for (const nodeEl of pane.querySelectorAll<HTMLElement>('.react-flow__node')) {
      if (nodeEl.dataset.id === nodeId) {
        nodeEl.focus({ preventScroll: true })
        return
      }
    }
  }
  pane.focus({ preventScroll: true })
}

function refocusIfLost(paneElement: () => HTMLDivElement | null, targetId: string | null): void {
  const pane = paneElement()
  if (!pane || !pane.isConnected) {
    return
  }
  const active = document.activeElement
  if (!active || active === document.body) {
    focusFlowNodeOrPane(pane, targetId)
  }
}

function dispatchPaneKeyDown(
  event: React.KeyboardEvent<HTMLDivElement>,
  selectedNodeId: string | null,
  closeSelection: () => void,
  setSelectedId: SetSelectedNodeFn
): void {
  if (event.key === 'Escape' && selectedNodeId !== null) {
    event.preventDefault()
    event.stopPropagation()
    closeSelection()
    return
  }
  const target = event.target
  if (!(target instanceof HTMLElement) || !target.classList.contains('react-flow__node')) {
    return
  }
  if (event.key !== 'Enter' && event.key !== ' ') {
    return
  }
  const nodeId = target.dataset.id
  if (!nodeId || !target.classList.contains('react-flow__node-orchestrationNode')) {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  setSelectedId(nodeId)
}

export function useOrchestrationDrawerFocus({
  paneElement,
  layout,
  selectedNodeId,
  setSelectedId
}: {
  paneElement: () => HTMLDivElement | null
  layout: OrchestrationLayoutResult
  selectedNodeId: string | null
  setSelectedId: SetSelectedNodeFn
}): {
  drawerControls: OrchestrationDrawerControls
  drawerHostRef: (element: HTMLDivElement | null) => void
  handlePaneKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void
} {
  const closeSelection = useCallback((): void => {
    const targetId = selectedNodeId
    const pane = paneElement()
    const restoreTarget = setSelectedId(null, () => refocusIfLost(paneElement, targetId))
    const staysVisible =
      targetId !== null &&
      pane !== null &&
      (restoreTarget === null ||
        isNodeVisibleInViewport(
          layout,
          targetId,
          restoreTarget,
          pane.clientWidth,
          pane.clientHeight
        ))
    focusFlowNodeOrPane(pane, staysVisible ? targetId : null)
  }, [selectedNodeId, setSelectedId, paneElement, layout])

  const restoreFocus = useCallback((): void => {
    focusFlowNodeOrPane(paneElement(), selectedNodeId)
  }, [selectedNodeId, paneElement])

  const drawerControls = useMemo<OrchestrationDrawerControls>(
    () => ({ close: closeSelection, restoreFocus }),
    [closeSelection, restoreFocus]
  )

  const drawerHostRef = useCallback(
    (element: HTMLDivElement | null): void => {
      if (element === null) {
        queueMicrotask(() => refocusIfLost(paneElement, null))
      }
    },
    [paneElement]
  )

  const handlePaneKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>): void => {
      dispatchPaneKeyDown(event, selectedNodeId, closeSelection, setSelectedId)
    },
    [selectedNodeId, closeSelection, setSelectedId]
  )

  return { drawerControls, drawerHostRef, handlePaneKeyDown }
}
