import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { Modal } from '@thewrong/ui'
import { ApiError, type Api, type Song, type SongNotes, type TimingBlock, type VocalNote } from '@/lib/api'
import { findElement, HookHarness } from './hookHarness'

vi.mock('@/components/useParked', () => ({ useParked: () => ({ keep: () => null, show: (content: ReactNode, hidden = false) => <div hidden={hidden}>{content}</div> }) }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const mixer = vi.hoisted(() => ({ playKey: 3, pause: () => {}, controls: { vocals: { enabled: true }, mr: { enabled: true }, original: { enabled: false } } }))
vi.mock('@/features/editor/useMixer', () => ({ useMixer: () => ({ clock: { current: null }, mixer }) }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))
vi.mock('@/components/runningCloseToast', () => ({ warnCloseWhileRunning: vi.fn(), useRunningCloseToast: () => vi.fn() }))
const confirmToast = vi.hoisted(() => vi.fn())
vi.mock('@/components/confirmToast', () => ({ useConfirmToast: () => confirmToast }))
import { EditorScreen } from '@/features/editor/EditorScreen'
import { Monitor } from '@/features/editor/Monitor'
import { LiveVisualizer } from '@/features/editor/live/LiveVisualizer'
import type { LeaveGuard } from '@/features/editor/leaveGuards'
import { Timeline } from '@/features/editor/Timeline'
import { usePitchEditor } from '@/features/editor/usePitchEditor'
import { usePitchFlatten, type PitchFlatten } from '@/features/editor/usePitchFlatten'
import { LyricsEditor } from '@/features/songs/LyricsEditor'
import { timingBlock } from './fixtures'
import { startHolds } from '@/features/editor/startHolds'
import type { AlignWait } from '@/features/editor/useAlignWait'
import { AlignWaitLine } from '@/features/onboarding/AlignWaitLine'

const AUTO: VocalNote[] = [[1, 2, 60], [3, 4, 62]]
const HIGHER: VocalNote[] = [[1, 2, 61], [3, 4, 62]]
const row: TimingBlock = timingBlock({ index: 0, key: 'a', occurrence: 0, text: '가나', show: 1, hide: 3, modified: false, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }] })
const base = { id: 'song', title: '곡', added_at: null, unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null, background: null, note_count: 2, guide_playback_revision: 'a', source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null } as unknown as Song
let harness: HookHarness | undefined
let song: Song
let busy: boolean
let guard: LeaveGuard
let saved: SongNotes
let alignWait: AlignWait | undefined
const onChanged = vi.fn()
const saveNotes = vi.fn()
const saveTimingBlocks = vi.fn()
const getNotes = vi.fn()

beforeEach(() => {
  alignWait = undefined; song = base; busy = false; saved = { notes: AUTO, auto: AUTO, edited: false }
  onChanged.mockReset(); confirmToast.mockReset()
  getNotes.mockReset().mockImplementation(async () => saved)
  saveNotes.mockReset().mockImplementation(async (_id: string, notes: VocalNote[] | null) => ({ notes: notes ?? AUTO, auto: AUTO, edited: notes !== null }))
  saveTimingBlocks.mockReset().mockResolvedValue({ blocks: [row], problems: [] })
  const events = { addEventListener: () => {}, removeEventListener: () => {} }
  vi.stubGlobal('document', { activeElement: null, ...events })
  vi.stubGlobal('window', { innerHeight: 760, innerWidth: 1200, setTimeout, clearTimeout, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, matchMedia: () => ({ matches: false, ...events }), ...events })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

async function flush(): Promise<void> { for (let turn = 0; turn < 4; turn += 1) await harness!.flush() }
async function mount(): Promise<void> {
  const api = { getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }), getEditorTiming: vi.fn().mockResolvedValue({ blocks: [row] }), getNotes, saveNotes, saveTimingBlocks, audioUrl: () => '' } as unknown as Api
  harness = new HookHarness(() => EditorScreen({ api, song, busy, visible: true, initialIndex: 0, reloadKey: null, jobProgress: null, alignWait, onBack: () => {}, onSaved: () => {}, onChanged, onMake: async () => true, onOpenMake: () => {}, onOpenExport: () => {}, registerLeaveGuard: (next: LeaveGuard) => { guard = next; return Object.assign(() => {}, { changed: () => {} }) } }))
  await flush()
}
type TimelineProps = Parameters<typeof Timeline>[0]
const timeline = () => findElement(harness!.tree, (item) => item.type === Timeline)!.props as unknown as TimelineProps
const pitch = () => timeline().pitch
const button = (label: string) => findElement(harness!.tree, (item) => item.props.label === label && typeof item.props.onClick === 'function')!
async function click(label: string): Promise<void> { (button(label).props.onClick as () => void)(); await flush() }
async function editNotes(next: VocalNote[] | null, gesture?: string): Promise<void> { pitch().onChange(next, gesture); await flush() }
async function editTiming(delta = 0.1): Promise<void> { timeline().onChange({ ...row, chars: row.chars.map((char) => ({ ...char, start: char.start + delta, end: char.end + delta })) }); await flush() }
const alert = () => findElement(harness!.tree, (item) => item.props.role === 'alert')?.props.children

