import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { Api, TimedCharacter, TimingBlock } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

const confirmations = vi.hoisted(() => vi.fn())
const moved = vi.hoisted(() => vi.fn<(value: TimedCharacter[]) => void>())
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))
vi.mock('@/components/useConfirm', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/components/useConfirm')>()
  return { ...original, useConfirm: () => {
    const value = original.useConfirm()
    return { ...value, confirm: (options: Parameters<typeof value.confirm>[0]) => { confirmations(options); return value.confirm(options) } }
  } }
})
vi.mock('@/features/songs/lyricsEditorLogic', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/features/songs/lyricsEditorLogic')>()
  return { ...original, moveBoundary: (...args: Parameters<typeof original.moveBoundary>) => {
    const value = original.moveBoundary(...args)
    moved(value)
    return value
  } }
})

import { TimingEditor } from '@/features/songs/TimingEditor'

const rows: TimingBlock[] = [
  { index: 0, key: 'a', occurrence: 0, text: '첫 블록', show: 0, hide: 1, modified: false, chars: [{ text: '가', start: 0, end: 0.5 }] },
  { index: 1, key: 'b', occurrence: 0, text: '둘째 블록', show: 1, hide: 2, modified: false, chars: [{ text: '나', start: 1, end: 1.5 }] }
]
let harness: HookHarness | undefined
let visible = true
let busy = false
let songId = 'song'
let api: Api

beforeEach(() => { confirmations.mockClear(); moved.mockClear() })
afterEach(() => { harness?.unmount(); harness = undefined; visible = true; busy = false; songId = 'song' })

function button(tree: ReactNode, name: string): Element {
  const element = findElement(tree, (item) => item.props.children === name && typeof item.props.onClick === 'function')
  if (!element) throw new Error(`버튼이 없습니다: ${name}`)
  return element
}
function modal(tree: ReactNode): Element {
  const element = findElement(tree, (item) => item.type === Modal)
  if (!element) throw new Error('확인 창이 없습니다.')
  return element
}
function click(element: Element): void { (element.props.onClick as () => void)() }
function current(tree: ReactNode): unknown {
  return findElement(tree, (item) => item.props['aria-current'] === 'true')?.props.children
}
async function mount(saveTiming: () => Promise<{ blocks: TimingBlock[] }> = async () => ({ blocks: rows })): Promise<void> {
  api = {
    getTiming: async () => ({ blocks: rows }),
    getWaveform: async () => ({ duration: 2, points: 2, values: [[0, 0], [0, 0]] }),
    saveTiming,
    audioUrl: () => ''
  } as unknown as Api
  harness = new HookHarness(() => TimingEditor({ api, songId, busy, visible, onChanged: () => {} }))
  await harness.flush()
}
async function edit(): Promise<void> {
  const handle = findElement(harness!.tree, (item) => item.props['aria-label'] === '1번째 글자 끝 경계')!
  ;(handle.props.onKeyDown as (event: object) => void)({ key: 'ArrowRight', shiftKey: false, preventDefault: () => {} })
  await harness!.flush()
}

