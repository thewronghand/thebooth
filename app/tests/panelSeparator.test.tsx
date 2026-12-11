import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Tooltip } from '@thewrong/ui'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
import { PanelSeparator } from '@/features/editor/PanelSeparator'

let harness: HookHarness | undefined
let orientation: 'vertical' | 'horizontal' = 'vertical'
const onPreview = vi.fn()
const onCommit = vi.fn()
const onReset = vi.fn()
const body = { style: { cursor: '', userSelect: '' } }

function root(): Element { return findElement(harness!.tree, (item) => item.props.role === 'separator')! }
function tip(): Element { return findElement(harness!.tree, (item) => item.type === Tooltip)! }
function fire(name: string, value?: object): void { (root().props[name] as (value?: object) => void)(value) }
const target = { setPointerCapture: vi.fn() }
const pointer = (x: number, y: number) => ({ pointerId: 4, button: 0, clientX: x, clientY: y, currentTarget: target, preventDefault: vi.fn() })
const key = (name: string, shiftKey = false) => ({ key: name, shiftKey, preventDefault: vi.fn() })
async function mount(value = 320): Promise<void> {
  harness = new HookHarness(() => PanelSeparator({ orientation, label: '인스펙터 폭 조절', value, min: 260, max: 560, onPreview, onCommit, onReset }))
  await harness.flush()
}