it('타이밍과 음정은 한 줄의 이력을 쓰고, 한 번의 끌기는 한 칸이다', async () => {
  await mount()
  expect(pitch()).toMatchObject({ notes: AUTO, edited: false, editable: true, lock: null, semitones: 3 })
  await editTiming()
  await editNotes([[1, 2, 63], AUTO[1]], 'g1'); await editNotes(HIGHER, 'g1')
  expect(pitch().edited).toBe(true)
  await click('실행 취소')
  expect(pitch().notes).toBe(AUTO); expect(Object.keys(timeline().drafts)).toEqual(['0'])
  await click('실행 취소')
  expect(timeline().drafts).toEqual({}); expect(button('실행 취소').props).toMatchObject({ disabled: true, reason: '되돌릴 수정이 없습니다' }); expect(button('다시 실행').props).toMatchObject({ disabled: false, reason: null })
  await click('다시 실행'); await click('다시 실행')
  expect(pitch().notes).toBe(HIGHER); expect(Object.keys(timeline().drafts)).toEqual(['0'])
})

it('끌었다가 제자리로 돌려놓으면 이력에 남지 않고, 이어서 끌면 다시 한 칸이다', async () => {
  await mount()
  await editNotes(HIGHER, 'g1'); await editNotes(AUTO, 'g1')
  expect(button('실행 취소').props.disabled).toBe(true); expect(guard.unsaved?.()).toBe(false)
  await editNotes(HIGHER, 'g1'); await editNotes([[1, 2, 63], AUTO[1]], 'g1')
  await click('실행 취소')
  expect(pitch().notes).toBe(AUTO); expect(button('실행 취소').props.disabled).toBe(true)
})

it('막대를 끄는 동안에는 실행 취소·다시 실행이 듣지 않는다', async () => {
  await mount(); await editNotes(HIGHER)
  pitch().onHold(true); await click('실행 취소'); expect(pitch().notes).toBe(HIGHER)
  pitch().onHold(false); await click('실행 취소'); expect(pitch().notes).toBe(AUTO)
  pitch().onHold(true); await click('다시 실행'); expect(pitch().notes).toBe(AUTO)
})

it('저장하는 동안에는 음정을 고칠 수 없다', async () => {
  let finish: (value: SongNotes) => void = () => {}
  saveNotes.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  await mount(); await editNotes(HIGHER)
  const before = pitch().onChange
  await click('저장'); expect(pitch().editable).toBe(false)
  before([[1, 2, 70], AUTO[1]]); await editNotes([[1, 2, 71], AUTO[1]])
  expect(pitch().notes).toBe(HIGHER)
  finish({ notes: HIGHER, auto: AUTO, edited: true }); await flush()
  expect(pitch()).toMatchObject({ notes: HIGHER, editable: true }); expect(guard.unsaved?.()).toBe(false)
  expect(button('실행 취소').props.disabled).toBe(true)
})

it('음정을 못 저장해 초안이 남으면 음정 이력도 남고, 저장한 타이밍은 되살아나지 않는다', async () => {
  saveNotes.mockRejectedValue(new ApiError(400, '실패'))
  const second: VocalNote[] = [[1, 2, 64], AUTO[1]]
  await mount(); await editNotes(HIGHER); await editTiming(); await editNotes(second); await editTiming(0.2); await editNotes(HIGHER); await click('실행 취소')
  await click('저장')
  expect(timeline().drafts).toEqual({}); expect(pitch().notes).toBe(second)
  await click('실행 취소'); expect(pitch().notes).toBe(HIGHER); expect(timeline().drafts).toEqual({})
  await click('실행 취소'); expect(pitch().notes).toBe(AUTO); expect(timeline().drafts).toEqual({})
  expect(button('실행 취소').props.disabled).toBe(true)
  await click('다시 실행'); await click('다시 실행'); await click('다시 실행')
  expect(pitch().notes).toBe(HIGHER); expect(timeline().drafts).toEqual({}); expect(button('다시 실행').props.disabled).toBe(true)
})

