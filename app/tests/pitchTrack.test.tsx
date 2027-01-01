import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SegmentedControl } from '@thewrong/ui'
import type { Api, VocalNote } from '@/lib/api'
import { defaultMutes } from './fixtures/lanes'
import { timingBlock } from './fixtures'
import { noFlatten, noPitch } from './fixtures/pitch'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/features/theme/theme', async (original) => ({ ...await original<object>(), currentLook: () => ({ theme: 'default', mode: 'light' }) }))
import { PitchTools } from '@/features/editor/PitchTools'
import { PitchTrack } from '@/features/editor/PitchTrack'
import { playbackKey } from '@/features/editor/playbackKeys'
import { Timeline, TimelinePlaceholder } from '@/features/editor/Timeline'
import { TrackSwitch } from '@/features/editor/TrackSwitch'
import { usePitchEditor, type PitchEditor } from '@/features/editor/usePitchEditor'
import { IconAction } from '@/features/songs/IconAction'

const START: VocalNote[] = [[1, 2, 60], [3, 4, 62], [6, 7, 66]]
let harness: HookHarness | undefined
let editor: PitchEditor
let notes: VocalNote[]
let editable: boolean
let silent: boolean
let view: [number, number]
let gestures: number
const onChange = vi.fn()
const onHold = vi.fn()
const onReveal = vi.fn()
const focused: string[] = []
const tones: number[] = []
const contexts: { close: ReturnType<typeof vi.fn> }[] = []

beforeEach(() => {
  notes = START; editable = true; silent = false; view = [0, 10]; gestures = 0; tones.length = 0; contexts.length = 0; focused.length = 0; onHold.mockReset(); onReveal.mockReset()
  onChange.mockReset().mockImplementation((next: VocalNote[] | null) => { if (next) notes = next; harness!.rerender() })
  vi.stubGlobal('AudioContext', class {
    state = 'running'; currentTime = 0; destination = {}; close = vi.fn(async () => {})
    constructor() { contexts.push(this) }
    createOscillator() { return { type: '', frequency: { set value(hertz: number) { tones.push(Math.round(69 + 12 * Math.log2(hertz / 440))) } }, connect: (next: object) => next, start: () => {}, stop: () => {} } }
    createGain() { return { gain: { setValueAtTime: () => {}, linearRampToValueAtTime: () => {} }, connect: (next: object) => next } }
  })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

const find = (predicate: (item: Element) => boolean): Element => {
  const found = findElement(harness!.tree, predicate)
  if (!found) throw new Error('요소를 찾을 수 없습니다.')
  return found
}
const roll = () => find((item) => item.props['aria-label'] === '음정')
const bar = (index: number) => find((item) => typeof item.props['aria-label'] === 'string' && item.props['aria-label'].startsWith(`${index + 1}번째 음 `) && 'aria-pressed' in item.props)
const edge = (index: number, name: string) => find((item) => item.props['aria-label'] === `${index + 1}번째 음 ${name} 늘이기`)
const sharpRows = () => { const rows: number[] = []; findElement(harness!.tree, (item) => { if ('data-sharp-row' in item.props) rows.push(item.props['data-sharp-row'] as number); return false }); return rows }
const surface = { setPointerCapture: vi.fn(), focus: () => { focused.push('roll') }, querySelector: (selector: string) => { const index = /"(\d+)"/.exec(selector)?.[1]; return index !== undefined && notes[Number(index)] ? { focus: () => { focused.push(index) } } : null } }
const pointer = (clientX: number, clientY: number, more: object = {}) => ({ pointerId: 1, button: 0, clientX, clientY, shiftKey: false, target: surface, currentTarget: surface, preventDefault: () => {}, stopPropagation: () => {}, ...more })
const fire = async (item: Element, name: string, event: object) => { (item.props[name] as (event: object) => void)(event); await harness!.flush() }
const press = (item: Element, x: number, y: number, more: object = {}) => fire(item, 'onPointerDown', pointer(x, y, more))
const move = (x: number, y: number) => fire(roll(), 'onPointerMove', pointer(x, y))
const release = (x: number, y: number) => fire(roll(), 'onPointerUp', pointer(x, y))
const picked = () => [...editor.picked].sort()
async function mount(): Promise<void> {
  harness = new HookHarness(() => {
    editor = usePitchEditor({ ...noPitch, notes, editable, semitones: 2, onChange, onHold })
    return PitchTrack({ editor, blocks: [], view, width: 1000, duration: 10, silent, nextGesture: () => `g${gestures += 1}`, onReveal })
  })
  await harness.flush()
  ;(roll().props.ref as { current: unknown }).current = surface
  const rows = find((item) => typeof item.props.className === 'string' && item.props.className.includes('bottom-0') && 'ref' in item.props)
  ;(rows.props.ref as { current: unknown }).current = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 130 }) }
}