beforeEach(() => {
  vi.useFakeTimers(); orientation = 'vertical'; body.style.cursor = ''; body.style.userSelect = ''
  onPreview.mockClear(); onCommit.mockClear(); onReset.mockClear(); target.setPointerCapture.mockClear()
  vi.stubGlobal('window', { setTimeout, clearTimeout, requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(() => fn(0), 16), cancelAnimationFrame: clearTimeout })
  vi.stubGlobal('document', { body })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

describe('패널 경계', () => {
  it('separator 역할과 방향·이름·현재·최소·최대 값을 가지고 포커스할 수 있다', async () => {
    await mount(900)
    const props = root().props
    expect(props.role).toBe('separator'); expect(props.tabIndex).toBe(0)
    expect(props['aria-orientation']).toBe('vertical'); expect(props['aria-label']).toBe('인스펙터 폭 조절')
    expect(props['aria-valuenow']).toBe(560); expect(props['aria-valuemin']).toBe(260); expect(props['aria-valuemax']).toBe(560)
    expect(props.className).toContain('cursor-col-resize')
  })
  it('끄는 동안 프레임당 한 번만 미리 보여 주고 놓을 때만 저장값을 넘긴다', async () => {
    await mount()
    fire('onPointerDown', pointer(500, 0))
    expect(target.setPointerCapture).toHaveBeenCalledWith(4)
    expect(body.style.cursor).toBe('col-resize'); expect(body.style.userSelect).toBe('none')
    fire('onPointerMove', pointer(480, 0)); fire('onPointerMove', pointer(450, 0))
    expect(onPreview).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(16)
    expect(onPreview).toHaveBeenCalledExactlyOnceWith(370)
    fire('onPointerMove', pointer(100, 0)); await vi.advanceTimersByTimeAsync(16)
    expect(onPreview).toHaveBeenLastCalledWith(560)
    expect(onCommit).not.toHaveBeenCalled()
    fire('onPointerUp', pointer(100, 0))
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(560)
    expect(onPreview).toHaveBeenLastCalledWith(null)
    expect(body.style.cursor).toBe(''); expect(body.style.userSelect).toBe('')
  })
  it('끌지 않고 누르기만 하면 저장하지 않는다(창에 맞춰 줄인 값이 저장값을 덮지 않게)', async () => {
    await mount(900)
    fire('onPointerDown', pointer(500, 0)); fire('onPointerUp', pointer(500, 0))
    expect(onCommit).not.toHaveBeenCalled()
    expect(onPreview).toHaveBeenLastCalledWith(null)
    expect(body.style.cursor).toBe('')
  })
  it('최대에 묶인 값 쪽으로 끌거나 3px 미만으로 흔들리면 저장하지 않는다', async () => {
    await mount(900)
    fire('onPointerDown', pointer(500, 0)); fire('onPointerMove', pointer(300, 0)); fire('onPointerUp', pointer(300, 0))
    fire('onPointerDown', pointer(500, 0)); fire('onPointerMove', pointer(502, 0)); fire('onPointerUp', pointer(502, 0))
    expect(onCommit).not.toHaveBeenCalled()
    fire('onPointerDown', pointer(500, 0)); fire('onPointerMove', pointer(510, 0)); fire('onPointerUp', pointer(510, 0))
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(550)
  })
  it('캡처를 잃거나 취소돼도 끝내고 최소값을 지킨다', async () => {
    await mount()
    fire('onPointerDown', pointer(500, 0)); fire('onPointerMove', pointer(900, 0))
    fire('onLostPointerCapture', { pointerId: 4 })
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(260)
    fire('onPointerCancel', { pointerId: 4 })
    expect(onCommit).toHaveBeenCalledOnce()
  })
  it('가로 경계는 위로 끌면 아래 패널이 커진다', async () => {
    orientation = 'horizontal'; await mount(300)
    expect(root().props['aria-orientation']).toBe('horizontal'); expect(root().props.className).toContain('cursor-row-resize')
    fire('onPointerDown', pointer(0, 400)); fire('onPointerMove', pointer(0, 380))
    expect(body.style.cursor).toBe('row-resize')
    fire('onPointerUp', pointer(0, 380))
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(320)
  })
  it('키보드는 16px, Shift는 64px씩 옮기고 바로 저장한다', async () => {
    await mount()
    const left = key('ArrowLeft')
    fire('onKeyDown', left); expect(left.preventDefault).toHaveBeenCalled(); expect(onCommit).toHaveBeenLastCalledWith(336)
    fire('onKeyDown', key('ArrowRight', true)); expect(onCommit).toHaveBeenLastCalledWith(260)
    fire('onKeyDown', key('ArrowUp')); expect(onCommit).toHaveBeenCalledTimes(2)
    harness!.unmount(); orientation = 'horizontal'; await mount(300)
    fire('onKeyDown', key('ArrowUp', true)); expect(onCommit).toHaveBeenLastCalledWith(364)
    fire('onKeyDown', key('ArrowDown')); expect(onCommit).toHaveBeenLastCalledWith(284)
  })
  it('키보드도 최대에 묶여 값이 그대로면 저장하지 않는다', async () => {
    await mount(900)
    fire('onKeyDown', key('ArrowLeft')); fire('onKeyDown', key('ArrowLeft', true))
    expect(onCommit).not.toHaveBeenCalled()
    fire('onKeyDown', key('ArrowRight')); expect(onCommit).toHaveBeenCalledExactlyOnceWith(544)
  })
  it('조작 안내는 경계 옆 툴팁으로 알리고, 누르고 있는 동안에는 감춘다', async () => {
    await mount()
    const guide = '끌어서 크기 조절 · 두 번 눌러 기본값'
    expect(tip().props).toMatchObject({ content: guide, position: 'left', delayMs: 500 })
    for (const finish of ['onPointerUp', 'onPointerCancel', 'onLostPointerCapture']) {
      fire('onPointerDown', pointer(500, 0)); await harness!.flush()
      expect(tip().props.content).toBeNull()
      fire(finish, pointer(500, 0)); await harness!.flush()
      expect(tip().props.content).toBe(guide)
    }
    harness!.unmount(); orientation = 'horizontal'; await mount(300)
    expect(tip().props).toMatchObject({ content: guide, position: 'top' })
  })
  it('두 번 누르면 기본값으로 되돌린다', async () => {
    await mount()
    fire('onDoubleClick')
    expect(onReset).toHaveBeenCalledOnce()
  })
})