it('가사를 저장하면 타이밍 초안만 비우고 음정 초안과 이력은 남긴다', async () => {
  await mount(); timeline().onAddLyrics(); await flush()
  await editNotes(HIGHER); await editTiming()
  const lyrics = findElement(harness!.tree, (item) => item.type === LyricsEditor)!
  ;(lyrics.props.onSaved as (value: Song) => void)(base); await flush()
  expect(timeline().drafts).toEqual({}); expect(pitch().notes).toBe(HIGHER)
  await click('실행 취소'); expect(pitch().notes).toBe(AUTO); expect(timeline().drafts).toEqual({})
  expect(button('실행 취소').props.disabled).toBe(true)
})

it('저장된 값과 같아지면 저장할 변경이 없다', async () => {
  await mount()
  expect(button('저장').props.disabled).toBe(true); expect(guard.unsaved?.()).toBe(false)
  await editNotes(HIGHER)
  expect(button('저장').props.disabled).toBe(false); expect(button('초기화').props.disabled).toBe(false); expect(guard.unsaved?.()).toBe(true)
  await editNotes(AUTO.map((note): VocalNote => [...note]))
  expect(button('저장').props.disabled).toBe(true); expect(guard.unsaved?.()).toBe(false)
})

it('음정만 고쳤으면 음정만 저장하고 곡을 다시 읽는다', async () => {
  await mount(); await editNotes(HIGHER); await click('저장')
  expect(saveNotes.mock.calls).toEqual([['song', HIGHER]]); expect(saveTimingBlocks).not.toHaveBeenCalled()
  expect(onChanged).toHaveBeenCalledOnce(); expect(guard.unsaved?.()).toBe(false)
  expect(pitch()).toMatchObject({ notes: HIGHER, edited: true })
})

it('자동 음정으로 되돌리기는 자동 음표를 보이고 저장하면 null을 보내며, 실행 취소로 돌아온다', async () => {
  saved = { notes: HIGHER, auto: AUTO, edited: true }
  await mount(); await editNotes(null)
  expect(pitch()).toMatchObject({ notes: AUTO, edited: false })
  await click('실행 취소'); expect(pitch()).toMatchObject({ notes: HIGHER, edited: true })
  await click('다시 실행'); await click('저장')
  expect(saveNotes.mock.calls).toEqual([['song', null]])
  expect(pitch()).toMatchObject({ notes: AUTO, edited: false })
})

it('타이밍만 저장되고 음정이 실패하면 음정 초안과 오류만 남는다', async () => {
  saveNotes.mockRejectedValue(new ApiError(400, '음표가 서로 겹칩니다.'))
  await mount(); await editTiming(); await editNotes(HIGHER)
  const note = guard.beforeSave!(); await flush()
  expect(await note).toBe('반영하지 못한 음정 수정은 프로젝트 파일에 들어가지 않았어요.')
  await flush()
  expect(timeline().drafts).toEqual({}); expect(pitch().notes).toBe(HIGHER); expect(alert()).toBe('음표가 서로 겹칩니다.')
  expect(onChanged).toHaveBeenCalledOnce(); expect(pitch().editable).toBe(true)
  saveNotes.mockResolvedValue({ notes: HIGHER, auto: AUTO, edited: true }); await click('저장')
  expect(saveTimingBlocks).toHaveBeenCalledOnce(); expect(guard.unsaved?.()).toBe(false); expect(alert()).toBeUndefined()
})

it('타이밍 저장이 실패하면 음정은 보내지 않고 둘 다 남긴다', async () => {
  saveTimingBlocks.mockRejectedValue(new ApiError(400, '실패'))
  await mount(); await editTiming(); await editNotes(HIGHER); await click('저장')
  expect(saveNotes).not.toHaveBeenCalled(); expect(onChanged).not.toHaveBeenCalled()
  expect(Object.keys(timeline().drafts)).toEqual(['0']); expect(pitch().notes).toBe(HIGHER)
})