describe('막대 끌기', () => {
  it('위아래로 끌면 반음 단위로만 바뀌고, 반음마다 재생 키만큼 옮긴 소리를 들려준다', async () => {
    await mount()
    await press(bar(0), 100, 60)
    expect(tones).toEqual([62])
    await move(102, 62); expect(onChange).not.toHaveBeenCalled()
    await move(140, 40)
    expect(tones).toEqual([62])
    await release(140, 40)
    expect(notes).toEqual([[1.4, 2.4, 60], START[1], START[2]])

    onChange.mockClear()
    await press(bar(0), 100, 60); await move(110, 40); await move(400, 39); await move(400, 30); await release(400, 30)
    expect(notes[0]).toEqual([1.4, 2.4, 63])
    expect(tones).toEqual([62, 62, 64, 65])
    expect(new Set(onChange.mock.calls.map((call) => call[1])).size).toBe(1)
  })
  it('끄는 동안 음역을 바꾸지 않고 손을 떼면 다시 맞춘다', async () => {
    await mount()
    const before = sharpRows()
    await press(bar(2), 600, 60); await move(600, 30)
    expect(notes[2][2]).toBe(69); expect(sharpRows()).toEqual(before)
    await release(600, 30)
    expect(sharpRows()).not.toEqual(before)
  })
  it('여러 개를 골랐으면 함께 움직이고, 움직이지 않고 떼면 누른 것만 남는다', async () => {
    await mount()
    await press(bar(0), 100, 60); await release(100, 60)
    await press(bar(1), 300, 60, { shiftKey: true }); await release(300, 60)
    expect(picked()).toEqual([0, 1])
    await press(bar(1), 300, 60); await move(350, 60); await release(350, 60)
    expect(notes.map(([start]) => start)).toEqual([1.5, 3.5, 6]); expect(picked()).toEqual([0, 1])
    await press(bar(1), 300, 60); await release(300, 60)
    expect(picked()).toEqual([1])
  })
  it('손잡이는 그 음의 길이만 바꾼다', async () => {
    await mount()
    await press(edge(0, '끝'), 200, 60); await move(900, 60); await release(900, 60)
    expect(notes[0]).toEqual([1, 3, 60])
    await press(edge(1, '시작'), 300, 60); await move(900, 60); await release(900, 60)
    expect(notes[1][0]).toBeCloseTo(3.95)
  })
  it('고칠 수 없을 때는 고르기만 되고, 재생 중에는 들려주지 않는다', async () => {
    editable = false; silent = true; await mount()
    await press(bar(0), 100, 60); await move(400, 60); await release(400, 60)
    expect(onChange).not.toHaveBeenCalled(); expect(picked()).toEqual([0])
    expect(tones).toEqual([]); expect(contexts).toHaveLength(0)
  })
  it('떠날 때 소리 장치를 닫는다', async () => {
    await mount(); await press(bar(0), 100, 60); await release(100, 60)
    expect(contexts).toHaveLength(1)
    harness!.unmount(); expect(contexts[0].close).toHaveBeenCalledOnce()
  })
})

