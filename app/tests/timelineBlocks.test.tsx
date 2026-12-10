import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Api, TimingBlock } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
import { Timeline } from '@/features/editor/Timeline'
import { blockRows, snapDelta } from '@/features/editor/timelineLogic'
import { IconAction } from '@/features/songs/IconAction'

const line = (index: number, start: number, end: number): TimingBlock => ({ index, key: `k${index}`, occurrence: 0, text: `줄${index + 1}`, show: start, hide: end, modified: false, chars: [{ text: '가', start, end }] })
const api = { getWaveformRange: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }) } as unknown as Api
const waveform = { duration: 10, points: 2, values: [[0, 0], [0, 0]] as [number, number][] }
let harness: HookHarness
let blocks: TimingBlock[]
let selected: number | null
let position: number
let snap: boolean
let stopped: boolean
const onSelect = vi.fn((index: number) => { selected = index; harness.rerender() })
const onChange = vi.fn()
const onSnapChange = vi.fn()
const focused = vi.fn()

function find(predicate: (item: Element) => boolean): Element {
  const found = findElement(harness.tree, predicate)
  if (!found) throw new Error('요소를 찾을 수 없습니다.')
  return found
}
const labelled = (label: string) => find((item) => item.props['aria-label'] === label)
const blockButton = (number: number) => find((item) => typeof item.props['aria-label'] === 'string' && item.props['aria-label'].startsWith(`${number}번째 블록 줄${number} `))
const ringed = () => { const found: number[] = []; findElement(harness.tree, (item) => { if ('data-grouped' in item.props && String(item.props.className).includes('ring-2')) found.push(Number(item.key) + 1); return false }); return found }
const grouped = () => { const found: number[] = []; findElement(harness.tree, (item) => { if (item.props['data-grouped'] === true) found.push(Number(item.key) + 1); return false }); return found }
const snapLine = () => (findElement(harness.tree, (item) => 'data-snap-line' in item.props)?.props.style as { left: string } | undefined)?.left
const capture = { setPointerCapture: vi.fn() }
const pointer = (x: number, y = 0, extra: object = {}) => ({ pointerId: 1, clientX: x, clientY: y, currentTarget: capture, stopPropagation: () => {}, preventDefault: () => {}, ...extra })
function fire(item: Element, event: string, value: object): void { (item.props[event] as (value: object) => void)(value) }
const lastBlocks = () => { const value = onChange.mock.calls.at(-1)![0] as TimingBlock | TimingBlock[]; return Array.isArray(value) ? value : [value] }
const starts = () => lastBlocks().map((block) => block.chars[0].start)

async function mount(): Promise<void> {
  harness = new HookHarness(() => Timeline({ api, songId: 'test', waveform, blocks, selected, selectionVersion: 0, editable: true, busy: false, emptyState: 'empty', resetIndices: new Set(), drafts: {}, compact: 'normal', fill: false, problems: [], position, playing: false, snap, stopped, onSnapChange, onSelect, onChange, onSeek: () => {}, onAddLyrics: () => {}, onShowLyrics: () => {} }))
  await harness.flush()
  ;(labelled('상세 타임라인').props.ref as { current: unknown }).current = { getBoundingClientRect: () => ({ width: 1000, left: 0 }), addEventListener: () => {}, removeEventListener: () => {} }
  for (const block of blocks) {
    const button = blockButton(block.index + 1)
    ;(button.props.ref as (element: object) => void)({ getBoundingClientRect: () => ({ left: block.chars[0].start * 100, right: block.chars[0].end * 100, top: block.index % 2 ? 60 : 0, bottom: block.index % 2 ? 80 : 20 }), focus: () => focused(block.index), scrollIntoView: () => {} })
  }
}
async function marquee(from: [number, number], to: [number, number], extra: object = {}): Promise<void> {
  const track = () => labelled('상세 타임라인')
  const self = { setPointerCapture: vi.fn(), getBoundingClientRect: () => ({ left: 0, top: 0 }), clientLeft: 1, clientTop: 1 }
  const at = ([x, y]: [number, number]) => pointer(x, y, { currentTarget: self, target: self, button: 0, ...extra })
  fire(track(), 'onPointerDown', at(from)); await harness.flush()
  fire(track(), 'onPointerMove', at(to)); await harness.flush()
  fire(track(), 'onPointerUp', at(to)); await harness.flush()
}
async function drag(item: () => Element, from: number, to: number): Promise<void> {
  fire(item(), 'onPointerDown', pointer(from)); await harness.flush()
  fire(item(), 'onPointerMove', pointer(to)); await harness.flush()
}

beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks()
  vi.stubGlobal('window', { setTimeout, clearTimeout, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, addEventListener: () => {}, removeEventListener: () => {} })
  blocks = [line(0, 1, 2), line(1, 2.5, 3.5), line(2, 4, 5), line(3, 7, 8)]
  selected = null; position = 0; snap = true; stopped = true
})
afterEach(() => { harness.unmount(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('빈 곳을 끌어 블록 고르기', () => {
  it('끌고 있는 상자에 닿은 블록만 묶고, 놓으면 첫 블록을 골라 초점을 준다', async () => {
    await mount()
    await marquee([50, 90], [450, 5])
    expect(grouped()).toEqual([1, 2, 3])
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(0, false)
    expect(focused).toHaveBeenLastCalledWith(0)
    expect(findElement(harness.tree, (item) => 'data-marquee' in item.props)).toBeUndefined()
    await marquee([50, 30], [450, 5])
    expect(grouped()).toEqual([1, 3])
  })
  it('묶은 블록을 하나만 끌어도 간격을 지킨 채 함께 옮긴다', async () => {
    snap = false; await mount()
    await marquee([50, 90], [450, 0])
    await drag(() => blockButton(2), 300, 350)
    expect(starts().map((start) => Number(start.toFixed(3)))).toEqual([1.5, 3, 4.5])
  })
  it('끄는 동안 하나만 닿아도 표시하고, 놓으면 그 블록 하나만 고른다', async () => {
    await mount()
    const self = { setPointerCapture: vi.fn(), getBoundingClientRect: () => ({ left: 10, top: 20 }), clientLeft: 1, clientTop: 1 }
    const at = (x: number, y: number) => pointer(x, y, { currentTarget: self, target: self, button: 0 })
    fire(labelled('상세 타임라인'), 'onPointerDown', at(650, 90)); await harness.flush()
    expect(findElement(harness.tree, (item) => 'data-marquee' in item.props)).toBeUndefined()
    fire(labelled('상세 타임라인'), 'onPointerMove', at(750, 50)); await harness.flush()
    expect(ringed()).toEqual([4])
    expect(find((item) => 'data-marquee' in item.props).props.style).toEqual({ left: 639, top: 29, width: 100, height: 40 })
    fire(labelled('상세 타임라인'), 'onPointerCancel', pointer(0, 0)); await harness.flush()
    expect(selected).toBe(3); expect(grouped()).toEqual([])
  })
  it('Shift를 누르고 끌면 고른 것에 더하고, 이미 고른 블록은 그대로 둔다', async () => {
    selected = 3; await mount()
    await marquee([50, 30], [450, 5], { shiftKey: true })
    expect(grouped()).toEqual([1, 3, 4])
    expect(onSelect).not.toHaveBeenCalled(); expect(focused).toHaveBeenLastCalledWith(3)
    await marquee([240, 90], [300, 50], { shiftKey: true })
    expect(grouped()).toEqual([1, 2, 3, 4])
  })
  it('끌지 않고 누르면 묶음만 풀고 고른 블록은 둔다', async () => {
    await mount()
    await marquee([50, 90], [450, 0])
    onSelect.mockClear()
    await marquee([600, 40], [601, 41])
    expect(grouped()).toEqual([]); expect(selected).toBe(0); expect(onSelect).not.toHaveBeenCalled()
  })
  it('블록 위나 다른 버튼으로는 상자를 시작하지 않는다', async () => {
    await mount()
    const self = { setPointerCapture: vi.fn(), getBoundingClientRect: () => ({ left: 0, top: 0 }) }
    fire(labelled('상세 타임라인'), 'onPointerDown', pointer(0, 0, { currentTarget: self, target: {}, button: 0 }))
    fire(labelled('상세 타임라인'), 'onPointerDown', pointer(0, 0, { currentTarget: self, target: self, button: 2 }))
    expect(self.setPointerCapture).not.toHaveBeenCalled()
  })
})

describe('클립', () => {
  it('끌던 블록의 시작이나 끝이 다른 블록 끝 8px 안에 오면 붙고 선을 보인다', async () => {
    await mount()
    await drag(() => blockButton(1), 100, 143)
    expect(lastBlocks()[0].chars[0].end).toBe(2.5); expect(snapLine()).toBe('25%')
    await harness.flush()
    fire(blockButton(1), 'onPointerMove', pointer(140)); await harness.flush()
    expect(starts()[0]).toBeCloseTo(1.4); expect(snapLine()).toBeUndefined()
    fire(blockButton(1), 'onPointerMove', pointer(244)); await harness.flush()
    expect(starts()[0]).toBeCloseTo(2.5); expect(snapLine()).toBe('25%')
    fire(blockButton(1), 'onPointerUp', pointer(244)); await harness.flush()
    expect(starts()[0]).toBeCloseTo(2.5); expect(snapLine()).toBeUndefined()
  })
  it('멈춘 재생 위치에는 붙고, 재생 중에는 움직이는 재생 위치에 붙지 않는다', async () => {
    position = 6; await mount()
    await drag(() => blockButton(4), 700, 605)
    expect(starts()).toEqual([6])
    fire(blockButton(4), 'onPointerCancel', {}); stopped = false; harness.rerender(); await harness.flush()
    expect(snapLine()).toBeUndefined()
    await drag(() => blockButton(4), 700, 605)
    expect(starts()[0]).toBeCloseTo(6.05)
  })
  it('양 끝을 늘일 때는 끄는 쪽 끝만 붙는다', async () => {
    await mount()
    await drag(() => labelled('1번째 블록 끝 늘이기'), 200, 246)
    expect(lastBlocks()[0].chars[0]).toMatchObject({ start: 1, end: 2.5 }); expect(snapLine()).toBe('25%')
    fire(labelled('1번째 블록 끝 늘이기'), 'onPointerCancel', {})
    await drag(() => labelled('3번째 블록 시작 늘이기'), 400, 355)
    expect(lastBlocks()[0].chars[0]).toMatchObject({ start: 3.5, end: 5 })
  })
  it('묶음은 잡은 블록이나 묶음의 바깥 끝이 붙고, 함께 옮기는 블록에는 붙지 않는다', async () => {
    await mount()
    await marquee([50, 90], [450, 0])
    await drag(() => blockButton(1), 150, 345)
    expect(starts()).toEqual([3, 4.5, 6]); expect(snapLine()).toBe('70%')
    position = 3.2; harness.rerender(); await harness.flush()
    fire(blockButton(1), 'onPointerCancel', {}); await harness.flush()
    await drag(() => blockButton(2), 300, 375)
    expect(starts()[1]).toBeCloseTo(3.2); expect(snapLine()).toBe('32%')
  })
  it('끄면 붙지 않고, 도구줄 버튼이 켜짐 상태를 보이며 바꾼다', async () => {
    snap = false; await mount()
    await drag(() => blockButton(1), 100, 145)
    expect(lastBlocks()[0].chars[0].end).toBeCloseTo(2.45); expect(snapLine()).toBeUndefined()
    const tool = find((item) => item.type === IconAction && item.props.label === '클립')
    expect(tool.props.pressed).toBe(false)
    ;(tool.props.onClick as () => void)()
    expect(onSnapChange).toHaveBeenCalledExactlyOnceWith(true)
  })
  it('닿을 수 있는 곳이 여럿이면 가장 가까운 곳을 고르고, 거리 밖이면 그대로 둔다', () => {
    expect(snapDelta([1, 2], [2.5, 1.48], 0.45, 0.08)).toBeCloseTo(0.48)
    expect(snapDelta([1, 2], [2.5], 0.4, 0.08)).toBe(0.4)
    expect(snapDelta([1, 2], [2.5], 0.45, 0)).toBe(0.45)
  })
})

describe('같은 줄에서 겹친 블록', () => {
  const place = (number: number) => { const style = find((item) => 'data-grouped' in item.props && item.key === String(number - 1)).props.style as { top: string; height: string }; return [style.top, style.height] }
  const rows = (list: TimingBlock[]) => Object.fromEntries([...blockRows(list)].map(([index, { row, crowded }]) => [index, crowded ? row : 'full']))
  it('겹친 블록만 절반 높이로 나눠 쌓고, 끝이 맞닿거나 다른 줄과 겹친 블록은 그대로 둔다', () => {
    expect(rows([line(0, 1, 3), line(1, 1, 3), line(2, 2, 4), line(4, 4, 5), line(6, 4.5, 6)])).toEqual({ 0: 0, 1: 'full', 2: 1, 4: 0, 6: 1 })
    expect(rows([line(0, 1, 3), line(2, 3, 4)])).toEqual({ 0: 'full', 2: 'full' })
    expect(rows([line(1, 1, 9), line(3, 2, 8), line(5, 3, 7), line(7, 4, 6)])).toEqual({ 1: 0, 3: 1, 5: 2, 7: 3 })
  })
  it('끌어서 앞뒤 순서가 바뀌어도 번호가 앞선 블록이 위에 남는다', () => {
    expect(rows([line(0, 2, 4), line(2, 1, 3)])).toEqual({ 0: 0, 2: 1 })
  })
  it('위 줄은 아래로, 아래 줄은 위로 늘려 세 개까지 겹치지 않게 놓는다', async () => {
    blocks = [line(0, 1, 5), line(1, 1, 5), line(2, 2, 6), line(3, 2, 6), line(4, 3, 7), line(5, 3, 7), line(6, 8, 9)]
    await mount()
    const half = 'max(12.5%, 14px)'
    expect([1, 3, 5].map(place)).toEqual([['4%', half], [`calc(4% + ${half})`, half], [`calc(4% + 2 * ${half})`, half]])
    expect([2, 4, 6].map(place)).toEqual([['66%', half], [`calc(66% + ${half})`, half], [`calc(66% - ${half})`, half]])
    expect(place(7)).toEqual(['4%', 'max(25%, 28px)'])
  })
})
