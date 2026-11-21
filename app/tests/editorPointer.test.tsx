import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Api, TimingBlock } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
import { Timeline, type EmptyTimeline } from '@/features/editor/Timeline'

const row: TimingBlock = { index: 0, key: 'a', occurrence: 0, text: '첫째 줄', show: 1, hide: 4, modified: true, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }] }
const api = { getWaveformRange: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }) } as unknown as Api
const waveform = { duration: 10, points: 2, values: [[0, 0], [0, 0]] as [number, number][] }
let harness: HookHarness | undefined
let onSelect: ReturnType<typeof vi.fn>
let onChange: ReturnType<typeof vi.fn>
let emptyState: EmptyTimeline = 'empty'
let blocks: TimingBlock[] = [row]
let busy = false
let resets = new Set<number>()
let listeners = new Map<string, (event: object) => void>()
function element(tree: ReactNode, predicate: (item: Element) => boolean): Element {
  const found = findElement(tree, predicate)
  if (!found) throw new Error('요소를 찾을 수 없습니다.')
  return found
}
function labelled(label: string): Element { return element(harness!.tree, (item) => item.props['aria-label'] === label) }
function body(): Element { return element(harness!.tree, (item) => typeof item.props['aria-label'] === 'string' && item.props['aria-label'].startsWith('1번째 블록 첫째 줄 ')) }
function pointer(x: number, y: number, target: { setPointerCapture: ReturnType<typeof vi.fn> }): object {
  return { pointerId: 9, clientX: x, clientY: y, currentTarget: target, stopPropagation: () => {}, preventDefault: () => {} }
}
function fire(item: Element, event: string, value: object): void { (item.props[event] as (value: object) => void)(value) }
async function mount(): Promise<void> {
  harness = new HookHarness(() => Timeline({ api, songId: 'test', waveform, blocks, selected: 0, selectionVersion: 0, editable: true, busy, emptyState, resetIndices: resets, drafts: {}, compact: 'normal', fill: false, problems: [], position: 0, playing: false, onSelect, onChange, onSeek: () => {}, onAddLyrics: () => {}, onShowLyrics: () => {} }))
  await harness.flush()
  const track = labelled('상세 타임라인')
  ;(track.props.ref as { current: unknown }).current = { getBoundingClientRect: () => ({ width: 100, left: 0 }), addEventListener: () => {}, removeEventListener: () => {} }
}
beforeEach(() => {
  vi.useFakeTimers()
  listeners = new Map()
  vi.stubGlobal('window', { setTimeout, clearTimeout, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, addEventListener: (name: string, handler: (event: object) => void) => listeners.set(name, handler), removeEventListener: (name: string) => listeners.delete(name) })
  onSelect = vi.fn(); onChange = vi.fn(); emptyState = 'empty'; blocks = [row]; busy = false; resets = new Set()
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

describe('타임라인 포인터', () => {
  it.each([
    ['몸통', null, 10, 2.5, 3.5],
    ['시작', '1번째 블록 시작 늘이기', 5, 2, 2.5],
    ['끝', '1번째 블록 끝 늘이기', 10, 1.5, 3.5]
  ] as const)('%s 끌기는 포인터를 캡처하고 글자 구간을 수정한다', async (_name, label, distance, start, end) => {
    await mount()
    const item = label ? labelled(label) : body()
    const target = { setPointerCapture: vi.fn() }
    fire(item, 'onPointerDown', pointer(0, 0, target))
    expect(target.setPointerCapture).toHaveBeenCalledWith(9)
    expect(onSelect).not.toHaveBeenCalled()
    fire(item, 'onPointerMove', pointer(distance, 0, target))
    fire(item, 'onPointerUp', pointer(distance, 0, target))
    expect(onSelect).toHaveBeenCalledWith(0, false)
    expect(onSelect).not.toHaveBeenCalledWith(0, true)
    const changed = onChange.mock.calls.at(-1)![0] as TimingBlock
    expect(changed.chars[0].start).toBeCloseTo(start)
    expect(changed.chars.at(-1)?.end).toBeCloseTo(end)
  })
  it('3px 이하 흔들림은 수정하지 않고 놓을 때 선택한다', async () => {
    await mount()
    const target = { setPointerCapture: vi.fn() }
    const item = body()
    fire(item, 'onPointerDown', pointer(10, 20, target))
    fire(item, 'onPointerMove', pointer(12, 21, target))
    expect(onChange).not.toHaveBeenCalled(); expect(onSelect).not.toHaveBeenCalled()
    fire(item, 'onPointerUp', pointer(12, 21, target))
    expect(onChange).not.toHaveBeenCalled()
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(0, true)
  })
  it('캡처가 해제돼도 창 안의 마지막 이동과 놓기를 처리하고 리스너를 정리한다', async () => {
    await mount()
    const target = { setPointerCapture: vi.fn() }
    fire(labelled('1번째 블록 끝 늘이기'), 'onPointerDown', pointer(0, 0, target))
    listeners.get('pointermove')?.(pointer(10, 0, target))
    listeners.get('pointerup')?.(pointer(10, 0, target))
    expect((onChange.mock.calls.at(-1)![0] as TimingBlock).chars.at(-1)?.end).toBeCloseTo(3.5)
    expect(listeners.has('pointermove')).toBe(false)
    expect(onSelect).not.toHaveBeenCalledWith(0, true)
  })
  it('접근성 이름은 문구와 글자 구간을 담고 키보드 선택을 지원한다', async () => {
    await mount()
    expect(body().props['aria-label']).toBe('1번째 블록 첫째 줄 0:01.50부터 0:02.50까지')
    fire(body(), 'onClick', { detail: 0 })
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(0, true)
  })
  it('블록 양끝과 미니맵 양끝을 키보드로 조절한다', async () => {
    await mount()
    const keyboard = (key: string, shiftKey = false) => ({ key, shiftKey, preventDefault: () => {} })
    fire(labelled('1번째 블록 시작 늘이기'), 'onKeyDown', keyboard('ArrowRight'))
    expect((onChange.mock.calls.at(-1)![0] as TimingBlock).chars[0].start).toBeCloseTo(1.55)
    fire(labelled('1번째 블록 끝 늘이기'), 'onKeyDown', keyboard('ArrowLeft', true))
    expect((onChange.mock.calls.at(-1)![0] as TimingBlock).chars.at(-1)?.end).toBeCloseTo(2.49)
    fire(labelled('보는 구간 시작 조절'), 'onKeyDown', keyboard('ArrowRight')); await harness!.flush()
    let view = labelled('보는 구간')
    expect((view.props.style as { left: string }).left).toBe('5%')
    fire(labelled('보는 구간 끝 조절'), 'onKeyDown', keyboard('ArrowLeft', true)); await harness!.flush()
    view = labelled('보는 구간')
    expect(parseFloat((view.props.style as { width: string }).width)).toBeCloseTo(94)
  })
  it('자동값 복원 대기 블록은 점선과 안내로 구별한다', async () => {
    resets = new Set([0]); await mount()
    const wrapper = element(harness!.tree, (item) => item.props['data-reset-pending'] === true)
    expect(wrapper.props.className).toContain('border-dashed')
    expect(body().props['aria-label']).toContain('저장하면 자동값으로 돌아갑니다')
  })
  it.each([
    ['no-lyrics', '가사 넣기'], ['needs-alignment', '정렬이 필요합니다.'],
    ['loading', '타이밍을 불러오는 중…'], ['error', '타이밍을 불러오지 못했습니다.']
  ] as const)('빈 타임라인 %s 상태에 맞는 안내를 표시한다', async (state, text) => {
    blocks = []; emptyState = state; busy = true; await mount()
    const found = element(harness!.tree, (item) => item.props.children === text)
    if (state === 'no-lyrics') expect(found.props.disabled).toBe(true)
    else expect(findElement(harness!.tree, (item) => item.props.children === '가사 넣기')).toBeUndefined()
  })
})
