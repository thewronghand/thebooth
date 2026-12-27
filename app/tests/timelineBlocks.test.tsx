import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api, TimingBlock } from '@/lib/api'
import { defaultMutes } from './fixtures/lanes'
import { noPitch } from './fixtures/pitch'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
import { Timeline } from '@/features/editor/Timeline'
import { blockRows, blockSpan, snapDelta } from '@/features/editor/timelineLogic'
import { IconAction } from '@/features/songs/IconAction'
import { timingBlock } from './fixtures'

const line = (index: number, start: number, end: number): TimingBlock => (timingBlock({ index, key: `k${index}`, occurrence: 0, text: `줄${index + 1}`, show: start, hide: end, modified: false, chars: [{ text: '가', start, end }] }))
const api = { getNotes: vi.fn().mockResolvedValue({ notes: [] }), getWaveformRange: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }), getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }) } as unknown as Api
const waveform = { duration: 10, points: 2, values: [[0, 0], [0, 0]] as [number, number][] }
let harness: HookHarness
let blocks: TimingBlock[]
let selected: number | null
let position: number
let snap: boolean
let stopped: boolean
let playing: boolean
let active: object
const onSelect = vi.fn((index: number) => { selected = index; harness.rerender() })
const onChange = vi.fn()
const onSnapChange = vi.fn()
const trackFocus = vi.fn()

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
  harness = new HookHarness(() => Timeline({ api, songId: 'test', waveform, mutes: defaultMutes, blocks, selected, selectionVersion: 0, editable: true, busy: false, emptyState: 'empty', resetIndices: new Set(), drafts: {}, compact: 'normal', fill: false, pitch: noPitch, problems: [], position, playing, snap, stopped, onSnapChange, onSelect, onChange, onSeek: () => {}, onAddLyrics: () => {}, onShowLyrics: () => {} }))
  await harness.flush()
  ;(labelled('상세 타임라인').props.ref as { current: unknown }).current = {
    getBoundingClientRect: () => ({ width: 1000, left: 10, top: 20 }), clientLeft: 1, clientTop: 1, clientWidth: 1000, clientHeight: 100, focus: trackFocus,
    get ownerDocument() { return { activeElement: active } }, addEventListener: () => {}, removeEventListener: () => {}
  }
}
const elsewhere = {}
const track = () => labelled('상세 타임라인')
const onTrack = (x: number, y: number, extra: object = {}) => { const self = { setPointerCapture: vi.fn() }; return pointer(11 + x, 21 + y, { currentTarget: self, target: self, button: 0, ...extra }) }
const marqueeStyle = () => findElement(harness.tree, (item) => 'data-marquee' in item.props)?.props.style
const count = () => findElement(harness.tree, (item) => item.props.role === 'status' && String(item.props.children).endsWith('선택됨'))?.props.children
const escape = () => { const stopPropagation = vi.fn(); fire(labelled('타임라인'), 'onKeyDownCapture', { key: 'Escape', stopPropagation }); return stopPropagation }
async function marquee(from: [number, number], to: [number, number], extra: object = {}): Promise<void> {
  fire(track(), 'onPointerDown', onTrack(...from, extra)); await harness.flush()
  fire(track(), 'onPointerMove', onTrack(...to, extra)); await harness.flush()
  fire(track(), 'onPointerUp', onTrack(...to, extra)); await harness.flush()
}
async function drag(item: () => Element, from: number, to: number): Promise<void> {
  fire(item(), 'onPointerDown', pointer(from)); await harness.flush()
  fire(item(), 'onPointerMove', pointer(to)); await harness.flush()
}

beforeEach(() => {
  waveform.duration = 10
  vi.useFakeTimers(); vi.clearAllMocks()
  vi.stubGlobal('window', { setTimeout, clearTimeout, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, addEventListener: () => {}, removeEventListener: () => {} })
  blocks = [line(0, 1, 2), line(1, 2.5, 3.5), line(2, 4, 5), line(3, 7, 8)]
  selected = null; position = 0; snap = true; stopped = true; playing = false; active = elsewhere
})
afterEach(() => { harness.unmount(); vi.unstubAllGlobals(); vi.useRealTimers() })

