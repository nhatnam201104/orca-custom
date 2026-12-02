import { useCallback, useMemo } from 'react'

export type OrchestrationDrawerControls = {
  close: () => void
  restoreFocus: () => void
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

export function useOrchestrationDrawerFocus({
  paneElement,
  selectedNodeId,
  setSelectedId
}: {
  paneElement: () => HTMLDivElement | null
  selectedNodeId: string | null
  setSelectedId: (nodeId: string | null) => void
}): {
  drawerControls: OrchestrationDrawerControls
  drawerHostRef: (element: HTMLDivElement | null) => void
  handlePaneKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void
} {
  const closeSelection = useCallback((): void => {
    const targetId = selectedNodeId
    setSelectedId(null)
    focusFlowNodeOrPane(paneElement(), targetId)
  }, [selectedNodeId, setSelectedId, paneElement])

  const restoreFocus = useCallback((): void => {
    focusFlowNodeOrPane(paneElement(), selectedNodeId)
  }, [selectedNodeId, paneElement])

  const drawerControls = useMemo<OrchestrationDrawerControls>(
    () => ({ close: closeSelection, restoreFocus }),
    [closeSelection, restoreFocus]
  )

  const drawerHostRef = useCallback(
    (element: HTMLDivElement | null): void => {
      if (element !== null) {
        return
      }
      queueMicrotask(() => {
        const pane = paneElement()
        if (!pane || !pane.isConnected) {
          return
        }
        const active = document.activeElement
        if (!active || active === document.body) {
          pane.focus({ preventScroll: true })
        }
      })
    },
    [paneElement]
  )

  const handlePaneKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>): void => {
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
    },
    [selectedNodeId, closeSelection, setSelectedId]
  )

  return { drawerControls, drawerHostRef, handlePaneKeyDown }
}