describe('빈 곳과 키보드', () => {
  it('빈 곳을 끌면 상자에 닿은 음을 고르고, Shift는 더하며, 누르기만 하면 푼다', async () => {
    await mount()
    await press(roll(), 50, 0); await move(350, 130); await release(350, 130)
    expect(picked()).toEqual([0, 1])
    await press(roll(), 550, 0, { shiftKey: true }); await move(650, 130); await release(650, 130)
    expect(picked()).toEqual([0, 1, 2])
    await press(roll(), 500, 5); await release(500, 5)
    expect(picked()).toEqual([])
  })
  it('두 번 누르면 그 자리와 높이에 음을 더하고 고른다', async () => {
    await mount()
    await fire(roll(), 'onDoubleClick', pointer(500, 5))
    expect(notes[2]).toEqual([5, 5.3, 69]); expect(picked()).toEqual([2])
    await fire(roll(), 'onDoubleClick', pointer(800, 140))
    expect(notes).toHaveLength(4)
  })
  it('화살표로 옮기고 재생 위치 단축키로 새지 않는다', async () => {
    await mount()
    const key = async (name: string, shiftKey = false) => {
      const event = { key: name, shiftKey, metaKey: false, ctrlKey: false, altKey: false, isComposing: false, target: null, defaultPrevented: false, preventDefault() { this.defaultPrevented = true }, stopPropagation: () => {} }
      await fire(bar(1), 'onKeyDown', event)
      expect(playbackKey(event)).toBeNull()
    }
    await key('ArrowUp'); await key('ArrowUp', true)
    expect(notes[1][2]).toBe(75)
    await key('ArrowDown'); expect(notes[1][2]).toBe(74)
    await key('ArrowRight'); expect(notes[1][0]).toBeCloseTo(3.05)
    await key('ArrowLeft', true); expect(notes[1][0]).toBeCloseTo(3.04)
    await key('Delete'); expect(notes).toHaveLength(2)
  })
  it('보이는 구간의 막대만 그린다', async () => {
    view = [2.5, 5]; await mount()
    expect(findElement(harness!.tree, (item) => item.props['data-note-index'] === 0)).toBeUndefined()
    expect(bar(1)).toBeDefined()
  })
  it('맞닿은 같은 높이의 막대만 2px 짧게 그린다', async () => {
    notes = [[1, 2, 60], [2, 3, 60], [3, 4, 62]]; await mount()
    const width = (index: number) => (find((item) => item.props['data-note-index'] === index).props.style as { width: string }).width
    expect(width(0)).toBe('min(10%, max(2px, 10% - 2px))'); expect(width(1)).toBe('10%')
  })
  it('지운 것을 되돌려 음 개수가 달라지면 엉뚱한 음이 골라져 있지 않다', async () => {
    await mount()
    await press(bar(2), 600, 60); await release(600, 60)
    notes = START.slice(0, 2); harness!.rerender(); await harness!.flush()
    expect(picked()).toEqual([])
  })
})

