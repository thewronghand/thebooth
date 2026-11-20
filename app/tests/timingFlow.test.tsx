import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { Modal } from '@thewrong/ui'
import { ApiError, type Api, type TimingBlock } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
import { TimingEditor } from '@/features/songs/TimingEditor'

const rows: TimingBlock[] = [
  { index: 0, key: 'a', occurrence: 0, text: '첫 줄', show: 0, hide: 1, modified: false, issue: null, chars: [{ text: '가', start: 0.2, end: 0.5 }] },
  { index: 1, key: 'b', occurrence: 0, text: '둘째 줄', show: 1, hide: 2, modified: false, issue: 'failed', resolved: false, allowed_start: 0.5, allowed_end: 3, chars: [{ text: '나', start: 1.2, end: 1.5 }] },
  { index: 2, key: 'c', occurrence: 0, text: '셋째 줄', show: 3, hide: 4, modified: false, issue: 'suspect', resolved: false, chars: [{ text: '다', start: 3, end: 3.5 }] }
]
let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })
function element(tree: ReactNode, predicate: (item: Element) => boolean): Element {
  const item = findElement(tree, predicate)
  if (!item) throw new Error('요소가 없습니다.')
  return item
}
function button(tree: ReactNode, label: string): Element { return element(tree, (item) => item.props.children === label && typeof item.props.onClick === 'function') }
function click(item: Element): void { (item.props.onClick as () => void)() }