it('떠나기·내보내기·다시 만들기·초기화 확인이 음정을 말한다', async () => {
  const message = () => {
    const modal = findElement(harness!.tree, (item) => item.type === Modal && ['편집기 닫기', '내보내기', '다시 만들기'].includes(item.props.title as string) && item.props.open === true)!
    let text = ''
    findElement(modal.props.children as ReactNode, (item) => { if (typeof item.props.children === 'string' && item.props.children.includes('저장하지')) text = item.props.children; return false })
    ;(modal.props.onClose as () => void)()
    return text
  }
  await mount(); await editNotes(HIGHER)
  void guard.ask!('navigate'); await flush(); expect(message()).toBe('저장하지 않은 음정을 버리고 이동할까요?'); await flush()
  await click('내보내기'); expect(message()).toContain('저장하지 않은 음정은 내보내기에'); await flush()
  await editTiming()
  void guard.ask!('navigate'); await flush(); expect(message()).toBe('저장하지 않은 블록 1개의 타이밍과 음정을 버리고 이동할까요?'); await flush()
  await click('초기화')
  const { message: reset, onConfirm } = confirmToast.mock.calls[0][0] as { message: string; onConfirm: () => void }
  expect(reset).toBe('저장하지 않은 블록 1개와 음정의 수정을 되돌릴까요?')
  onConfirm(); await flush()
  expect(pitch().notes).toBe(AUTO); expect(guard.unsaved?.()).toBe(false)
})

it('만드는 중에는 고칠 수 없고 끝나면 다시 받는다', async () => {
  await mount(); busy = true; song = { ...base, job: { job_id: 'made', kind: 'make', status: 'running' } }; harness!.rerender(); await flush()
  expect(pitch().editable).toBe(false)
  await editNotes(HIGHER); expect(pitch().notes).toBe(AUTO)
  saved = { notes: HIGHER, auto: AUTO, edited: true }; busy = false; song = base; harness!.rerender(); await flush()
  expect(getNotes).toHaveBeenCalledTimes(2); expect(pitch()).toMatchObject({ notes: HIGHER, editable: true })
})

it('음표가 없거나 불러오지 못하면 잠그고, 0개여도 준비됐으면 연다', async () => {
  saved = { notes: [], auto: [], edited: false }; await mount(); expect(pitch().lock).toBeNull()
  song = { ...base, status: { ...base.status, notes: 'stale' } }; harness!.rerender(); await flush()
  expect(pitch().lock).toContain('만들기')
  harness!.unmount(); song = base; getNotes.mockRejectedValue(new ApiError(400, '음표를 읽지 못했습니다.')); await mount()
  expect(pitch()).toMatchObject({ lock: '음표를 읽지 못했습니다.', error: '음표를 읽지 못했습니다.', notes: [] })
  song = { ...base, status: { ...base.status, notes: 'stale' } }; harness!.rerender(); await flush()
  expect(pitch()).toMatchObject({ lock: '만들기를 마치면 음정을 고칠 수 있습니다.', error: null })
})

it('음정을 저장해 곡의 가이드 값이 바뀌면 모니터의 비주얼라이저가 음표를 다시 받는다', async () => {
  await mount()
  const monitorKey = () => findElement(harness!.tree, (item) => item.type === Monitor)!.props.reloadKey as string
  const first = monitorKey()
  await editNotes(HIGHER); expect(monitorKey()).toBe(first)
  await click('저장'); song = { ...base, guide_playback_revision: 'b' }; harness!.rerender(); await flush()
  const second = monitorKey(); expect(second).not.toBe(first)

  const getVisualizerScene = vi.fn(() => new Promise(() => {}))
  const api = { getVisualizerScene, getFont: () => new Promise(() => {}), previewVideoUrl: () => '', previewBackgroundUrl: () => '', previewSubtitles: async () => ({ ass: null }) } as unknown as Api
  const settings = { ...findElement(harness!.tree, (item) => item.type === Monitor)!.props.settings as Parameters<typeof Monitor>[0]['settings'], squareView: 'radar' as const }
  let reloadKey = first
  const revision = () => findElement(monitor.tree, (item) => item.type === LiveVisualizer)!.props.revision as string
  const monitor = new HookHarness(() => Monitor({ api, song, settings, draft: [], semitones: 0, audio: { current: null }, playing: false, position: 0, reloadKey, proxyFailed: false, fontCache: {} as Parameters<typeof Monitor>[0]['fontCache'] }))
  await monitor.flush()
  const live = new HookHarness(() => LiveVisualizer({ api, songId: 'song', square: 'radar', wide: 'off', semitones: 0, opacity: 60, revision: revision(), audio: { current: null }, drawRef: { current: null }, redraw: () => {} }))
  await live.flush(); expect(getVisualizerScene).toHaveBeenCalledTimes(1)
  reloadKey = second; monitor.rerender(); await monitor.flush(); live.rerender(); await live.flush()
  expect(getVisualizerScene).toHaveBeenCalledTimes(2)
  live.unmount(); monitor.unmount()
})

