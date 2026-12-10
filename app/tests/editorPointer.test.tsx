import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Api, TimingBlock } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
import { Timeline, TimelinePlaceholder, type EmptyTimeline } from '@/features/editor/Timeline'
import { IconAction } from '@/features/songs/IconAction'

const row: TimingBlock = { index: 0, key: 'a', occurrence: 0, text: '첫째 줄', show: 1, hide: 4, modified: true, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }] }
const api = { getWaveformRange: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }) } as unknown as Api
const waveform = { duration: 10, points: 2, values: [[0, 0], [0, 0]] as [number, number][] }
let harness: HookHarness | undefined
let onSelect: ReturnType<typeof vi.fn>
let onChange: ReturnType<typeof vi.fn>
let emptyState: EmptyTimeline = 'empty'
let blocks: TimingBlock[] = [row]
let busy = false
let editable = true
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
  harness = new HookHarness(() => Timeline({ api, songId: 'test', waveform, blocks, selected: 0, selectionVersion: 0, editable, busy, emptyState, resetIndices: resets, drafts: {}, compact: 'normal', fill: false, problems: [], position: 0, playing: false, onSelect, onChange, onSeek: () => {}, onAddLyrics: () => {}, onShowLyrics: () => {} }))
  await harness.flush()
  const track = labelled('상세 타임라인')
  ;(track.props.ref as { current: unknown }).current = { getBoundingClientRect: () => ({ width: 100, left: 0 }), addEventListener: () => {}, removeEventListener: () => {} }
}
beforeEach(() => {
  editable = true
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
  it('음절 몸통을 끌면 길이를 유지한 채 옮기고 끌기 한 번은 같은 gesture로 묶는다', async () => {
    await mount()
    const item = labelled('1번째 글자 가 0:01.50부터 0:02.00까지')
    const target = { setPointerCapture: vi.fn() }
    fire(item, 'onPointerDown', pointer(20, 0, target))
    fire(item, 'onPointerMove', pointer(16, 0, target))
    fire(item, 'onPointerMove', pointer(13, 0, target))
    fire(item, 'onPointerUp', pointer(13, 0, target))
    expect(onChange).toHaveBeenCalledTimes(3)
    const [changed, gesture] = onChange.mock.calls.at(-1)! as [TimingBlock, string]
    expect(changed.chars[0].start).toBeCloseTo(0.8); expect(changed.chars[0].end).toBeCloseTo(1.3)
    expect(changed.chars[1]).toEqual(row.chars[1])
    expect(gesture).toBeTruthy(); expect(onChange.mock.calls[0][1]).toBe(gesture)
  })
  it('글자 줄을 범위로 끌어 음절 여러 개를 고르고 함께 옮기며 균등 분배한다', async () => {
    await mount()
    const lane = labelled('선택 블록 글자 경계')
    const self = { setPointerCapture: vi.fn() }
    const event = (x: number) => ({ ...pointer(x, 0, self), target: self })
    fire(lane, 'onPointerDown', event(16)); await harness!.flush()
    fire(labelled('선택 블록 글자 경계'), 'onPointerMove', event(24)); await harness!.flush()
    fire(labelled('선택 블록 글자 경계'), 'onPointerUp', event(24)); await harness!.flush()
    const chosen = (text: string) => labelled(`${text === '가' ? 1 : 2}번째 글자 ${text} ${text === '가' ? '0:01.50부터 0:02.00까지' : '0:02.00부터 0:02.50까지'}`).props['aria-pressed']
    expect(chosen('가')).toBe(true); expect(chosen('나')).toBe(true)
    const item = labelled('1번째 글자 가 0:01.50부터 0:02.00까지')
    const target = { setPointerCapture: vi.fn() }
    fire(item, 'onPointerDown', pointer(20, 0, target))
    fire(item, 'onPointerMove', pointer(30, 0, target))
    const moved = onChange.mock.calls.at(-1)![0] as TimingBlock
    expect(moved.chars[0].start).toBeCloseTo(2.5); expect(moved.chars[1].end).toBeCloseTo(3.5)
    fire(item, 'onPointerUp', pointer(30, 0, target)); await harness!.flush()
    onChange.mockClear()
    const even = element(harness!.tree, (entry) => entry.type === IconAction && entry.props.label === '균등 분배(음절 2개)')
    ;(even.props.onClick as () => void)()
    expect((onChange.mock.calls.at(-1)![0] as TimingBlock).chars[0].end).toBeCloseTo(2)
  })
  it('저장 중에는 블록에서 ←/→를 눌러도 옮기지 않고, 창의 재생 단축키로도 넘기지 않는다', async () => {
    editable = false
    await mount()
    const preventDefault = vi.fn()
    fire(body(), 'onKeyDown', { key: 'ArrowRight', shiftKey: false, preventDefault })
    expect(preventDefault).toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
  })
  it('도구 막대는 위아래 여백을 두고, 아이콘 버튼마다 이름과 기능 설명을 툴팁으로 보인다', async () => {
    await mount()
    const tool = (label: string) => element(harness!.tree, (entry) => entry.type === IconAction && entry.props.label === label)
    expect(['확대', '축소', '블록에 맞춤', '곡 전체'].map((label) => [tool(label).props.description, tool(label).props.disabled ?? false])).toEqual([
      ['아래 상세 타임라인을 두 배로 확대합니다.', false],
      ['상세 타임라인을 두 배 넓은 구간으로 봅니다.', false],
      ['선택한 블록이 꽉 차게 상세 타임라인을 확대합니다.', false],
      ['상세 타임라인에 곡 처음부터 끝까지 보이게 합니다.', false]
    ])
    expect(labelled('타임라인').props.className).toContain('py-2')
    const placeholder = TimelinePlaceholder({ wave: 'loading', fill: false, compact: 'normal' })
    expect(findElement(placeholder, (entry) => entry.props['aria-label'] === '타임라인')?.props.className).toContain('py-2')
    const placeholderTool = findElement(placeholder, (entry) => entry.type === IconAction && entry.props.label === '곡 전체')
    expect(placeholderTool?.props.disabled).toBe(true)
    expect(placeholderTool?.props.reason).toBe('상세 타임라인에 곡 처음부터 끝까지 보이게 합니다. 파형이 준비되면 쓸 수 있습니다.')
    expect(findElement(placeholder, (entry) => entry.type === IconAction && entry.props.label === '균등 분배')).toBeUndefined()
  })
  it('음절 줄은 따로 확대되고, 타임라인 확대율이 바뀌면 다시 타임라인을 따른다', async () => {
    await mount()
    const tool = (label: string) => element(harness!.tree, (entry) => entry.type === IconAction && entry.props.label === label)
    const press = async (label: string) => { (tool(label).props.onClick as () => void)(); await harness!.flush() }
    const style = (text: string) => element(harness!.tree, (entry) => typeof entry.props.className === 'string' && entry.props.className.includes('top-1 h-7') && findElement(entry.props.children as ReactNode, (item) => item.props.children === text) !== undefined).props.style as { left: string; width: string }
    const blockLeft = () => (element(harness!.tree, (entry) => 'data-grouped' in entry.props).props.style as { left: string }).left
    expect(style('가')).toEqual({ left: '15%', width: '5%' })
    await press('음절 줄 확대'); await press('음절 줄 확대')
    expect(style('가')).toEqual({ left: '30%', width: '20%' })
    expect(blockLeft()).toBe('15%')
    const item = element(harness!.tree, (entry) => typeof entry.props['aria-label'] === 'string' && entry.props['aria-label'].startsWith('1번째 글자 가 '))
    const target = { setPointerCapture: vi.fn() }
    fire(item, 'onPointerDown', pointer(40, 0, target)); fire(item, 'onPointerMove', pointer(20, 0, target)); fire(item, 'onPointerUp', pointer(20, 0, target))
    expect((onChange.mock.calls.at(-1)![0] as TimingBlock).chars[0].start).toBeCloseTo(1)
    await press('확대')
    expect(style('가').width).toBe('10%')
  })
  it('음절 줄을 확대했다가 타임라인과 같은 배율로 돌아오면 다시 타임라인과 줄을 맞춘다', async () => {
    await mount()
    const press = async (label: string) => { (element(harness!.tree, (entry) => entry.type === IconAction && entry.props.label === label).props.onClick as () => void)(); await harness!.flush() }
    const first = () => (element(harness!.tree, (entry) => typeof entry.props.className === 'string' && entry.props.className.includes('top-1 h-7')).props.style as { left: string }).left
    await press('음절 줄 확대')
    expect(first()).toBe('30%')
    await press('음절 줄 축소')
    expect(first()).toBe('15%')
  })
  it('균등 분배는 도구 막대가 아니라 선택한 블록의 음절 줄에, 블록의 마지막 음절 바로 옆에 떠 있다', async () => {
    blocks = [{ ...row, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }, { text: '다', start: 2.5, end: 3 }] }]
    await mount()
    const toolbar = element(harness!.tree, (entry) => entry.type === 'div' && findElement(entry.props.children as ReactNode, (child) => child.type === 'strong' && child.props.children === '타임라인') !== undefined && String(entry.props.className).includes('items-center'))
    expect(findElement(toolbar.props.children as ReactNode, (entry) => entry.type === IconAction && String(entry.props.label).startsWith('균등 분배'))).toBeUndefined()
    const floating = () => element(harness!.tree, (entry) => entry.props['data-floating-tool'] === 'distribute')
    const width = 800
    expect(floating().props['data-floating-place']).toBe('beside')
    expect((floating().props.style as { left: number }).left).toBe(3 / 10 * width + 10)
    fire(labelled('1번째 글자 가 0:01.50부터 0:02.00까지'), 'onPointerDown', pointer(20, 0, { setPointerCapture: vi.fn() }))
    fire(labelled('1번째 글자 가 0:01.50부터 0:02.00까지'), 'onPointerUp', pointer(20, 0, { setPointerCapture: vi.fn() }))
    await harness!.flush()
    expect(labelled('1번째 글자 가 0:01.50부터 0:02.00까지').props['aria-pressed']).toBe(true)
    expect((floating().props.style as { left: number }).left).toBe(3 / 10 * width + 10)
    expect(element(floating().props.children as ReactNode, (entry) => entry.type === IconAction).props).toMatchObject({ label: '균등 분배', compact: true, disabled: true })
  })
  it('블록 음절이 보는 구간을 다 덮어 옆자리가 없으면 균등 분배는 아무것도 덮지 않게 음절 줄 아래 오른쪽 끝으로 간다', async () => {
    blocks = [{ ...row, show: 0, hide: 10, chars: [{ text: '가', start: 0, end: 5 }, { text: '나', start: 5, end: 10 }] }]
    await mount()
    const floating = element(harness!.tree, (entry) => entry.props['data-floating-tool'] === 'distribute')
    expect(floating.props['data-floating-place']).toBe('below')
    expect(floating.props.style).toBeUndefined()
    expect(String(floating.props.className)).toContain('ml-auto')
    expect(String(floating.props.className)).not.toContain('absolute')
    const laneWrapper = element(harness!.tree, (entry) => entry.type === 'div' && findElement(entry.props.children as ReactNode, (child) => child.props['aria-label'] === '선택 블록 글자 경계') !== undefined && String(entry.props.className).includes('shrink-0'))
    expect(findElement(laneWrapper.props.children as ReactNode, (entry) => entry.props['data-floating-tool'] === 'distribute')).toBeUndefined()
  })
  it('균등 분배를 못 쓰면 기능 설명과 이유를 함께 알린다', async () => {
    blocks = [{ ...row, chars: [{ text: '가', start: 1.5, end: 2.5 }] }]
    await mount()
    const even = element(harness!.tree, (entry) => entry.type === IconAction && entry.props.label === '균등 분배')
    expect(even.props.disabled).toBe(true)
    expect(even.props.reason).toBe('선택한 블록의 음절들을 같은 길이로 나눕니다. 음절이 두 개 이상인 블록만 나눌 수 있습니다.')
  })
  it('음절마다 20ms가 안 되면 균등 분배하지 않고 이유를 알린다', async () => {
    blocks = [{ ...row, chars: [{ text: '가', start: 1.5, end: 1.51 }, { text: '나', start: 1.51, end: 1.53 }] }]
    await mount()
    ;(element(harness!.tree, (entry) => entry.type === IconAction && entry.props.label === '균등 분배').props.onClick as () => void)()
    await harness!.flush()
    expect(onChange).not.toHaveBeenCalled()
    expect(findElement(harness!.tree, (entry) => entry.props.children === '음절마다 20ms보다 짧아져 균등 분배할 수 없습니다.')).toBeDefined()
    const toolbar = element(harness!.tree, (entry) => entry.type === 'div' && findElement(entry.props.children as ReactNode, (child) => child.type === 'strong' && child.props.children === '타임라인') !== undefined && String(entry.props.className).includes('items-center'))
    expect(findElement(toolbar.props.children as ReactNode, (entry) => entry.props.children === '음절마다 20ms보다 짧아져 균등 분배할 수 없습니다.')).toBeUndefined()
  })
  it('Shift+클릭으로 블록을 묶어 함께 옮긴다', async () => {
    const second: TimingBlock = { ...row, index: 1, key: 'b', text: '둘째 줄', show: 4, hide: 7, chars: [{ text: '다', start: 5, end: 6 }] }
    blocks = [row, second]; await mount()
    const other = element(harness!.tree, (item) => typeof item.props['aria-label'] === 'string' && item.props['aria-label'].startsWith('2번째 블록 둘째 줄 '))
    const target = { setPointerCapture: vi.fn() }
    fire(other, 'onPointerDown', { ...pointer(50, 0, target), shiftKey: true })
    fire(other, 'onPointerUp', { ...pointer(50, 0, target), shiftKey: true })
    await harness!.flush()
    expect(element(harness!.tree, (item) => item.props['data-grouped'] === true)).toBeDefined()
    fire(body(), 'onPointerDown', pointer(20, 0, target))
    fire(body(), 'onPointerMove', pointer(30, 0, target))
    const moved = onChange.mock.calls.at(-1)![0] as TimingBlock[]
    expect(moved).toHaveLength(2)
    expect(moved[0].chars[0].start).toBeCloseTo(2.5); expect(moved[1].chars[0].start).toBeCloseTo(6)
  })
  it('글자를 누르면 하나, Shift+누르면 범위를 고르고, 고른 범위 안을 다시 누르면 그 글자 하나로 접는다', async () => {
    await mount()
    const target = { setPointerCapture: vi.fn() }
    const charButton = (n: 1 | 2) => element(harness!.tree, (item) => typeof item.props['aria-label'] === 'string' && item.props['aria-label'].startsWith(`${n}번째 글자 ${n === 1 ? '가' : '나'} `))
    const tap = async (n: 1 | 2, shiftKey = false) => { fire(charButton(n), 'onPointerDown', { ...pointer(0, 0, target), shiftKey }); fire(charButton(n), 'onPointerUp', { ...pointer(0, 0, target), shiftKey }); await harness!.flush() }
    await tap(1)
    expect([charButton(1).props['aria-pressed'], charButton(2).props['aria-pressed']]).toEqual([true, false])
    await tap(2, true)
    expect([charButton(1).props['aria-pressed'], charButton(2).props['aria-pressed']]).toEqual([true, true])
    await tap(2)
    expect([charButton(1).props['aria-pressed'], charButton(2).props['aria-pressed']]).toEqual([false, true])
    expect(onChange).not.toHaveBeenCalled()
    fire(labelled('타임라인'), 'onKeyDown', { key: 'Escape', stopPropagation: vi.fn() }); await harness!.flush()
    expect(charButton(2).props['aria-pressed']).toBe(false)
  })
  it('글자 끌기 중 포인터 캡처를 잃으면 끌기를 끝내 다음 끌기를 받는다', async () => {
    await mount()
    const target = { setPointerCapture: vi.fn() }
    const first = labelled('1번째 글자 가 0:01.50부터 0:02.00까지')
    fire(first, 'onPointerDown', pointer(20, 0, target))
    fire(first, 'onLostPointerCapture', pointer(20, 0, target)); await harness!.flush()
    const second = labelled('2번째 글자 나 0:02.00부터 0:02.50까지')
    fire(second, 'onPointerDown', { ...pointer(25, 0, target), pointerId: 10 }); await harness!.flush()
    expect(labelled('2번째 글자 나 0:02.00부터 0:02.50까지').props['aria-pressed']).toBe(true)
  })
  it('글자 줄 빈 곳을 짧게 누르면 고른 글자를 푼다', async () => {
    await mount()
    const self = { setPointerCapture: vi.fn() }
    const event = (x: number) => ({ ...pointer(x, 0, self), target: self })
    fire(labelled('선택 블록 글자 경계'), 'onPointerDown', event(16)); await harness!.flush()
    fire(labelled('선택 블록 글자 경계'), 'onPointerMove', event(24)); await harness!.flush()
    fire(labelled('선택 블록 글자 경계'), 'onPointerUp', event(24)); await harness!.flush()
    expect(findElement(harness!.tree, (item) => item.props['data-char-selected'] === true)).toBeDefined()
    fire(labelled('선택 블록 글자 경계'), 'onPointerDown', event(18)); await harness!.flush()
    fire(labelled('선택 블록 글자 경계'), 'onPointerUp', event(18)); await harness!.flush()
    expect(findElement(harness!.tree, (item) => item.props['data-char-selected'] === true)).toBeUndefined()
  })
  it('글자 경계를 끄는 한 번은 같은 gesture로 묶는다', async () => {
    await mount()
    const handle = labelled('1번째 글자 끝 경계')
    const target = { setPointerCapture: vi.fn(), hasPointerCapture: () => true }
    fire(handle, 'onPointerDown', { ...pointer(20, 0, target), stopPropagation: () => {} })
    fire(handle, 'onPointerMove', pointer(19, 0, target))
    fire(handle, 'onPointerMove', pointer(18, 0, target))
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(onChange.mock.calls[0][1]).toBeTruthy(); expect(onChange.mock.calls[1][1]).toBe(onChange.mock.calls[0][1])
  })
  it('묶인 블록은 화살표로도 함께 옮기고, 그냥 누르면 묶음이 풀린다', async () => {
    const second: TimingBlock = { ...row, index: 1, key: 'b', text: '둘째 줄', show: 4, hide: 7, chars: [{ text: '다', start: 5, end: 6 }] }
    blocks = [row, second]; await mount()
    const other = () => element(harness!.tree, (item) => typeof item.props['aria-label'] === 'string' && item.props['aria-label'].startsWith('2번째 블록 둘째 줄 '))
    const target = { setPointerCapture: vi.fn() }
    fire(other(), 'onPointerDown', { ...pointer(50, 0, target), shiftKey: true }); fire(other(), 'onPointerUp', { ...pointer(50, 0, target), shiftKey: true }); await harness!.flush()
    fire(body(), 'onKeyDown', { key: 'ArrowRight', shiftKey: false, preventDefault: () => {} })
    expect(onChange.mock.calls.at(-1)![0]).toHaveLength(2)
    fire(body(), 'onPointerDown', pointer(20, 0, target)); fire(body(), 'onPointerUp', pointer(20, 0, target)); await harness!.flush()
    expect(findElement(harness!.tree, (item) => item.props['data-grouped'] === true)).toBeUndefined()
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