describe('타이밍 이동 확인', () => {
  it('확인 중 다른 작업이 시작되면 창을 닫고 현재 블록을 유지한다', async () => {
    await mount()
    await edit()
    click(button(harness!.tree, '다음 블록'))
    await harness!.flush()
    expect(modal(harness!.tree).props.isOpen).toBe(true)
    busy = true
    harness!.rerender()
    await harness!.flush()
    expect(modal(harness!.tree).props.isOpen).toBe(false)
    expect(current(harness!.tree)).toContain('첫 블록')
  })

  it('작업 중에도 수정이 있으면 이동 확인을 열고, 버리면 이동한다', async () => {
    busy = true
    await mount()
    await edit()
    click(button(harness!.tree, '다음 블록'))
    await harness!.flush()
    expect(confirmations).toHaveBeenCalledTimes(1)
    expect(modal(harness!.tree).props.isOpen).toBe(true)
    expect(current(harness!.tree)).toContain('첫 블록')
    click(button(modal(harness!.tree).props.footer as ReactNode, '버리고 이동'))
    await harness!.flush()
    expect(current(harness!.tree)).toContain('둘째 블록')
  })

  it('작업 중에도 수정이 없으면 이전·다음 버튼과 목록으로 이동한다', async () => {
    busy = true
    await mount()
    expect(button(harness!.tree, '다음 블록').props.disabled).toBe(false)
    click(button(harness!.tree, '다음 블록'))
    await harness!.flush()
    expect(current(harness!.tree)).toContain('둘째 블록')
    expect(button(harness!.tree, '이전 블록').props.disabled).toBe(false)
    click(button(harness!.tree, '이전 블록'))
    await harness!.flush()
    expect(current(harness!.tree)).toContain('첫 블록')
    const secondRow = findElement(harness!.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes('둘째 블록'))!
    expect(secondRow.props.disabled).toBe(false)
    click(secondRow)
    await harness!.flush()
    expect(current(harness!.tree)).toContain('둘째 블록')
    expect(confirmations).not.toHaveBeenCalled()
  })

  it('숨겨진 화면에서는 이동을 시작하지 않는다', async () => {
    visible = false
    await mount()
    click(button(harness!.tree, '다음 블록'))
    await harness!.flush()
    expect(current(harness!.tree)).toContain('첫 블록')
    expect(confirmations).not.toHaveBeenCalled()
  })

  it('선택 확인을 기다리는 동안 다른 이동 확인을 요청하지 않는다', async () => {
    await mount()
    await edit()
    click(button(harness!.tree, '다음 블록'))
    click(button(harness!.tree, '다음 블록'))
    await harness!.flush()
    expect(confirmations).toHaveBeenCalledOnce()
    expect(current(harness!.tree)).toContain('첫 블록')
    click(button(modal(harness!.tree).props.footer as ReactNode, '버리고 이동'))
    await harness!.flush()
    expect(current(harness!.tree)).toContain('둘째 블록')
  })

  it('닫으면 현재 블록을 유지하고 확인하면 선택한 블록으로 이동한다', async () => {
    await mount()
    await edit()
    click(button(harness!.tree, '다음 블록'))
    await harness!.flush()
    expect(modal(harness!.tree).props.isOpen).toBe(true)
    expect(modal(harness!.tree).props.children).toMatchObject({ props: { children: '저장하지 않은 타이밍을 버리고 다른 블록으로 이동할까요?' } })
    ;(modal(harness!.tree).props.onClose as () => void)()
    await harness!.flush()
    expect(current(harness!.tree)).toContain('첫 블록')
    click(button(harness!.tree, '다음 블록'))
    await harness!.flush()
    click(button(modal(harness!.tree).props.footer as ReactNode, '버리고 이동'))
    await harness!.flush()
    expect(current(harness!.tree)).toContain('둘째 블록')
  })

  it('확인 중 화면이 숨겨지면 열린 요청을 취소한다', async () => {
    await mount()
    await edit()
    click(button(harness!.tree, '다음 블록'))
    await harness!.flush()
    visible = false
    harness!.rerender()
    await harness!.flush()
    expect(modal(harness!.tree).props.isOpen).toBe(false)
    expect(current(harness!.tree)).toContain('첫 블록')
  })

  it('타이밍 저장을 기다리는 동안 블록 이동을 막는다', async () => {
    let finish!: (result: { blocks: TimingBlock[] }) => void
    await mount(() => new Promise((resolve) => { finish = resolve }))
    await edit()
    click(button(harness!.tree, '저장'))
    await harness!.flush()
    const secondRow = findElement(harness!.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes('둘째 블록'))!
    expect(secondRow.props.disabled).toBe(true)
    click(secondRow)
    await harness!.flush()
    expect(modal(harness!.tree).props.isOpen).toBe(false)
    expect(current(harness!.tree)).toContain('첫 블록')
    finish({ blocks: rows })
    await harness!.flush()
    expect(current(harness!.tree)).toContain('첫 블록')
    expect(findElement(harness!.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes('둘째 블록'))?.props.disabled).toBe(false)
  })

  it('같은 렌더에서 저장을 시작하고 이동을 시도하면 확인을 취소한다', async () => {
    let finish!: (result: { blocks: TimingBlock[] }) => void
    const save = vi.fn(() => new Promise<{ blocks: TimingBlock[] }>((resolve) => { finish = resolve }))
    await mount(save)
    await edit()
    click(button(harness!.tree, '저장'))
    click(button(harness!.tree, '다음 블록'))
    await harness!.flush()
    expect(save).toHaveBeenCalledOnce()
    expect(confirmations).toHaveBeenCalledOnce()
    expect(modal(harness!.tree).props.isOpen).toBe(false)
    expect(current(harness!.tree)).toContain('첫 블록')
    finish({ blocks: rows })
    await harness!.flush()
  })

  it('확인 중 포인터 캡처의 마지막 이동이 들어오면 확인을 취소한다', async () => {
    await mount()
    await edit()
    const timeline = findElement(harness!.tree, (item) => item.props['aria-label'] === '보컬 파형과 글자 타이밍')!
    ;(timeline.props.ref as { current: unknown }).current = { getBoundingClientRect: () => ({ left: 0, width: 100 }) }
    const handle = findElement(harness!.tree, (item) => item.props['aria-label'] === '1번째 글자 끝 경계')!
    click(button(harness!.tree, '다음 블록'))
    await harness!.flush()
    expect(modal(harness!.tree).props.isOpen).toBe(true)
    ;(handle.props.onPointerMove as (event: object) => void)({ pointerId: 1, clientX: 90, currentTarget: { hasPointerCapture: () => true } })
    await harness!.flush()
    expect(modal(harness!.tree).props.isOpen).toBe(false)
    expect(current(harness!.tree)).toContain('첫 블록')
  })

  it('확인 중 먼저 시작한 서버 조회가 블록 목록을 갱신하면 확인을 취소한다', async () => {
    await mount()
    await edit()
    const edited = moved.mock.calls.at(-1)![0]
    let finish!: (result: { blocks: TimingBlock[] }) => void
    api = { ...api, getTiming: () => new Promise((resolve) => { finish = resolve }) }
    harness!.rerender()
    await harness!.flush()
    click(button(harness!.tree, '다음 블록'))
    await harness!.flush()
    expect(modal(harness!.tree).props.isOpen).toBe(true)
    finish({ blocks: [{ ...rows[0], text: '서버에서 갱신된 블록', chars: edited }, rows[1]] })
    await harness!.flush()
    expect(modal(harness!.tree).props.isOpen).toBe(false)
    expect(current(harness!.tree)).toContain('서버에서 갱신된 블록')
  })

  it('확인 중 처리 엔진 연결이 바뀌면 이전 연결의 이동을 취소한다', async () => {
    await mount()
    await edit()
    click(button(harness!.tree, '다음 블록'))
    await harness!.flush()
    api = { ...api, getTiming: () => new Promise(() => {}) }
    harness!.rerender()
    await harness!.flush()
    expect(modal(harness!.tree).props.isOpen).toBe(false)
    expect(current(harness!.tree)).toContain('첫 블록')
  })
})
