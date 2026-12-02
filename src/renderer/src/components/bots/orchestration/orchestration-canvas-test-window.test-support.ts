import { Window } from 'happy-dom'

const measured = { width: 1400, height: 1400 }
const liveObservers = new Set<{ callback: ResizeObserverCallback; instance: ResizeObserver }>()

class FakeResizeObserver {
  private readonly entry: { callback: ResizeObserverCallback; instance: ResizeObserver }

  constructor(callback: ResizeObserverCallback) {
    this.entry = { callback, instance: this }
  }

  observe(target: Element): void {
    liveObservers.add(this.entry)
    this.entry.callback([contentRect(target)], this)
  }

  unobserve(): void {
    liveObservers.delete(this.entry)
  }

  disconnect(): void {
    liveObservers.delete(this.entry)
  }
}

function contentRect(target: Element): ResizeObserverEntry {
  const { width, height } = measured
  return {
    target,
    contentRect: {
      x: 0,
      y: 0,
      width,
      height,
      top: 0,
      right: width,
      bottom: height,
      left: 0,
      toJSON: () => ({})
    },
    borderBoxSize: [],
    contentBoxSize: [],
    devicePixelContentBoxSize: []
  }
}

function measureAs(elementClass: Window['HTMLElement']): void {
  for (const property of ['offsetWidth', 'offsetHeight', 'clientWidth', 'clientHeight']) {
    Object.defineProperty(elementClass.prototype, property, {
      configurable: true,
      get() {
        return property.endsWith('Width') ? measured.width : measured.height
      }
    })
  }
}

function stubGlobals(domWindow: Window): void {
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
    ResizeObserver: FakeResizeObserver,
    DOMMatrixReadOnly: class DOMMatrixReadOnly {
      m22 = 1
    }
  }
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
}

export function installOrchestrationTestWindow(): Window {
  const domWindow = new Window({ url: 'http://localhost/' })
  stubGlobals(domWindow)
  measureAs(domWindow.HTMLElement)
  return domWindow
}

export function resizeOrchestrationTestPane(width: number, height: number): void {
  measured.width = width
  measured.height = height
  for (const observer of Array.from(liveObservers)) {
    observer.callback([contentRect(document.documentElement)], observer.instance)
  }
}

export function resetOrchestrationTestPane(): void {
  measured.width = 1400
  measured.height = 1400
}

export function orchestrationTestObserverCount(): number {
  return liveObservers.size
}