async function flattenTo(notes: VocalNote[]): Promise<void> {
  const flattenNotes = vi.fn().mockResolvedValue({ notes, picked: [] })
  let flatten!: PitchFlatten
  const tools = new HookHarness(() => { flatten = usePitchFlatten(usePitchEditor(pitch()), { api: { flattenNotes } as unknown as Api, songId: 'song', blocks: timeline().blocks, lock: null, shown: true }); return null })
  await tools.flush(); await flatten.run('normal'); await flush(); tools.unmount()
}

it('평탄화는 이력 한 칸이고, 곡 전체가 자동 음정과 같아지면 초안이 사라진다', async () => {
  const flat: VocalNote[] = [[1, 4, 61]]
  await mount(); await flattenTo(flat)
  expect(pitch()).toMatchObject({ notes: flat, edited: true })
  await flattenTo(AUTO.map((note) => [...note] as VocalNote))
  expect(pitch()).toMatchObject({ notes: AUTO, edited: false }); expect(guard.unsaved?.()).toBe(false)
  await click('실행 취소'); expect(pitch().notes).toEqual(flat)
  await click('실행 취소'); expect(pitch().notes).toBe(AUTO); expect(button('실행 취소').props.disabled).toBe(true)
})

it('저장해 둔 고친 음정이 있으면 자동 음정과 같게 평탄화한 결과도 저장할 초안으로 남는다', async () => {
  saved = { notes: HIGHER, auto: AUTO, edited: true }
  await mount(); await flattenTo(AUTO.map((note) => [...note] as VocalNote))
  expect(pitch().notes).toEqual(AUTO); expect(guard.unsaved?.()).toBe(true)
})

it('평탄화에서 알린 오류가 화면에 보인다', async () => {
  await mount(); pitch().onReport('평탄화하지 못했습니다.'); await flush()
  expect(alert()).toBe('평탄화하지 못했습니다.')
})

it('가사 모델을 기다리는 줄을 편집기 위쪽에 보이고, 저장하지 않은 음정이 있으면 만들기를 시작하지 않다가 풀리면 시작한다', async () => {
  const start = vi.fn()
  const wait: AlignWait = { held: true, waitable: true, ready: false, phase: { kind: 'running', progress: 0.62 }, resume: () => {}, start }
  const line = () => findElement(harness!.tree, (item) => item.type === AlignWaitLine)
  await mount(); expect(line()).toBeUndefined()
  alignWait = wait; harness!.rerender(); await flush()
  expect(line()?.props).toMatchObject({ phase: wait.phase, unsaved: false }); expect(start).not.toHaveBeenCalled()
  await editNotes(HIGHER)
  alignWait = { ...wait, ready: true, phase: { kind: 'done' } }; harness!.rerender(); await flush()
  expect(line()?.props.unsaved).toBe(true); expect(start).not.toHaveBeenCalled()
  await click('실행 취소'); expect(start).toHaveBeenCalledOnce()
})

it.each([
  ['편집기 닫기', async () => { void guard.ask('navigate'); await flush() }],
  ['내보내기', () => click('내보내기')]
] as const)('편집기 자체의 「%s」 확인 창이 떠 있는 동안은 저절로 시작하지 않게 막고, 답하면 푼다', async (title, ask) => {
  await mount(); await editTiming(); await ask()
  const shown = findElement(harness!.tree, (item) => item.type === Modal && item.props.title === title && item.props.open === true)!
  expect(startHolds.freeTurn()).toBeNull()
  ;(shown.props.onClose as () => void)(); await flush()
  expect(startHolds.freeTurn()).not.toBeNull()
})
