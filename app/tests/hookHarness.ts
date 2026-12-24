import type { ReactElement, ReactNode } from 'react'

type Cleanup = void | (() => void)
type Slot = { value?: unknown; deps?: readonly unknown[]; cleanup?: Cleanup; layout?: boolean }
type Effect = { destroy: () => void; create: () => void }
let current: HookHarness | undefined
function setCurrent(value: HookHarness | undefined): void { current = value }

function sameDeps(a: readonly unknown[] | undefined, b: readonly unknown[] | undefined): boolean {
  return a !== undefined && b !== undefined && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
}

export class HookHarness {
  private slots: Slot[] = []
  private index = 0
  private layoutEffects: Effect[] = []
  private passiveEffects: Effect[] = []
  private dirty = true
  private rendering = false
  private renderPhaseUpdate = false
  private mounted = true
  tree: ReactNode = null

  constructor(private readonly render: () => ReactNode) {}

  slot(): Slot {
    const index = this.index++
    return this.slots[index] ?? (this.slots[index] = {})
  }

  changed(): void {
    if (!this.mounted) return
    this.dirty = true
    if (this.rendering) this.renderPhaseUpdate = true
  }

  schedule(effect: Effect, layout: boolean): void { (layout ? this.layoutEffects : this.passiveEffects).push(effect) }

  private renderUntilStable(): void {
    for (let pass = 0; ; pass += 1) {
      if (pass >= 25) throw new Error('렌더 중 상태 변경이 멈추지 않습니다.')
      this.dirty = false
      this.renderPhaseUpdate = false
      this.layoutEffects = []
      this.passiveEffects = []
      this.index = 0
      this.rendering = true
      setCurrent(this)
      try { this.tree = this.render() } finally { setCurrent(undefined); this.rendering = false }
      if (!this.renderPhaseUpdate) return
    }
  }

  private commit(): void {
    for (const effects of [this.layoutEffects.splice(0), this.passiveEffects.splice(0)]) {
      for (const effect of effects) effect.destroy()
      for (const effect of effects) effect.create()
    }
  }

  async flush(): Promise<void> {
    for (let iteration = 0; iteration < 25; iteration += 1) {
      if (this.dirty) {
        this.renderUntilStable()
        this.commit()
      }
      await Promise.resolve()
      await Promise.resolve()
      if (!this.dirty) return
    }
    throw new Error('상태가 안정되지 않았습니다.')
  }

  rerender(): void { this.changed() }
  unmount(): void {
    this.mounted = false
    for (const layout of [true, false]) {
      for (const slot of this.slots) if (Boolean(slot.layout) === layout && typeof slot.cleanup === 'function') slot.cleanup()
    }
  }
}

function harness(): HookHarness {
  if (!current) throw new Error('렌더링 중이 아닙니다.')
  return current
}

export function useState<S>(initial: S | (() => S)): [S, (next: S | ((previous: S) => S)) => void] {
  const owner = harness()
  const slot = owner.slot()
  if (!('value' in slot)) slot.value = typeof initial === 'function' ? (initial as () => S)() : initial
  const set = (next: S | ((previous: S) => S)) => {
    const previous = slot.value as S
    const value = typeof next === 'function' ? (next as (previous: S) => S)(previous) : next
    if (!Object.is(previous, value)) { slot.value = value; owner.changed() }
  }
  return [slot.value as S, set]
}

export function useRef<T>(initial: T): { current: T } {
  const slot = harness().slot()
  if (!('value' in slot)) slot.value = { current: initial }
  return slot.value as { current: T }
}

let nextId = 0
export function useId(): string {
  const slot = harness().slot()
  if (!('value' in slot)) slot.value = `harness-id-${nextId++}`
  return slot.value as string
}

export function useCallback<T>(callback: T, deps: readonly unknown[]): T {
  const slot = harness().slot()
  if (!sameDeps(slot.deps, deps)) { slot.value = callback; slot.deps = deps }
  return slot.value as T
}

export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T {
  const slot = harness().slot()
  if (!sameDeps(slot.deps, deps)) { slot.value = factory(); slot.deps = deps }
  return slot.value as T
}

function scheduleEffect(effect: () => Cleanup, deps: readonly unknown[] | undefined, layout: boolean): void {
  const owner = harness()
  const slot = owner.slot()
  if (sameDeps(slot.deps, deps)) return
  owner.schedule({
    destroy: () => { if (typeof slot.cleanup === 'function') slot.cleanup(); slot.cleanup = undefined },
    create: () => { slot.deps = deps; slot.layout = layout; slot.cleanup = effect() }
  }, layout)
}

export function useEffect(effect: () => Cleanup, deps?: readonly unknown[]): void { scheduleEffect(effect, deps, false) }
export function useLayoutEffect(effect: () => Cleanup, deps?: readonly unknown[]): void { scheduleEffect(effect, deps, true) }
export function useImperativeHandle<T>(ref: { current: T | null } | ((value: T | null) => void) | null | undefined, create: () => T, deps?: readonly unknown[]): void {
  scheduleEffect(() => {
    if (!ref) return
    const value = create()
    if (typeof ref === 'function') { ref(value); return () => ref(null) }
    ref.current = value
    return () => { ref.current = null }
  }, deps, true)
}

export function useSyncExternalStore(subscribe: (listener: () => void) => () => void, getSnapshot: () => unknown): unknown {
  const [, setVersion] = useState(0)
  useEffect(() => subscribe(() => setVersion((version) => version + 1)), [subscribe])
  return getSnapshot()
}

export type Element = ReactElement<Record<string, unknown>>
export function findElement(node: ReactNode, predicate: (element: Element) => boolean): Element | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate)
      if (found) return found
    }
  } else if (typeof node === 'object' && node !== null && 'type' in node && 'props' in node) {
    const element = node as Element
    if (predicate(element)) return element
    const { children } = element.props
    const child = findElement((typeof children === 'function' && children.length === 0 ? children() : children) as ReactNode, predicate)
    if (child) return child
    if (Array.isArray(element.props.items)) {
      for (const item of element.props.items as unknown[]) {
        if (typeof item !== 'object' || item === null || !('content' in item)) continue
        const found = findElement(item.content as ReactNode, predicate)
        if (found) return found
      }
    }
  }
  return undefined
}
