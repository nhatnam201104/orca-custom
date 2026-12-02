import { useCallback, useRef, useState } from 'react'

export type OrchestrationCanvasPaneSize = { width: number; height: number }

function measurePane(pane: HTMLElement): OrchestrationCanvasPaneSize | null {
  const width = pane.clientWidth
  const height = pane.clientHeight
  return width > 0 && height > 0 ? { width, height } : null
}

function samePaneSize(
  current: OrchestrationCanvasPaneSize | null,
  next: OrchestrationCanvasPaneSize
): boolean {
  return current !== null && current.width === next.width && current.height === next.height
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
    const update = (): void => {
      const measured = measurePane(element)
      if (measured) {
        setPaneSize((current) => (samePaneSize(current, measured) ? current : measured))
      }
    }
    update()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(update)
    observer.observe(element)
    observerRef.current = observer
  }, [])

  const paneElement = useCallback(() => elementRef.current, [])
  return { paneRef, paneElement, paneSize }
}