describe('끄는 동안과 초점', () => {
  const keyEvent = (name: string, more: object = {}) => ({ key: name, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...more })
  it('막대를 끄는 동안 지우기·화살표·도구·Esc는 무시하고, 끌기는 이어진다', async () => {
    await mount(); await press(bar(0), 100, 60); await move(130, 60)
    expect(onHold.mock.calls).toEqual([[true]])
    const before = notes; onChange.mockClear()
    for (const name of ['Delete', 'Backspace', 'ArrowUp', 'ArrowRight']) {
      const event = keyEvent(name); await fire(bar(0), 'onKeyDown', event)
      expect(event.preventDefault).toHaveBeenCalled()
    }
    await fire(edge(0, '끝'), 'onKeyDown', keyEvent('ArrowRight'))
    editor.apply({ notes: [], picked: [] }); editor.restore()
    const escape = keyEvent('Escape'); editor.escape(escape as never); await harness!.flush()
    expect(escape.stopPropagation).not.toHaveBeenCalled(); expect(picked()).toEqual([0])
    expect(onChange).not.toHaveBeenCalled(); expect(notes).toBe(before)
    await move(150, 60); await release(150, 60)
    expect(notes[0]).toEqual([1.5, 2.5, 60]); expect(onHold.mock.calls).toEqual([[true], [false]])
    await fire(bar(0), 'onKeyDown', keyEvent('Delete')); expect(notes).toHaveLength(2)
  })
  it('끄는 중에 화면이 사라지면 붙잡은 상태를 푼다', async () => {
    await mount(); await press(bar(0), 100, 60); harness!.unmount()
    expect(onHold.mock.calls.at(-1)).toEqual([false])
  })
  it.each(['onPointerCancel', 'onLostPointerCapture'])('%s 뒤에는 움직여도 따라오지 않는다', async (name) => {
    await mount(); await press(bar(0), 100, 60); await move(130, 60)
    await fire(roll(), name, pointer(130, 60)); onChange.mockClear()
    await move(180, 60); await release(180, 60)
    expect(onChange).not.toHaveBeenCalled(); expect(notes[0][0]).toBeCloseTo(1.3)
    await press(roll(), 50, 0); await move(150, 130); await fire(roll(), name, pointer(150, 130)); await move(650, 130)
    expect(findElement(harness!.tree, (item) => 'data-note-marquee' in item.props)).toBeUndefined()
  })
  it('Esc는 고르던 상자를 먼저, 다음에 고른 것을 푼다', async () => {
    await mount(); await press(bar(0), 100, 60); await release(100, 60)
    await press(roll(), 550, 0); await move(650, 130)
    editor.escape(keyEvent('Escape') as never); await harness!.flush()
    expect(editor.marquee).toBeNull(); expect(picked()).toEqual([0])
    const event = keyEvent('Escape'); editor.escape(event as never); await harness!.flush()
    expect(picked()).toEqual([]); expect(event.stopPropagation).toHaveBeenCalled()
  })
  it('고친 뒤에는 새로 고른 막대로, 고른 것이 없으면 피아노 롤로 초점을 옮긴다', async () => {
    await mount(); expect(focused).toEqual([])
    const use = async (position: number, label: string) => { focused.length = 0; (findElement(PitchTools({ editor, flatten: noFlatten, position, duration: 10 }), (item) => item.type === IconAction && item.props.label === label)!.props.onClick as () => void)(); await harness!.flush(); return [...focused] }
    expect(await use(5, '음표 추가')).toEqual(['2'])
    expect(await use(5.1, '나누기')).toEqual(['3'])
    expect(await use(5, '지우기')).toEqual(['roll'])
    focused.length = 0; harness!.rerender(); await harness!.flush(); expect(focused).toEqual([])
  })
  it('화살표로 옮긴 음과 늘인 끝을 보는 구간이 따라간다', async () => {
    await mount()
    await fire(bar(0), 'onKeyDown', keyEvent('ArrowRight'))
    expect(onReveal.mock.lastCall![0]).toEqual([expect.closeTo(1.05), expect.closeTo(2.05)])
    await fire(edge(0, '끝'), 'onKeyDown', keyEvent('ArrowRight'))
    expect(notes[0]).toEqual([expect.closeTo(1.05), expect.closeTo(2.1), 60])
    expect(onReveal.mock.lastCall![0]).toEqual([expect.closeTo(2.1), expect.closeTo(2.1)])
    await fire(edge(0, '시작'), 'onKeyDown', keyEvent('ArrowLeft', { shiftKey: true }))
    expect(notes[0]).toEqual([expect.closeTo(1.04), expect.closeTo(2.1), 60])
    onReveal.mockClear(); onChange.mockClear()
    await fire(edge(0, '끝'), 'onKeyDown', keyEvent('ArrowUp')); await fire(edge(0, '끝'), 'onKeyDown', keyEvent('ArrowRight', { metaKey: true }))
    expect(onChange).not.toHaveBeenCalled(); expect(onReveal).not.toHaveBeenCalled()
  })
})

