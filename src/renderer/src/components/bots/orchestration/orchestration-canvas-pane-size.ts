import { useCallback, useRef, useState } from 'react'

export type OrchestrationCanvasPaneSize = { width: number; height: number }

function measurePane(pane: HTMLElement): OrchestrationCanvasPaneSize | null {
  const width = pane.clientWidth
  const height = pane.clientHeight
  return width > 0 && height > 0 ? { width, height } : null
}

export function useOrchestrationPaneSize(): {
  paneRef: (element: HTMLDivElement | null) => void
  paneElement: () => HTMLDivElement | null
  paneSize: OrchestrationCanvasPaneSize | null
} {
  const elementRef = useRef<HTMLDivElement | null>(null)
  const observerRef = useRef<ResizeObserver | null>(null)
  const [paneSize, setPaneSize] = useState<OrchestrationCanvasPaneSize | null>(null)

  const paneRef = useCallback((element: HTMLDivElement | null): void => {
    elementRef.current = element
    observerRef.current?.disconnect()
    observerRef.current = null
    if (!element) {
      return
    }
    const measured = measurePane(element)
    if (measured) {
      setPaneSize(measured)
      return
    }
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(() => {
      const later = measurePane(element)
      if (later) {
        observer.disconnect()
        observerRef.current = null
        setPaneSize(later)
      }
    })
    observer.observe(element)
    observerRef.current = observer
  }, [])

  const paneElement = useCallback(() => elementRef.current, [])
  return { paneRef, paneElement, paneSize }
}
