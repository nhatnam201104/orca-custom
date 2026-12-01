import { Window } from 'happy-dom'

const MEASURED = 1400

export function installOrchestrationTestWindow(): Window {
  const domWindow = new Window({ url: 'http://localhost/' })
  const globals: Record<string, unknown> = {
    window: domWindow,
    document: domWindow.document,
    navigator: domWindow.navigator,
    location: domWindow.location,
    HTMLElement: domWindow.HTMLElement,
    SVGElement: domWindow.SVGElement,
    Element: domWindow.Element,
    Node: domWindow.Node,
    Event: domWindow.Event,
    MouseEvent: domWindow.MouseEvent,
    KeyboardEvent: domWindow.KeyboardEvent,
    CustomEvent: domWindow.CustomEvent,
    getComputedStyle: domWindow.getComputedStyle.bind(domWindow),
    requestAnimationFrame: (callback: FrameRequestCallback) =>
      setTimeout(() => callback(performance.now()), 0),
    cancelAnimationFrame: (handle: number) => clearTimeout(handle),
    ResizeObserver: class ResizeObserver {
      private readonly callback: ResizeObserverCallback
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback
      }
      observe(target: Element): void {
        this.callback(
          [
            {
              target,
              contentRect: {
                x: 0,
                y: 0,
                width: MEASURED,
                height: MEASURED,
                top: 0,
                right: MEASURED,
                bottom: MEASURED,
                left: 0,
                toJSON: () => ({})
              },
              borderBoxSize: [],
              contentBoxSize: [],
              devicePixelContentBoxSize: []
            }
          ],
          this
        )
      }
      unobserve(): void {}
      disconnect(): void {}
    },
    DOMMatrixReadOnly: class DOMMatrixReadOnly {
      m22 = 1
    }
  }
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
  for (const property of ['offsetWidth', 'offsetHeight', 'clientWidth', 'clientHeight']) {
    Object.defineProperty(domWindow.HTMLElement.prototype, property, {
      configurable: true,
      get() {
        return MEASURED
      }
    })
  }
  return domWindow
}
