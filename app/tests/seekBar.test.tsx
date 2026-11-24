import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Slider } from '@thewrong/ui'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
import { SeekBar } from '@/features/editor/SeekBar'

let harness: HookHarness | undefined
let listeners: Map<string, Set<() => void>>
const fireWindow = (name: string) => { for (const handler of [...(listeners.get(name) ?? [])]) handler() }
const count = (name: string) => listeners.get(name)?.size ?? 0
const total = () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0)
let position = 0
let duration = 100
const onBegin = vi.fn()
const onMove = vi.fn((time: number) => { position = time })
const onEnd = vi.fn()

function slider(): Element {
  const found = findElement(harness!.tree, (item) => item.type === Slider)
  if (!found) throw new Error('탐색 바가 없습니다.')
  return found
}
function call(name: string, value?: unknown): void { (slider().props[name] as (value?: unknown) => void)(value) }
const key = (name: string, shiftKey = false) => ({ key: name, shiftKey, preventDefault: vi.fn() })
async function mount(): Promise<void> {
  harness = new HookHarness(() => SeekBar({ position, duration, onBegin, onMove, onEnd }))
  await harness.flush()
}
async function rerender(): Promise<void> { harness!.rerender(); await harness!.flush() }

beforeEach(() => {
  position = 0; duration = 100; listeners = new Map()
  onBegin.mockClear(); onMove.mockClear(); onEnd.mockClear()
  vi.stubGlobal('window', { addEventListener: (name: string, handler: () => void) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)!.add(handler) }, removeEventListener: (name: string, handler: () => void) => { listeners.get(name)?.delete(handler) } })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

describe('탐색 바', () => {
  it('접근성 이름과 읽기 값, 곡 전체 범위를 가진다', async () => {
    position = 65.5; await mount()
    expect(slider().props['aria-label']).toBe('재생 위치')
    expect(slider().props.min).toBe(0); expect(slider().props.max).toBe(100); expect(slider().props.value).toBe(65.5)
    expect((slider().props.formatValue as (value: number) => string)(65.5)).toBe('1:05.50 / 1:40.00')
    expect(slider().props.disabled).toBe(false)
  })
  it('길이가 0이면 꺼지고 조작해도 아무것도 부르지 않는다', async () => {
    duration = 0; await mount()
    expect(slider().props.disabled).toBe(true)
    call('onPointerDown'); call('onValueChange', 3); call('onKeyDown', key('ArrowRight'))
    expect(onBegin).not.toHaveBeenCalled(); expect(onMove).not.toHaveBeenCalled(); expect(onEnd).not.toHaveBeenCalled()
  })
  it('끌기는 누를 때 시작하고 값이 바뀔 때 옮기며 창 밖에서 놓아도 끝낸다', async () => {
    await mount()
    call('onPointerDown')
    expect(onBegin).toHaveBeenCalledOnce()
    expect(count('pointerup')).toBe(1); expect(count('pointercancel')).toBe(1)
    call('onValueChange', 30); await rerender()
    call('onValueChange', 42); await rerender()
    expect(onMove.mock.calls.map(([time]) => time)).toEqual([30, 42])
    expect(onEnd).not.toHaveBeenCalled()
    fireWindow('pointerup')
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(42)
    expect(total()).toBe(0)
  })
  it('창이 포커스를 잃으면 끝내고, 놓기를 놓친 끌기는 다음 누르기 전에 끝낸다', async () => {
    await mount()
    call('onPointerDown'); call('onValueChange', 20)
    expect(count('blur')).toBe(1)
    fireWindow('blur')
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(20); expect(total()).toBe(0)
    // 놓기를 받지 못한 채 다시 누르면 앞선 끌기를 끝내고 새로 시작한다.
    call('onPointerDown'); call('onValueChange', 30); await rerender()
    call('onPointerDown')
    expect(onEnd).toHaveBeenLastCalledWith(30); expect(onBegin).toHaveBeenCalledTimes(3)
    expect(count('pointerup')).toBe(1); expect(count('pointercancel')).toBe(1); expect(count('blur')).toBe(1)
  })
  it('탭(누르고 바로 놓기)도 그 위치로 옮긴다', async () => {
    await mount()
    call('onPointerDown'); call('onValueChange', 77)
    fireWindow('pointercancel')
    expect(onBegin).toHaveBeenCalledOnce(); expect(onEnd).toHaveBeenCalledExactlyOnceWith(77)
  })
  it('키보드 ←/→ 5초, Shift 1초, Home/End 처음·끝으로 옮기고 키를 놓을 때 끝낸다', async () => {
    position = 50; await mount()
    const right = key('ArrowRight')
    call('onKeyDown', right); await rerender()
    expect(right.preventDefault).toHaveBeenCalled()
    expect(onBegin).toHaveBeenCalledOnce(); expect(onMove).toHaveBeenLastCalledWith(55)
    // 누르고 있는 동안(자동 반복)은 시작을 다시 부르지 않는다.
    call('onKeyDown', right); await rerender()
    expect(onBegin).toHaveBeenCalledOnce(); expect(onMove).toHaveBeenLastCalledWith(60)
    call('onKeyUp', key('ArrowRight'))
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(60)
    call('onKeyDown', key('ArrowLeft', true)); call('onKeyUp', key('ArrowLeft')); await rerender()
    expect(onEnd).toHaveBeenLastCalledWith(59)
    call('onKeyDown', key('End')); call('onKeyUp', key('End')); await rerender()
    expect(onEnd).toHaveBeenLastCalledWith(100)
    call('onKeyDown', key('ArrowRight')); call('onKeyUp', key('ArrowRight')); await rerender()
    expect(onEnd).toHaveBeenLastCalledWith(100)
    call('onKeyDown', key('Home')); call('onBlur'); await rerender()
    expect(onEnd).toHaveBeenLastCalledWith(0)
    expect(onBegin).toHaveBeenCalledTimes(5); expect(onEnd).toHaveBeenCalledTimes(5)
  })
  it('다른 키는 막지 않는다', async () => {
    await mount()
    const tab = key('Tab')
    call('onKeyDown', tab)
    expect(tab.preventDefault).not.toHaveBeenCalled(); expect(onBegin).not.toHaveBeenCalled()
  })
})
