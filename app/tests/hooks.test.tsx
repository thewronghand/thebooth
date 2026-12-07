import { afterEach, describe, expect, it, vi } from 'vitest'
import { HookHarness, useEffect, useLayoutEffect, useState } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
import { useAbortableEffect } from '@/hooks/useAbortableEffect'
import { useApplyEffect } from '@/hooks/useApplyEffect'
import { useEventListener } from '@/hooks/useEventListener'
import { useInterval } from '@/hooks/useInterval'
import { useLatestRef } from '@/hooks/useLatestRef'
import { useReleaseEffect } from '@/hooks/useReleaseEffect'
import { useUnmount } from '@/hooks/useUnmount'

let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined; vi.useRealTimers() })

async function mount(render: () => void): Promise<HookHarness> {
  harness = new HookHarness(() => { render(); return null })
  await harness.flush()
  return harness
}

describe('하네스', () => {
  it('렌더 중에 상태를 바꾸면 그 렌더를 버리고 다시 그려, 효과는 마지막 렌더 값으로 한 번만 실행한다', async () => {
    const seen: number[] = []
    let source = 1
    await mount(() => {
      const [copied, setCopied] = useState(0)
      if (copied !== source) setCopied(source)
      useAbortableEffect(() => { seen.push(copied) }, [copied])
    })
    expect(seen).toEqual([1])
    source = 2; harness!.rerender(); await harness!.flush()
    expect(seen).toEqual([1, 2])
  })

  it('React처럼 언마운트 때 layout 정리를 passive 정리보다 먼저 부른다', async () => {
    const calls: string[] = []
    const view = await mount(() => {
      useEffect(() => () => { calls.push('passive') }, [])
      useLayoutEffect(() => () => { calls.push('layout') }, [])
    })
    view.unmount(); harness = undefined
    expect(calls).toEqual(['layout', 'passive'])
  })

  it('앞에 선언한 passive effect도 같은 커밋에 layout에서 갱신된 useLatestRef 값을 본다', async () => {
    const seen: number[] = []
    let value = 1
    const view = await mount(() => {
      const [version, setVersion] = useState(0)
      if (version !== value) setVersion(value)
      useEffect(() => { seen.push(ref.current) }, [version])
      const ref = useLatestRef(value)
    })
    value = 2; view.rerender(); await view.flush()
    expect(seen).toEqual([1, 2])
  })
})

describe('hooks 래퍼', () => {
  it('useAbortableEffect: deps가 바뀔 때만 이전 signal을 abort하고 최신 task를 부르며, 언마운트 때 abort한다', async () => {
    const calls: string[] = []
    const signals: AbortSignal[] = []
    let key = 'a'
    let label = 'first'
    const view = await mount(() => useAbortableEffect((signal) => { calls.push(`${label}:${key}`); signals.push(signal) }, [key]))
    expect(calls).toEqual(['first:a'])
    label = 'second'; view.rerender(); await view.flush()
    expect(calls).toEqual(['first:a'])
    key = 'b'; view.rerender(); await view.flush()
    expect(calls).toEqual(['first:a', 'second:b'])
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false])
    view.unmount(); harness = undefined
    expect(signals.map((signal) => signal.aborted)).toEqual([true, true])
  })

  it('useAbortableEffect: 빈 deps는 마운트 때 한 번만 부른다', async () => {
    let calls = 0
    const view = await mount(() => useAbortableEffect(() => { calls += 1 }, []))
    view.rerender(); await view.flush()
    view.rerender(); await view.flush()
    expect(calls).toBe(1)
  })

  it('useApplyEffect: deps가 바뀔 때만 그 렌더의 apply를 부르고, 반환값을 정리로 쓰지 않는다', async () => {
    const calls: string[] = []
    let key = 'a'
    let label = 'first'
    const view = await mount(() => useApplyEffect(() => { calls.push(`${label}:${key}`); return () => { calls.push(`cleanup:${key}`) } }, [key]))
    expect(calls).toEqual(['first:a'])
    label = 'second'; view.rerender(); await view.flush()
    expect(calls).toEqual(['first:a'])
    key = 'b'; view.rerender(); await view.flush()
    expect(calls).toEqual(['first:a', 'second:b'])
    view.unmount(); harness = undefined
    expect(calls).toEqual(['first:a', 'second:b'])
  })

  it('useReleaseEffect·useUnmount: 처음에는 부르지 않고, key 변경·언마운트 때 최신 함수를 부른다', async () => {
    const calls: string[] = []
    let key = 1
    let label = 'first'
    const view = await mount(() => {
      useReleaseEffect(() => calls.push(`release:${label}`), [key])
      useUnmount(() => calls.push(`unmount:${label}`))
    })
    expect(calls).toEqual([])
    label = 'second'; key = 2; view.rerender(); await view.flush()
    expect(calls).toEqual(['release:second'])
    label = 'third'; view.rerender(); await view.flush()
    view.unmount(); harness = undefined
    expect(calls).toEqual(['release:second', 'release:third', 'unmount:third'])
  })

  it('useInterval: delay마다 최신 callback을 부르고 null이면 멈춘다', async () => {
    vi.useFakeTimers()
    const calls: number[] = []
    let delay: number | null = 100
    let value = 1
    const view = await mount(() => useInterval(() => calls.push(value), delay))
    vi.advanceTimersByTime(100)
    value = 2; view.rerender(); await view.flush()
    vi.advanceTimersByTime(100)
    delay = null; view.rerender(); await view.flush()
    vi.advanceTimersByTime(300)
    expect(calls).toEqual([1, 2])
  })

  it('useEventListener: 최신 핸들러로 받고 target이 null이거나 사라지면 뗀다', async () => {
    const target = new EventTarget()
    const calls: string[] = []
    let current: EventTarget | null = target
    let label = 'a'
    const view = await mount(() => useEventListener(current, 'ping', () => calls.push(label)))
    target.dispatchEvent(new Event('ping'))
    label = 'b'; view.rerender(); await view.flush()
    target.dispatchEvent(new Event('ping'))
    current = null; view.rerender(); await view.flush()
    target.dispatchEvent(new Event('ping'))
    expect(calls).toEqual(['a', 'b'])
  })

  it('useLatestRef: 커밋 뒤 최신 값을 가리킨다', async () => {
    let value = 1
    let ref: { readonly current: number } | undefined
    const view = await mount(() => { ref = useLatestRef(value) })
    value = 2; view.rerender(); await view.flush()
    expect(ref?.current).toBe(2)
  })
})
