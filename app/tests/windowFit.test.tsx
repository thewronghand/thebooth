import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fitBeforeLayout, observeWindowFit } from '@/lib/windowFit'
import { syncWindowLayout } from '@/lib/projectFile'
import { attachTitleBar, viewHeight } from '@/lib/viewHeight'

const calls: string[] = []
const bridge = {
  fitWindow: vi.fn(async (layout: string, height: number) => { calls.push(`fit:${layout}:${height}`) }),
  setWindowLayout: vi.fn(async (layout: string) => { calls.push(`layout:${layout}`) })
}
const observers: { callback: () => void; disconnect: ReturnType<typeof vi.fn> }[] = []
const resizeListeners = new Set<() => void>()
const fakeWindow = {
  thebooth: bridge,
  devicePixelRatio: 2,
  addEventListener: vi.fn((type: string, listener: () => void) => { if (type === 'resize') resizeListeners.add(listener) }),
  removeEventListener: vi.fn((type: string, listener: () => void) => { if (type === 'resize') resizeListeners.delete(listener) })
}

function node(height: () => number): HTMLElement {
  return { getBoundingClientRect: () => ({ height: height() }) } as unknown as HTMLElement
}

beforeEach(() => {
  calls.length = 0
  observers.length = 0
  resizeListeners.clear()
  bridge.fitWindow.mockClear()
  fakeWindow.devicePixelRatio = 2
  vi.stubGlobal('window', fakeWindow)
  vi.stubGlobal('ResizeObserver', class {
    disconnect = vi.fn()
    constructor(callback: () => void) { observers.push({ callback, disconnect: this.disconnect }) }
    observe(): void {}
  })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('작은 창 높이 알리기', () => {
  it('내용 높이를 올림해 알리고, 같은 높이·같은 배율이면 다시 보내지 않으며, 배율이 바뀌면 같은 높이라도 다시 보낸다', () => {
    let height = 331.2
    const stop = observeWindowFit('folders', node(() => height))
    observers[0]!.callback()
    observers[0]!.callback()
    expect(bridge.fitWindow.mock.calls).toEqual([['folders', 332]])
    height = 400
    observers[0]!.callback()
    expect(bridge.fitWindow).toHaveBeenLastCalledWith('folders', 400)
    for (const listener of resizeListeners) listener()
    expect(bridge.fitWindow).toHaveBeenCalledTimes(2)
    fakeWindow.devicePixelRatio = 2.5
    for (const listener of resizeListeners) listener()
    expect(bridge.fitWindow).toHaveBeenCalledTimes(3)
    stop()
  })

  it('높이가 0이면(숨김) 보내지 않고, 떼면 관찰·리스너를 정리해 배치 전환 때 더 재지 않는다', async () => {
    let height = 0
    const stop = observeWindowFit('setup', node(() => height))
    observers[0]!.callback()
    expect(bridge.fitWindow).not.toHaveBeenCalled()
    height = 300
    stop()
    expect(observers[0]!.disconnect).toHaveBeenCalledOnce()
    expect(resizeListeners.size).toBe(0)
    await fitBeforeLayout('setup')
    expect(bridge.fitWindow).not.toHaveBeenCalled()
  })

  it('작은 창 배치로 바꿀 때는 지금 내용 높이를 배치보다 먼저 보낸다. 다른 배치는 높이를 보내지 않는다', async () => {
    const stop = observeWindowFit('folders', node(() => 377))
    await syncWindowLayout('folders')
    await syncWindowLayout('start')
    expect(calls).toEqual(['fit:folders:377', 'layout:folders', 'layout:start'])
    stop()
  })

  it('같은 배치에 새 노드가 붙은 뒤 예전 노드를 떼도 새 노드는 남는다', async () => {
    const stopOld = observeWindowFit('setup', node(() => 100))
    const stopNew = observeWindowFit('setup', node(() => 200))
    stopOld()
    await fitBeforeLayout('setup')
    expect(bridge.fitWindow).toHaveBeenLastCalledWith('setup', 200)
    stopNew()
  })

  it('제목 줄이 있으면 그 높이를 더해 알리고, 줄 높이만 바뀌어도 다시 알린다', () => {
    let bar = 32
    const detach = attachTitleBar(node(() => bar))
    const stop = observeWindowFit('setup', node(() => 300.4))
    for (const { callback } of observers) callback()
    expect(bridge.fitWindow.mock.calls).toEqual([['setup', 333]])
    expect(observers).toHaveLength(2)
    bar = 22
    observers.at(0)!.callback()
    expect(bridge.fitWindow).toHaveBeenLastCalledWith('setup', 323)
    vi.stubGlobal('window', { ...fakeWindow, innerHeight: 580 })
    expect(viewHeight()).toBe(558)
    stop()
    for (const { disconnect } of observers) expect(disconnect).toHaveBeenCalledOnce()
    detach()
    expect(viewHeight()).toBe(580)
  })
})