describe('타이밍 문제 줄', () => {
  it('실패와 확인 권장을 표시하고 다음 문제 줄에서 위치를 저장한다', async () => {
    const saveTimingSpan = vi.fn().mockResolvedValue({ blocks: rows })
    const api = { getTiming: async () => ({ blocks: rows }), getWaveform: async () => ({ duration: 4, points: 2, values: [[0, 0], [0, 0]] }), saveTimingSpan, audioUrl: () => '' } as unknown as Api
    harness = new HookHarness(() => TimingEditor({ api, songId: 'song', busy: false, visible: true, onChanged: () => {} }))
    await harness.flush()
    expect(findElement(harness.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes(' · 손으로 맞춰야 함'))).toBeDefined()
    expect(findElement(harness.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes(' · 확인 권장'))).toBeDefined()
    click(button(harness.tree, '다음 줄로')); await harness.flush()
    expect(element(harness.tree, (item) => item.props['aria-current'] === 'true').props.children).toContain('둘째 줄')
    click(button(harness.tree, '위치 다시 정하기')); await harness.flush()
    expect(findElement(harness.tree, (item) => item.props.children === '위·아래 자리를 번갈아 쓰므로 바로 앞뒤 줄과는 겹쳐도 됩니다. 범위를 넓히려면 두 줄 앞·뒤 줄을 먼저 옮기세요.')).toBeDefined()
    const start = element(harness.tree, (item) => item.props['aria-label'] === '줄 시작 초')
    const end = element(harness.tree, (item) => item.props['aria-label'] === '줄 끝 초')
    ;(start.props.onChange as (event: object) => void)({ target: { value: '0.70' } })
    ;(end.props.onChange as (event: object) => void)({ target: { value: '1.10' } })
    await harness.flush()
    click(button(harness.tree, '줄 위치 저장')); await harness.flush()
    expect(saveTimingSpan).toHaveBeenCalledWith('song', 1, [0.7, 1.1])
  })

  it('줄 위치 범위 밖 입력을 그 자리에서 알리고 저장 실패는 저장 버튼 옆에 표시한다', async () => {
    const saveTimingSpan = vi.fn().mockRejectedValue(new ApiError(400, '줄 위치는 허용 범위 안에서 글자마다 20ms 이상이어야 합니다.'))
    const api = { getTiming: async () => ({ blocks: rows }), getWaveform: async () => ({ duration: 4, points: 2, values: [[0, 0], [0, 0]] }), saveTimingSpan, audioUrl: () => '' } as unknown as Api
    harness = new HookHarness(() => TimingEditor({ api, songId: 'song', busy: false, visible: true, onChanged: () => {} }))
    await harness.flush()
    click(button(harness.tree, '다음 줄로')); await harness.flush()
    click(button(harness.tree, '위치 다시 정하기')); await harness.flush()
    const outside = (): Element | undefined => findElement(harness!.tree, (item) => item.props.children === '입력한 위치가 허용 범위를 벗어났습니다.')
    expect(outside()).toBeUndefined()
    const start = element(harness.tree, (item) => item.props['aria-label'] === '줄 시작 초')
    ;(start.props.onChange as (event: object) => void)({ target: { value: '0.40' } })
    await harness.flush()
    expect(outside()).toBeDefined()
    click(button(harness.tree, '줄 위치 저장')); await harness.flush()
    expect(saveTimingSpan).toHaveBeenCalledWith('song', 1, [0.4, 1.5])
    const saveRow = element(harness.tree, (item) => Array.isArray(item.props.children) && item.props.children.some((child: unknown) => typeof child === 'object' && child !== null && (child as Element).props?.children === '줄 위치 저장'))
    expect(findElement(saveRow.props.children as ReactNode, (item) => item.props.role === 'alert' && typeof item.props.children === 'string' && item.props.children.includes('허용 범위'))).toBeDefined()
  })

  it('저장하지 않은 글자 수정이 있으면 줄 위치 저장 전에 확인한다', async () => {
    const saveTimingSpan = vi.fn().mockResolvedValue({ blocks: rows })
    const api = { getTiming: async () => ({ blocks: rows }), getWaveform: async () => ({ duration: 4, points: 2, values: [[0, 0], [0, 0]] }), saveTimingSpan, audioUrl: () => '' } as unknown as Api
    harness = new HookHarness(() => TimingEditor({ api, songId: 'song', busy: false, visible: true, onChanged: () => {} }))
    await harness.flush()
    click(button(harness.tree, '위치 다시 정하기')); await harness.flush()
    const boundary = element(harness.tree, (item) => item.props['aria-label'] === '1번째 글자 끝 경계')
    ;(boundary.props.onKeyDown as (event: object) => void)({ key: 'ArrowRight', shiftKey: false, preventDefault: () => {} })
    await harness.flush()
    click(button(harness.tree, '줄 위치 저장')); await harness.flush()
    const dialog = element(harness.tree, (item) => item.type === Modal && item.props.title === '타이밍 버리기')
    expect(dialog.props.isOpen).toBe(true)
    expect(saveTimingSpan).not.toHaveBeenCalled()
    click(button(dialog.props.footer as ReactNode, '취소')); await harness.flush()
    expect(saveTimingSpan).not.toHaveBeenCalled()
    click(button(harness.tree, '줄 위치 저장')); await harness.flush()
    const confirm = element(harness.tree, (item) => item.type === Modal && item.props.title === '타이밍 버리기')
    click(button(confirm.props.footer as ReactNode, '위치 저장')); await harness.flush()
    expect(saveTimingSpan).toHaveBeenCalledWith('song', 0, [0.2, 0.5])
  })

  it('글자와 줄 위치 입력의 미저장 상태를 알리고 저장 후 해제한다', async () => {
    const onDirtyChange = vi.fn()
    const api = { getTiming: async () => ({ blocks: rows }), getWaveform: async () => ({ duration: 4, points: 2, values: [[0, 0], [0, 0]] }), saveTiming: async () => ({ blocks: rows }), saveTimingSpan: async () => ({ blocks: rows }), audioUrl: () => '' } as unknown as Api
    harness = new HookHarness(() => TimingEditor({ api, songId: 'song', busy: false, visible: true, onChanged: () => {}, onDirtyChange }))
    await harness.flush()
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    const boundary = element(harness.tree, (item) => item.props['aria-label'] === '1번째 글자 끝 경계')
    ;(boundary.props.onKeyDown as (event: object) => void)({ key: 'ArrowRight', shiftKey: false, preventDefault: () => {} })
    await harness.flush()
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    click(button(harness.tree, '저장')); await harness.flush()
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    click(button(harness.tree, '위치 다시 정하기')); await harness.flush()
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    expect(button(harness.tree, '위치 다시 정하기').props.disabled).toBe(true)
    const start = element(harness.tree, (item) => item.props['aria-label'] === '줄 시작 초')
    ;(start.props.onChange as (event: object) => void)({ target: { value: '0.25' } }); await harness.flush()
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    expect(button(harness.tree, '저장').props.disabled).toBe(true)
    click(button(harness.tree, '줄 위치 저장')); await harness.flush()
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })

  it('저장하지 않은 줄 위치 입력이 있으면 다른 블록으로 이동하기 전에 확인한다', async () => {
    const onDirtyChange = vi.fn()
    const api = { getTiming: async () => ({ blocks: rows }), getWaveform: async () => ({ duration: 4, points: 2, values: [[0, 0], [0, 0]] }), audioUrl: () => '' } as unknown as Api
    harness = new HookHarness(() => TimingEditor({ api, songId: 'song', busy: false, visible: true, onChanged: () => {}, onDirtyChange }))
    await harness.flush()
    click(button(harness.tree, '위치 다시 정하기')); await harness.flush()
    const end = element(harness.tree, (item) => item.props['aria-label'] === '줄 끝 초')
    ;(end.props.onChange as (event: object) => void)({ target: { value: '0.60' } }); await harness.flush()
    click(button(harness.tree, '다음 블록')); await harness.flush()
    const dialog = element(harness.tree, (item) => item.type === Modal && item.props.title === '타이밍 버리기')
    expect(dialog.props.isOpen).toBe(true)
    click(button(dialog.props.footer as ReactNode, '버리고 이동')); await harness.flush()
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })

  it('미리 듣기는 블록에서 멈추고 사용자가 위치를 옮기면 전체 재생한다', async () => {
    let tick: FrameRequestCallback | undefined
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { tick = callback; return 1 })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const api = { getTiming: async () => ({ blocks: rows }), getWaveform: async () => ({ duration: 4, points: 2, values: [[0, 0], [0, 0]] }), audioUrl: () => '' } as unknown as Api
    harness = new HookHarness(() => TimingEditor({ api, songId: 'song', busy: false, visible: true, onChanged: () => {} }))
    await harness.flush()
    const player = { currentTime: 0, pause: vi.fn(), play: vi.fn().mockResolvedValue(undefined) }
    const control = element(harness.tree, (item) => item.type === 'audio')
    ;(control.props.ref as { current: unknown }).current = player
    click(button(harness.tree, '이 블록 재생')); await harness.flush()
    ;(control.props.onSeeking as (event: object) => void)({ currentTarget: player })
    player.currentTime = 1.1
    tick?.(0)
    expect(player.pause).toHaveBeenCalledOnce()

    player.pause.mockClear()
    await harness.flush()
    click(button(harness.tree, '이 블록 재생')); await harness.flush()
    ;(control.props.onSeeking as (event: object) => void)({ currentTarget: player })
    player.currentTime = 2.5
    ;(control.props.onSeeking as (event: object) => void)({ currentTarget: player })
    tick?.(0)
    expect(player.pause).not.toHaveBeenCalled()
    ;(control.props.onPause as () => void)(); await harness.flush()
    ;(control.props.onPlay as () => void)(); await harness.flush()
    tick?.(0)
    expect(player.pause).not.toHaveBeenCalled()
  })

  it('글자 타이밍을 놓을 공간이 없으면 앞뒤 줄 조정 안내를 표시한다', async () => {
    const cramped = [{ ...rows[0], save_issue: '이 줄을 저장할 공간이 부족합니다. 앞뒤 줄의 위치를 먼저 조정해 주세요.' }]
    const api = { getTiming: async () => ({ blocks: cramped }), getWaveform: async () => ({ duration: 4, points: 2, values: [[0, 0], [0, 0]] }), audioUrl: () => '' } as unknown as Api
    harness = new HookHarness(() => TimingEditor({ api, songId: 'song', busy: false, visible: true, onChanged: () => {} }))
    await harness.flush()
    expect(findElement(harness.tree, (item) => item.props.children === cramped[0].save_issue)).toBeDefined()
  })
})
