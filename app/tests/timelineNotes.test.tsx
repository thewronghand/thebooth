import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Api, type Song, type SongNotes, type TimingBlock, type VocalNote } from '@/lib/api'
import { defaultMutes } from './fixtures/lanes'
import { noPitch } from './fixtures/pitch'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
import { NoteCanvas } from '@/features/editor/NoteCanvas'
import { Timeline } from '@/features/editor/Timeline'
import { useSongNotes } from '@/features/editor/useSongNotes'
import { timingBlock } from './fixtures'

const row: TimingBlock = timingBlock({ index: 0, key: 'a', occurrence: 0, text: '첫째 줄', show: 1, hide: 4, modified: false, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }] })
const notes: VocalNote[] = [[1.5, 2, 60], [2.1, 2.5, 62]]
const automatic = (value: VocalNote[]): SongNotes => ({ notes: value, auto: value, edited: false })
const waveform = { duration: 10, points: 2, values: [[0, 0], [0, 0]] as [number, number][] }
const FAILED = '음표 결과가 없습니다.'
const getNotes = vi.fn<Api['getNotes']>()
const api = { getNotes, getWaveformRange: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }), getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }) } as unknown as Api
let harness: HookHarness | undefined
let songId = 'one'
let busy = false
let status: Song['status']['notes'] = 'ready'
let receive: (value: SongNotes) => void
let selected: number | null = 0

async function mount(): Promise<void> {
  harness = new HookHarness(() => {
    const loaded = useSongNotes(api, songId, status, busy)
    receive = loaded.receive
    return Timeline({ api, songId, waveform, mutes: defaultMutes, blocks: [row], selected, selectionVersion: 0, editable: !busy, busy, emptyState: 'empty', resetIndices: new Set(), drafts: {}, compact: 'normal', fill: false, problems: [], pitch: { ...noPitch, notes: loaded.value?.notes ?? [], error: loaded.error }, position: 0, playing: false, snap: false, stopped: true, onSnapChange: () => {}, onSelect: () => {}, onChange: () => {}, onSeek: () => {}, onAddLyrics: () => {}, onShowLyrics: () => {} })
  })
  await harness.flush()
}
async function update(): Promise<void> { harness!.rerender(); await harness!.flush() }
const canvas = () => findElement(harness!.tree, (item) => item.type === NoteCanvas)
const failure = () => findElement(harness!.tree, (item) => item.props.role === 'status' && item.props.children === FAILED)

beforeEach(() => {
  songId = 'one'; busy = false; status = 'ready'; selected = 0
  getNotes.mockReset().mockResolvedValue(automatic(notes))
  vi.stubGlobal('window', { setTimeout, clearTimeout, requestAnimationFrame: () => 1, cancelAnimationFrame: () => {}, addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

describe('음절 줄의 음정 막대', () => {
  it('고른 블록의 음절 줄에 음절 줄과 같은 구간의 막대를 깐다', async () => {
    await mount()
    expect(getNotes.mock.calls).toEqual([['one']])
    expect(canvas()?.props.notes).toBe(notes)
    expect(canvas()?.props.view).toEqual([0, 10])
    const zoom = findElement(harness!.tree, (item) => item.props.label === '음절 줄 확대')!
    ;(zoom.props.onClick as () => void)(); await harness!.flush()
    const [from, to] = canvas()!.props.view as [number, number]
    expect(to - from).toBeLessThan(10)
    selected = null; await update()
    expect(canvas()).toBeUndefined()
  })
  it('곡을 바꾸면 새 곡의 음표를 받고, 늦게 온 옛 음표는 쓰지 않는다', async () => {
    let finishOld: (value: SongNotes) => void = () => {}
    getNotes.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve }))
    const next: VocalNote[] = [[0, 1, 70]]
    getNotes.mockResolvedValueOnce(automatic(next))
    await mount()
    songId = 'two'; await update()
    finishOld(automatic(notes)); await harness!.flush()
    expect(getNotes.mock.calls).toEqual([['one'], ['two']])
    expect(canvas()?.props.notes).toBe(next)
  })
  it('저장한 결과를 받은 뒤 늦게 온 옛 응답은 쓰지 않는다', async () => {
    let finishOld: (value: SongNotes) => void = () => {}
    getNotes.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve }))
    await mount()
    const saved: VocalNote[] = [[0, 1, 70]]
    receive(automatic(saved)); await harness!.flush()
    finishOld(automatic(notes)); await harness!.flush()
    expect(canvas()?.props.notes).toBe(saved)
  })
  it('음표가 다시 쓸 수 있게 되면 새로 받아 오류를 지운다', async () => {
    status = 'stale'; getNotes.mockRejectedValueOnce(new ApiError(400, FAILED)); await mount()
    expect(failure()).toBeDefined()
    status = 'ready'; await update()
    expect(failure()).toBeUndefined(); expect(canvas()?.props.notes).toBe(notes)
  })
  it('만들기 중에는 요청하지 않고 끝나면 새로 받는다', async () => {
    busy = true; await mount()
    expect(getNotes).not.toHaveBeenCalled()
    busy = false; await update()
    expect(getNotes).toHaveBeenCalledTimes(1)
    expect(canvas()).toBeDefined()
  })
  it('다시 만든 결과에 음표가 없으면 이전 막대를 지운다', async () => {
    await mount()
    getNotes.mockResolvedValue(automatic([]))
    busy = true; await update(); busy = false; await update()
    expect(getNotes).toHaveBeenCalledTimes(2)
    expect(canvas()).toBeUndefined()
    expect(failure()).toBeUndefined()
  })
  it('다시 받지 못하면 이전 막대를 지우고 이유를 도구줄에 알리며 음절은 그대로 고칠 수 있다', async () => {
    await mount()
    getNotes.mockRejectedValue(new ApiError(400, FAILED))
    busy = true; await update(); busy = false; await update()
    expect(failure()).toBeDefined()
    expect(canvas()).toBeUndefined()
    expect(findElement(harness!.tree, (item) => item.props['aria-label'] === '선택 블록 글자 경계')).toBeDefined()
  })
})
