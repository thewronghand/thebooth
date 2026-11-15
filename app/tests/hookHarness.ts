import type { ReactElement, ReactNode } from 'react'

type Cleanup = void | (() => void)
type Slot = { value?: unknown; deps?: readonly unknown[]; cleanup?: Cleanup }
let current: HookHarness | undefined
function setCurrent(value: HookHarness | undefined): void { current = value }

function sameDeps(a: readonly unknown[] | undefined, b: readonly unknown[] | undefined): boolean {
  return a !== undefined && b !== undefined && a.length === b.length && a.every((value, index) => Object.is(value, b[index]))
}

export class HookHarness {
  private slots: Slot[] = []
  private index = 0
  private effects: (() => void)[] = []
  private dirty = true
  private mounted = true
  tree: ReactNode = null

  constructor(private readonly render: () => ReactNode) {}

  slot(): Slot {
    const index = this.index++
    return this.slots[index] ?? (this.slots[index] = {})
  }

  changed(): void { if (this.mounted) this.dirty = true }
  schedule(effect: () => void): void { this.effects.push(effect) }

  async flush(): Promise<void> {
    for (let iteration = 0; iteration < 25; iteration += 1) {
      if (this.dirty) {
        this.dirty = false
        this.index = 0
        setCurrent(this)
        try { this.tree = this.render() } finally { setCurrent(undefined) }
        const effects = this.effects.splice(0)
        for (const effect of effects) effect()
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
    for (const slot of this.slots) if (typeof slot.cleanup === 'function') slot.cleanup()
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

export function useEffect(effect: () => Cleanup, deps?: readonly unknown[]): void {
  const owner = harness()
  const slot = owner.slot()
  if (sameDeps(slot.deps, deps)) return
  slot.deps = deps
  owner.schedule(() => {
    if (typeof slot.cleanup === 'function') slot.cleanup()
    slot.cleanup = effect()
  })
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
    const child = findElement(element.props.children as ReactNode, predicate)
    if (child) return child
    // Tabs처럼 items[].content로 자식을 받는 컴포넌트도 안까지 찾는다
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

export function selectTab(node: ReactNode, value: 'make' | 'lyrics'): void {
  const tabs = findElement(node, (element) => element.props['aria-label'] === '곡 상세' && Array.isArray(element.props.items))
  if (!tabs || typeof tabs.props.onValueChange !== 'function') throw new Error('곡 상세 탭이 없습니다.')
  ;(tabs.props.onValueChange as (value: 'make' | 'lyrics') => void)(value)
}