describe('도구와 전환', () => {
  const tool = (position: number, label: string): Element => findElement(PitchTools({ editor, flatten: noFlatten, position, duration: 10 }), (item) => item.type === IconAction && item.props.label === label)!
  it('쓸 수 없는 도구는 이유를 달아 잠근다', async () => {
    await mount()
    expect(tool(1.5, '음표 추가').props).toMatchObject({ disabled: true, reason: expect.stringContaining('이미 음이 있습니다') })
    expect(tool(5, '음표 추가').props.disabled).toBe(false)
    for (const label of ['나누기', '합치기', '지우기', '자동 음정으로 되돌리기']) expect(tool(5, label).props.disabled).toBe(true)
    await press(bar(0), 100, 60); await release(100, 60)
    expect(tool(1.5, '나누기').props.disabled).toBe(false); expect(tool(5, '나누기').props.disabled).toBe(true)
    editable = false; harness!.rerender(); await harness!.flush()
    expect(tool(5, '음표 추가').props).toMatchObject({ disabled: true, reason: expect.stringContaining('작업하는 중') })
  })
  const wave = { duration: 40, points: 2, values: [[0, 0], [0, 0]] as [number, number][] }
  const api = { getWaveformRange: async () => wave, getWaveform: async () => wave } as unknown as Api
  const row = timingBlock({ index: 0, key: 'a', occurrence: 0, text: '가', show: 0, hide: 3, modified: false, chars: [{ text: '가', start: 1, end: 2 }] })
  let lock: string | null
  let look: { selected: number | null; compact: 'normal' | 'short'; fill: boolean; detailHeight?: number }
  const mountTimeline = async (): Promise<void> => {
    vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: () => {}, removeEventListener: () => {} })
    harness = new HookHarness(() => Timeline({ api, songId: 's', waveform: wave, mutes: defaultMutes, blocks: [row], ...look, selectionVersion: 0, editable: true, busy: false, emptyState: 'empty', resetIndices: new Set(), drafts: {}, problems: [], pitch: { ...noPitch, notes, lock, onChange }, position: 0, playing: false, snap: true, stopped: true, onSnapChange: () => {}, onSelect: () => {}, onChange: () => {}, onSeek: () => {}, onAddLyrics: () => {}, onShowLyrics: () => {} }))
    await harness.flush()
  }
  const track = () => find((item) => item.props['aria-label'] === '상세 타임라인').props.className as string
  const has = (predicate: (item: Element) => boolean) => findElement(harness!.tree, predicate) !== undefined
  const change = async (mode: string, byPointer = false) => { (find((item) => item.type === TrackSwitch).props.onChange as (mode: string, byPointer: boolean) => void)(mode, byPointer); await harness!.flush() }
  const trackProps = () => find((item) => item.type === PitchTrack).props as unknown as Parameters<typeof PitchTrack>[0]
  beforeEach(() => { lock = null; look = { selected: 0, compact: 'normal', fill: false } })
  it('음정으로 바꾸면 피아노 롤이 나오고 음절 줄과 클립이 숨으며, 잠기면 가사로 돌아온다', async () => {
    await mountTimeline()
    const shown = () => [has((item) => item.type === PitchTrack), has((item) => item.props['aria-label'] === '선택 블록 글자 경계'), has((item) => item.props.label === '클립')]
    expect(shown()).toEqual([false, true, true])
    await change('pitch')
    expect(shown()).toEqual([true, false, false])
    lock = '음표를 불러오지 못했습니다.'; harness!.rerender(); await harness!.flush()
    expect(shown()).toEqual([false, true, true])
    expect(find((item) => item.type === TrackSwitch).props).toMatchObject({ mode: 'lyrics', lock })
  })
  it.each([['normal', 'h-20', 84], ['short', 'h-12', 52]] as const)('음정일 때 음절 줄 자리는 남기고 피아노 롤이 그 위까지 덮는다 (%s)', async (compact, height, covered) => {
    for (const fill of [false, true]) for (const detailHeight of [undefined, 300]) {
      look = { selected: 0, compact, fill, detailHeight }; await mountTimeline()
      const size = () => { const { className, style } = find((item) => 'data-detail-size' in item.props).props; return { className, style } }
      const lyrics = size()
      expect((find((item) => item.props['aria-label'] === '선택 블록 글자 경계').props.className as string).split(' ')).toContain(height)
      expect(track()).toContain(' bottom-0 ')
      await change('pitch')
      expect(size()).toEqual(lyrics)
      expect((find((item) => 'data-syllable-room' in item.props).props.className as string).split(' ')).toContain(height)
      expect(track()).toContain(` -bottom-[${covered}px] `)
      harness!.unmount()
    }
    look = { selected: null, compact, fill: false }; await mountTimeline(); await change('pitch')
    expect(has((item) => 'data-syllable-room' in item.props)).toBe(false); expect(track()).toContain(' bottom-0 ')
  })
  it('마우스로 바꾸면 초점이 피아노 롤이나 상세 타임라인으로 가고, 키보드로 바꾸면 그대로 있다', async () => {
    await mountTimeline()
    const focus = vi.fn(); (find((item) => item.props['aria-label'] === '상세 타임라인').props.ref as { current: unknown }).current = { focus, getBoundingClientRect: () => ({ width: 800 }), addEventListener: () => {}, removeEventListener: () => {} }
    await change('pitch'); expect(trackProps().editor.takeFocus()).toBeNull()
    await change('lyrics'); expect(focus).not.toHaveBeenCalled()
    await change('pitch', true); expect(trackProps().editor.takeFocus()).toBe('roll')
    await change('lyrics', true); expect(focus).toHaveBeenCalledOnce()
  })
  it('전환은 포인터로 눌렀는지를 알리고, 키를 누르면 키보드로 본다', async () => {
    const changed = vi.fn()
    harness = new HookHarness(() => TrackSwitch({ mode: 'lyrics', lock: null, onChange: changed })); await harness.flush()
    const wrapper = () => find((item) => 'onPointerDownCapture' in item.props)
    const choose = () => (find((item) => item.type === SegmentedControl).props.onValueChange as (mode: string) => void)('pitch')
    await fire(wrapper(), 'onPointerDownCapture', {}); choose()
    await fire(wrapper(), 'onKeyDownCapture', {}); choose()
    expect(changed.mock.calls).toEqual([['pitch', true], ['pitch', false]])
  })
  it('보는 구간 밖으로 옮긴 음을 따라 상세 타임라인이 움직인다', async () => {
    await mountTimeline(); await change('pitch')
    expect(trackProps().view).toEqual([0, 20])
    trackProps().onReveal([5, 6]); await harness!.flush(); expect(trackProps().view).toEqual([0, 20])
    trackProps().onReveal([19.5, 20.5]); await harness!.flush()
    const [from, to] = trackProps().view
    expect(from).toBeGreaterThan(0); expect(to).toBeGreaterThan(20.5); expect(to - from).toBeCloseTo(20)
  })
  it('타임라인 어디에 초점이 있어도 Delete는 고른 음을 지우고, Esc는 고른 것을 푼다', async () => {
    await mountTimeline(); await change('pitch')
    const section = () => find((item) => item.props['aria-label'] === '타임라인')
    const event = (key: string) => ({ key, metaKey: false, ctrlKey: false, altKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() })
    await fire(section(), 'onKeyDown', event('Delete')); expect(onChange).not.toHaveBeenCalled()
    trackProps().editor.select([1]); await harness!.flush()
    await fire(section(), 'onKeyDownCapture', event('Escape')); expect(trackProps().editor.picked.size).toBe(0)
    trackProps().editor.select([1]); await harness!.flush()
    const pressed = event('Delete'); await fire(section(), 'onKeyDown', pressed)
    expect(pressed.preventDefault).toHaveBeenCalled(); expect(notes).toEqual([START[0], START[2]])
    trackProps().editor.select([1]); await harness!.flush(); await change('lyrics')
    await fire(section(), 'onKeyDown', event('Delete')); expect(notes).toHaveLength(2)
  })
  it('평탄화 메뉴 안에서 누른 Esc와 Delete는 고른 음을 건드리지 않는다', async () => {
    await mountTimeline(); await change('pitch')
    trackProps().editor.select([1]); await harness!.flush()
    const section = find((item) => item.props['aria-label'] === '타임라인')
    const event = (key: string) => ({ key, metaKey: false, ctrlKey: false, altKey: false, target: { closest: (selector: string) => selector.includes('[role="menu"]') ? {} : null }, preventDefault: vi.fn(), stopPropagation: vi.fn() })
    const escape = event('Escape'); await fire(section, 'onKeyDownCapture', escape); await fire(section, 'onKeyDown', event('Delete'))
    expect(escape.stopPropagation).not.toHaveBeenCalled(); expect([...trackProps().editor.picked]).toEqual([1]); expect(onChange).not.toHaveBeenCalled()
  })
  it('파형 전 자리표시에서도 전환은 잠겨 있다', () => {
    const tree = TimelinePlaceholder({ wave: 'idle', mutes: defaultMutes, fill: false, compact: 'normal' })
    expect(findElement(tree, (item) => item.type === TrackSwitch)?.props.lock).toBeTruthy()
  })
})