describe('빈 곳을 끌어 블록 고르기', () => {
  it('끌고 있는 상자에 닿은 블록만 묶고, 놓으면 첫 블록을 고른다', async () => {
    await mount()
    await marquee([50, 90], [450, 5])
    expect(grouped()).toEqual([1, 2, 3])
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(0, false)
    expect(marqueeStyle()).toBeUndefined()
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
    fire(track(), 'onPointerDown', onTrack(650, 90)); await harness.flush()
    fire(track(), 'onPointerMove', onTrack(652, 89)); await harness.flush()
    expect(marqueeStyle()).toBeUndefined()
    fire(track(), 'onPointerMove', onTrack(750, 50)); await harness.flush()
    expect(ringed()).toEqual([4])
    expect(marqueeStyle()).toEqual({ left: '65%', width: '10%', top: 50, height: 40 })
    fire(track(), 'onPointerUp', onTrack(750, 50)); await harness.flush()
    expect(selected).toBe(3); expect(grouped()).toEqual([])
  })
  it('타임라인 밖으로 끌면 보이는 곳까지만 고르고, 다른 포인터는 무시한다', async () => {
    blocks = [line(0, 1, 2), line(2, 4, 5), line(4, 9, 14)]; await mount()
    fire(track(), 'onPointerDown', onTrack(300, 90)); await harness.flush()
    fire(track(), 'onPointerMove', onTrack(0, 0, { pointerId: 2 })); await harness.flush()
    expect(marqueeStyle()).toBeUndefined()
    fire(track(), 'onPointerMove', onTrack(1500, -300)); await harness.flush()
    expect(marqueeStyle()).toMatchObject({ left: '30%', width: '70%' }); expect(grouped()).toEqual([3, 5])
    fire(track(), 'onPointerUp', onTrack(0, 0, { pointerId: 2 })); await harness.flush()
    expect(marqueeStyle()).toBeDefined()
  })
  it.each(['Esc', 'onPointerCancel', 'onLostPointerCapture'])('끄는 중 %s로 끊기면 고르던 것을 버리고 전에 고른 묶음을 남긴다', async (how) => {
    await mount(); await marquee([50, 90], [450, 0])
    fire(track(), 'onPointerDown', onTrack(650, 90)); await harness.flush()
    fire(track(), 'onPointerMove', onTrack(950, 0)); await harness.flush()
    expect(ringed()).toEqual([1, 4])
    if (how === 'Esc') expect(escape()).toHaveBeenCalledOnce(); else fire(track(), how, onTrack(950, 0))
    await harness.flush()
    expect(marqueeStyle()).toBeUndefined(); expect(grouped()).toEqual([1, 2, 3]); expect(selected).toBe(0)
    fire(track(), 'onPointerUp', onTrack(950, 0)); await harness.flush()
    expect(grouped()).toEqual([1, 2, 3])
    escape(); await harness.flush(); expect(grouped()).toEqual([])
  })
  it('끄는 중 보는 구간을 옮겨도 시작한 시각부터 고르고, 재생 위치를 따라 쪽을 넘기지 않는다', async () => {
    waveform.duration = 60; blocks = [line(0, 1, 2), line(1, 5, 6), line(3, 25, 26)]
    playing = true; await mount()
    const at = (time: number) => onTrack(time * 50, 0)
    fire(track(), 'onPointerDown', onTrack(25, 95)); await harness.flush()
    fire(track(), 'onPointerMove', at(10)); await harness.flush()
    position = 21; harness.rerender(); await harness.flush()
    expect(marqueeStyle()).toMatchObject({ left: '2.5%', width: '47.5%' }); expect(grouped()).toEqual([1, 2])
    playing = false; harness.rerender(); await harness.flush()
    fire(labelled('보는 구간'), 'onPointerDown', pointer(0)); await harness.flush()
    ;(labelled('곡 전체 미니맵').props.ref as { current: unknown }).current = { getBoundingClientRect: () => ({ width: 600, left: 0 }) }
    fire(labelled('보는 구간'), 'onPointerMove', pointer(170)); await harness.flush()
    expect(grouped()).toEqual([4]); expect(count()).toBe('블록 3개 선택됨')
    fire(track(), 'onPointerUp', at(10)); await harness.flush()
    expect(grouped()).toEqual([4]); expect(count()).toBe('블록 3개 선택됨'); expect(selected).toBe(3)
  })
  it('Shift를 누르고 끌면 고른 것에 더하고, 이미 고른 블록은 그대로 둔다', async () => {
    selected = 3; await mount()
    await marquee([50, 30], [450, 5], { shiftKey: true })
    expect(grouped()).toEqual([1, 3, 4])
    expect(onSelect).not.toHaveBeenCalled()
    await marquee([240, 90], [300, 50], { shiftKey: true })
    expect(grouped()).toEqual([1, 2, 3, 4])
  })
  it('끌지 않고 누르면 묶음만 풀고 고른 블록은 둔다', async () => {
    await mount()
    await marquee([50, 90], [450, 0])
    onSelect.mockClear()
    await marquee([600, 40], [601, 41], { shiftKey: true })
    expect(grouped()).toEqual([1, 2, 3])
    await marquee([600, 40], [601, 41])
    expect(grouped()).toEqual([]); expect(selected).toBe(0); expect(onSelect).not.toHaveBeenCalled()
  })
  it('블록 위나 다른 버튼으로는 상자를 시작하지 않는다', async () => {
    await mount()
    for (const extra of [{ target: {} }, { button: 2 }]) {
      fire(track(), 'onPointerDown', onTrack(50, 90, extra)); await harness.flush()
      fire(track(), 'onPointerMove', onTrack(450, 0)); await harness.flush()
      expect(marqueeStyle()).toBeUndefined()
    }
  })
  it('묶음 밖 블록을 다른 곳에서 고르면 묶음을 푼다', async () => {
    await mount(); await marquee([50, 90], [450, 0])
    selected = 2; harness.rerender(); await harness.flush()
    expect(grouped()).toEqual([1, 2, 3])
    selected = 3; harness.rerender(); await harness.flush()
    expect(grouped()).toEqual([])
  })
  it('누르는 순간 입력 칸에 적던 시각이 저장되면, 바로 끌어도 저장된 시각에서 옮긴다', async () => {
    snap = false; await mount()
    trackFocus.mockImplementationOnce(() => { blocks = blocks.map((block) => block.index === 3 ? line(3, 6, 8) : block); harness.rerender() })
    await drag(() => blockButton(4), 750, 800)
    expect(lastBlocks()[0].chars[0].start).toBeCloseTo(6.5); expect(lastBlocks()[0].chars[0].end).toBeCloseTo(8.5)
  })
  it('묶음에서 잡지 않은 블록의 시각이 저장돼도 저장된 시각에서 함께 옮긴다', async () => {
    snap = false; await mount(); await marquee([50, 90], [450, 0])
    trackFocus.mockImplementationOnce(() => { blocks = blocks.map((block) => block.index === 2 ? line(2, 5, 6) : block); harness.rerender() })
    await drag(() => blockButton(2), 300, 350)
    expect(starts().map((start) => Number(start.toFixed(3)))).toEqual([1.5, 3, 5.5])
  })
  it('누르는 순간 캡처를 잃어 창에서 이동을 받아도 저장된 시각에서 옮긴다', async () => {
    const listeners: Record<string, (event: object) => void> = {}
    vi.stubGlobal('window', { ...window, addEventListener: (type: string, listener: (event: object) => void) => { listeners[type] = listener } })
    snap = false; await mount()
    trackFocus.mockImplementationOnce(() => { blocks = blocks.map((block) => block.index === 3 ? line(3, 6, 8) : block); harness.rerender() })
    fire(blockButton(4), 'onPointerDown', pointer(750)); await harness.flush()
    listeners.pointermove(pointer(800)); await harness.flush()
    expect(lastBlocks()[0].chars[0].start).toBeCloseTo(6.5); expect(lastBlocks()[0].chars[0].end).toBeCloseTo(8.5)
  })
  it('묶음을 끄는 중에는 Esc로 묶음이 풀리지 않는다', async () => {
    snap = false; await mount(); await marquee([50, 90], [450, 0])
    fire(blockButton(2), 'onPointerDown', pointer(300)); fire(blockButton(2), 'onPointerMove', pointer(340)); await harness.flush()
    expect(escape()).not.toHaveBeenCalled(); await harness.flush(); expect(grouped()).toEqual([1, 2, 3])
    fire(blockButton(2), 'onPointerUp', pointer(350)); await harness.flush()
    expect(grouped()).toEqual([1, 2, 3])
    expect(escape()).toHaveBeenCalledOnce(); await harness.flush(); expect(grouped()).toEqual([])
  })
  it('묶인 블록은 좁아서 손잡이가 잡혀도 함께 옮긴다', async () => {
    snap = false; await mount(); await marquee([50, 90], [450, 0])
    await drag(() => labelled('2번째 블록 끝 늘이기'), 350, 400)
    expect(starts().map((start) => Number(start.toFixed(3)))).toEqual([1.5, 3, 4.5])
  })
  it('블록을 포인터로 잡으면 다른 곳에 남은 키보드 초점을 타임라인으로 옮기고, 자기 초점은 지킨다', async () => {
    await mount()
    for (const [element, calls] of [[elsewhere, 1], [capture, 0]] as const) {
      active = element; trackFocus.mockClear()
      fire(blockButton(4), 'onPointerDown', pointer(700)); fire(blockButton(4), 'onPointerCancel', {}); await harness.flush()
      expect(trackFocus).toHaveBeenCalledTimes(calls)
    }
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
  it('보는 구간 밖에 있는 끝에는 붙지 않고, 확대해도 화면에서 8px 안이면 붙는다', async () => {
    blocks = [line(0, 7.46, 8), line(2, 9, 10), line(4, 11, 12)]; waveform.duration = 40; await mount()
    for (let step = 0; step < 2; step += 1) { (find((item) => item.type === IconAction && item.props.label === '확대').props.onClick as () => void)(); await harness.flush() }
    const at = (time: number) => (time - 7.5) * 200
    await drag(() => blockButton(3), at(9), at(9.97))
    expect(lastBlocks()[0].chars[0].end).toBe(11)
    fire(blockButton(3), 'onPointerMove', pointer(at(9.93))); await harness.flush()
    expect(lastBlocks()[0].chars[0].end).toBeCloseTo(10.93)
    fire(blockButton(3), 'onPointerCancel', {})
    await drag(() => labelled('3번째 블록 시작 늘이기'), at(9), at(7.49))
    expect(starts()[0]).toBeCloseTo(7.49, 3)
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
    expect([1, 3, 5].map(place)).toEqual([0, 1, 2].map((step) => [`calc(4% + ${step} * ${half})`, half]))
    expect([2, 4, 6].map(place)).toEqual([0, 1, -1].map((step) => [`calc(66% + ${step} * ${half})`, half]))
    expect(place(7)).toEqual([`calc(4% + 0 * ${half})`, 'max(25%, 28px)'])
  })
  it('네 번째부터는 세 번째 칸을 함께 쓰고, 상자는 화면에 놓인 높이로 고른다', async () => {
    blocks = [line(0, 1, 5), line(2, 2, 6), line(4, 3, 7), line(6, 4, 8)]
    await mount()
    expect(place(7)).toEqual(place(5))
    await marquee([0, 2], [1000, 17]); expect(grouped()).toEqual([]); expect(selected).toBe(0)
    await marquee([0, 2], [1000, 20]); expect(grouped()).toEqual([1, 3])
    await marquee([0, 50], [1000, 33]); expect(grouped()).toEqual([5, 7])
    expect(blockSpan(0, { row: 0, crowded: false }, 80)).toEqual([3.2, 31.2]); expect(blockSpan(1, { row: 1, crowded: true }, 400)).toEqual([314, 364])
  })
})
