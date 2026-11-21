import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { Modal, Stepper, Tabs } from '@thewrong/ui'
import { ApiError, type Api, type Song, type TimingBlock, type TimingProblem } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))

import { EditorScreen } from '@/features/editor/EditorScreen'
import { Timeline } from '@/features/editor/Timeline'
import { LyricsEditor } from '@/features/songs/LyricsEditor'
import { SongDetail } from '@/features/songs/SongDetail'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { TimingEditor } from '@/features/songs/TimingEditor'
import { ExportModal } from '@/features/songs/ExportModal'
import { moveBlock } from '@/features/editor/timelineLogic'

const song: Song = { id: '20261113-abcdef', title: '곡', added_at: null, unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null, background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null }
const row: TimingBlock = { index: 0, key: 'a', occurrence: 0, text: '가나', show: 1, hide: 3, modified: false, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }] }
const wave = { duration: 10, points: 2, values: [[0, 0], [0, 0]] }
const warning: TimingProblem = { index: 0, level: 'warning', code: 'hide_shortened', message: '1번째 블록이 일찍 사라집니다.', seconds: 0.1 }
const error: TimingProblem = { index: 0, level: 'error', code: 'unplaceable', message: '1번째 블록의 표시 시간을 배치할 수 없습니다.' }
let parent: HookHarness | undefined
let child: HookHarness | undefined
let narrow = false
let changeMedia: (() => void) | undefined
let api: Api
let save: ReturnType<typeof vi.fn>
let visible = true
let busy = false
const onBack = vi.fn()
const onChanged = vi.fn()
function element(tree: ReactNode, predicate: (item: Element) => boolean): Element {
  const result = findElement(tree, predicate)
  if (!result) throw new Error('요소가 없습니다.')
  return result
}
function button(tree: ReactNode, label: string): Element { return element(tree, (item) => item.props.children === label && typeof item.props.onClick === 'function') }
function click(item: Element): void { (item.props.onClick as () => void)() }
function renderChild(parentTree: ReactNode, component: typeof Timeline): ReactNode {
  const item = element(parentTree, (entry) => entry.type === component)
  return component(item.props as unknown as Parameters<typeof Timeline>[0])
}

beforeEach(() => {
  vi.useFakeTimers()
  narrow = false; visible = true; busy = false; onBack.mockClear(); onChanged.mockClear()
  vi.stubGlobal('window', { innerHeight: 760, innerWidth: 1200, setTimeout, clearTimeout, requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(fn, 16), cancelAnimationFrame: clearTimeout, matchMedia: () => ({ get matches() { return narrow }, addEventListener: (_: string, callback: () => void) => { changeMedia = callback }, removeEventListener: () => {} }), addEventListener: () => {}, removeEventListener: () => {} })
  save = vi.fn().mockResolvedValue({ blocks: [row], problems: [warning] })
  api = { getTiming: vi.fn().mockResolvedValue({ blocks: [row] }), getEditorTiming: vi.fn().mockResolvedValue({ blocks: [row] }), getWaveform: vi.fn().mockResolvedValue(wave), getWaveformRange: vi.fn().mockResolvedValue({ ...wave, start: 0, end: 10 }), saveTimingBlocks: save, audioUrl: () => '' } as unknown as Api
})
afterEach(() => { child?.unmount(); parent?.unmount(); child = undefined; parent = undefined; changeMedia = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })
async function mount(currentSong: Song = song): Promise<void> {
  parent = new HookHarness(() => EditorScreen({ api, song: currentSong, busy, visible, initialIndex: 0, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true }))
  await parent.flush()
  child = new HookHarness(() => renderChild(parent!.tree, Timeline))
  await child.flush()
}
async function sync(): Promise<void> { await parent!.flush(); child!.rerender(); await child!.flush() }

async function moveKey(): Promise<void> {
  const item = element(child!.tree, (entry) => typeof entry.props['aria-label'] === 'string' && entry.props['aria-label'].startsWith('1번째 블록 가나 0:01.50'))
  ;(item.props.onKeyDown as (event: object) => void)({ key: 'ArrowRight', shiftKey: false, preventDefault: () => {} })
  await sync()
}

describe('편집기 흐름', () => {
  it('키보드로 블록을 옮겨 한 번에 저장하고 경고를 표시한다', async () => {
    await mount(); await moveKey()
    click(button(parent!.tree, '저장')); await sync()
    expect(save).toHaveBeenCalledOnce()
    expect(save.mock.calls[0][1][0].index).toBe(0)
    expect(save.mock.calls[0][1][0].span[0]).toBeCloseTo(1.55)
    expect(save.mock.calls[0][1][0].chars[1][1]).toBeCloseTo(2.55)
    expect(findElement(parent!.tree, (entry) => entry.props.children === warning.message)).toBeDefined()
    expect(onChanged).toHaveBeenCalledOnce()
  })
  it('400 오류는 수정본을 유지하고 블록과 상단에 표시한다', async () => {
    save.mockRejectedValueOnce(new ApiError(400, '저장할 수 없습니다.', [error]))
    await mount(); await moveKey(); click(button(parent!.tree, '저장')); await sync()
    expect(findElement(parent!.tree, (entry) => entry.props.children === error.message)).toBeDefined()
    expect(findElement(parent!.tree, (entry) => entry.props.children === '저장할 수 없습니다.')).toBeDefined()
    expect(button(parent!.tree, '저장').props.disabled).toBe(false)
    const block = element(child!.tree, (entry) => typeof entry.props['aria-label'] === 'string' && entry.props['aria-label'].startsWith('1번째 블록 가나 0:01.55부터 0:02.55까지'))
    expect((block.props.className as string).includes('cursor-grab')).toBe(true)
  })
  it('화면 밖 저장 오류는 요약·미니맵·문제 블록 이동과 접근성 문구로 찾는다', async () => {
    const distant: TimingBlock = { ...row, index: 3, key: 'd', text: '먼 줄', chars: [{ text: '라', start: 75, end: 76 }], output_start: 75, output_end: 76 }
    ;(api.getEditorTiming as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ blocks: [row, distant] })
    ;(api.getWaveform as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ...wave, duration: 100 })
    const dropped: TimingProblem = { index: 3, level: 'error', code: 'override_dropped', message: '4번째 블록도 옮기거나 되돌린 뒤 저장해 주세요.' }
    save.mockRejectedValueOnce(new ApiError(400, '저장할 수 없습니다.', [dropped, error]))
    await mount(); await moveKey(); click(button(parent!.tree, '저장')); await sync()
    expect(findElement(parent!.tree, (entry) => typeof entry.props.children === 'string' && entry.props.children.includes('문제 2개 · 4번째 블록:'))).toBeDefined()
    expect(element(child!.tree, (entry) => entry.props['data-minimap-index'] === 3).props['data-problem-level']).toBe('error')
    expect(findElement(child!.tree, (entry) => typeof entry.props['aria-label'] === 'string' && entry.props['aria-label'].startsWith('4번째 블록 먼 줄'))).toBeUndefined()
    click(button(parent!.tree, '문제 블록으로 이동')); await sync()
    await vi.advanceTimersByTimeAsync(1); await sync()
    expect(element(parent!.tree, (entry) => entry.type === Timeline).props.selected).toBe(3)
    const target = element(child!.tree, (entry) => typeof entry.props['aria-label'] === 'string' && entry.props['aria-label'].startsWith('4번째 블록 먼 줄'))
    expect(target.props['aria-label']).toContain(dropped.message)
    expect(parseFloat((element(child!.tree, (entry) => entry.props['aria-label'] === '보는 구간').props.style as { left: string }).left)).toBeGreaterThan(0)
  })
  it.each([-1, 99])('유효한 블록이 없는 오류 %s에는 번호와 이동 버튼을 표시하지 않는다', async (index) => {
    const invalid: TimingProblem = { index, level: 'error', code: 'invalid_request', message: '요청 내용을 확인해 주세요.' }
    save.mockRejectedValueOnce(new ApiError(400, '저장할 수 없습니다.', [invalid]))
    await mount(); await moveKey(); click(button(parent!.tree, '저장')); await sync()
    expect(findElement(parent!.tree, (entry) => entry.props.children === '문제 1개 · 요청 내용을 확인해 주세요.')).toBeDefined()
    expect(findElement(parent!.tree, (entry) => entry.props.children === '문제 블록으로 이동')).toBeUndefined()
  })
  it('저장 요청 중 편집을 막고 작업 중에는 저장 이유를 표시한다', async () => {
    let finish!: (result: { blocks: TimingBlock[]; problems: TimingProblem[] }) => void
    save.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    await mount(); await moveKey(); click(button(parent!.tree, '저장')); await sync()
    const timeline = element(parent!.tree, (entry) => entry.type === Timeline)
    expect(timeline.props.editable).toBe(false)
    expect(button(parent!.tree, '← 곡 상세').props.disabled).toBe(true)
    finish({ blocks: [row], problems: [] }); await sync()
    busy = true; parent!.rerender(); await sync()
    expect(findElement(parent!.tree, (entry) => entry.props.children === '작업 중에는 저장할 수 없습니다.')).toBeDefined()
    expect(button(parent!.tree, '저장').props.disabled).toBe(true)
  })
  it('미저장 상태에서 곡 상세로 돌아갈 때 확인하고 화면 숨김 시 확인을 취소한다', async () => {
    await mount(); await moveKey(); click(button(parent!.tree, '← 곡 상세')); await sync()
    const dialog = element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '편집기 닫기')
    expect(dialog.props.isOpen).toBe(true); expect(onBack).not.toHaveBeenCalled()
    visible = false; parent!.rerender(); await sync()
    expect(element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '편집기 닫기').props.isOpen).toBe(false)
    expect(onBack).not.toHaveBeenCalled()
  })
  it('글자 경계의 접근성 이름과 키보드 이동을 유지한다', async () => {
    await mount()
    const handle = element(child!.tree, (entry) => entry.props['aria-label'] === '1번째 글자 끝 경계')
    expect(findElement(child!.tree, (entry) => entry.props['aria-label'] === '2번째 글자 시작 경계')).toBeDefined()
    ;(handle.props.onKeyDown as (event: object) => void)({ key: 'ArrowRight', shiftKey: true, preventDefault: () => {} })
    await sync(); click(button(parent!.tree, '저장')); await sync()
    expect(save.mock.calls[0][1][0].chars[0][1]).toBeCloseTo(2.01)
    expect(save.mock.calls[0][1][0].chars[1][0]).toBeCloseTo(2.01)
  })
  it('가사 탭의 편집 Modal은 타이밍 단계를 숨긴 편집기를 연다', async () => {
    await mount()
    click(button(parent!.tree, '가사 편집')); await parent!.flush()
    const lyrics = element(parent!.tree, (entry) => entry.type === LyricsEditor)
    expect(lyrics.props.showTiming).toBe(false)
    expect(element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '가사 편집').props.isOpen).toBe(true)
  })
  it('미저장 타이밍 확인 후 가사가 저장되면 정렬 시작 실패와 무관하게 이전 수정 대기를 버린다', async () => {
    await mount(); await moveKey(); click(button(parent!.tree, '가사 편집')); await sync()
    const confirmation = element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '가사 편집')
    expect(confirmation.props.isOpen).toBe(true)
    click(button(confirmation.props.footer as ReactNode, '열기')); await sync()
    const lyrics = element(parent!.tree, (entry) => entry.type === LyricsEditor)
    ;(lyrics.props.onSaved as (value: Song) => void)({ ...song, status: { ...song.status, alignment: 'stale' } })
    await sync()
    expect(button(parent!.tree, '저장').props.disabled).toBe(true)
  })
  it('1100px 미만에서 설정 서랍을 열고 블록 선택 시 블록 탭을 고른다', async () => {
    await mount(); expect(findElement(parent!.tree, (entry) => entry.props.children === '설정')).toBeUndefined()
    narrow = true; changeMedia?.(); await parent!.flush()
    expect(button(parent!.tree, '설정').props['aria-expanded']).toBe(false)
    const select = element(parent!.tree, (entry) => entry.type === Timeline).props.onSelect as (index: number) => void
    select(0); await parent!.flush()
    expect(button(parent!.tree, '설정').props['aria-expanded']).toBe(true)
    expect(element(parent!.tree, (entry) => entry.type === Tabs).props.value).toBe('block')
    expect(element(parent!.tree, (entry) => entry.props['aria-label'] === '편집기 설정').props.role).toBe('dialog')
  })
  it('늦은 이전 타이밍 조회는 일괄 저장 응답을 덮어쓰지 않는다', async () => {
    await mount(); await moveKey()
    let finish!: (value: { blocks: TimingBlock[] }) => void
    ;(api.getEditorTiming as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    busy = true; parent!.rerender(); await sync()
    busy = false; parent!.rerender(); await sync()
    const saved = moveBlock(row, 0.05, 10)
    save.mockResolvedValueOnce({ blocks: [saved], problems: [] })
    click(button(parent!.tree, '저장')); await sync()
    finish({ blocks: [row] }); await sync()
    const result = element(parent!.tree, (entry) => entry.type === Timeline).props.blocks as TimingBlock[]
    expect(result[0].chars[0].start).toBeCloseTo(1.55)
  })
  it('시작 입력은 첫 글자 시각을 바꾸며 저장 후 같은 값으로 표시한다', async () => {
    save.mockImplementationOnce(async (_id: string, updates: { chars: [number, number][] }[]) => {
      const chars = row.chars.map((char, index) => ({ ...char, start: updates[0].chars[index][0], end: updates[0].chars[index][1] }))
      return { blocks: [{ ...row, show: 0.7, hide: 3.1, chars, modified: true }], problems: [] }
    })
    await mount()
    const start = element(parent!.tree, (entry) => entry.props.label === '줄 시작(첫 글자)')
    expect(start.props.value).toBe(1.5)
    expect((start.props.onCommit as (value: number) => boolean)(1.7)).toBe(true)
    await sync(); click(button(parent!.tree, '저장')); await sync()
    expect(save.mock.calls[0][1][0].span[0]).toBeCloseTo(1.7)
    expect(element(parent!.tree, (entry) => entry.props.label === '줄 시작(첫 글자)').props.value).toBeCloseTo(1.7)
    expect(element(parent!.tree, (entry) => entry.props.label === '줄 끝(마지막 글자)').props.value).toBeCloseTo(2.5)
  })
  it('좁은 창에서 끌기는 서랍을 열지 않고 클릭은 연다', async () => {
    await mount(); narrow = true; changeMedia?.(); await sync()
    const track = element(child!.tree, (entry) => entry.props['aria-label'] === '상세 타임라인')
    ;(track.props.ref as { current: unknown }).current = { getBoundingClientRect: () => ({ width: 100, left: 0 }), addEventListener: () => {}, removeEventListener: () => {} }
    const block = () => element(child!.tree, (entry) => typeof entry.props['aria-label'] === 'string' && entry.props['aria-label'].startsWith('1번째 블록 가나 '))
    const target = { setPointerCapture: vi.fn() }
    const event = (x: number) => ({ pointerId: 1, clientX: x, clientY: 0, currentTarget: target, stopPropagation: () => {}, preventDefault: () => {} })
    ;(block().props.onPointerDown as (event: object) => void)(event(0))
    ;(block().props.onPointerMove as (event: object) => void)(event(10)); await sync()
    expect(button(parent!.tree, '설정').props['aria-expanded']).toBe(false)
    ;(block().props.onPointerUp as (event: object) => void)(event(10)); await sync()
    expect(button(parent!.tree, '설정').props['aria-expanded']).toBe(false)
    ;(block().props.onClick as (event: object) => void)({ detail: 0 }); await sync()
    expect(button(parent!.tree, '설정').props['aria-expanded']).toBe(true)
  })
  it('좁은 창에서 방향키 이동은 서랍을 열지 않는다', async () => {
    await mount(); narrow = true; changeMedia?.(); await sync()
    const block = element(child!.tree, (entry) => typeof entry.props['aria-label'] === 'string' && entry.props['aria-label'].startsWith('1번째 블록 가나 '))
    ;(block.props.onKeyDown as (event: object) => void)({ key: 'ArrowRight', shiftKey: false, preventDefault: () => {} })
    await sync()
    expect(button(parent!.tree, '설정').props['aria-expanded']).toBe(false)
    const moved = element(parent!.tree, (entry) => entry.type === Timeline).props.blocks as TimingBlock[]
    expect(moved[0].chars[0].start).toBeCloseTo(1.55)
  })
  it('가사 없음·정렬 필요·조회 중·조회 실패를 서로 구분한다', async () => {
    busy = true; await mount({ ...song, has_lyrics: false, status: { ...song.status, alignment: 'none' } })
    expect(element(parent!.tree, (entry) => entry.type === Timeline).props.emptyState).toBe('no-lyrics')
    expect(button(child!.tree, '가사 넣기').props.disabled).toBe(true)
    const add = element(parent!.tree, (entry) => entry.type === Timeline).props.onAddLyrics as () => void
    add(); await sync()
    expect(findElement(parent!.tree, (entry) => entry.type === LyricsEditor)).toBeUndefined()
    child!.unmount(); parent!.unmount(); child = undefined; parent = undefined

    busy = false; await mount({ ...song, status: { ...song.status, alignment: 'stale' } })
    expect(element(parent!.tree, (entry) => entry.type === Timeline).props.emptyState).toBe('needs-alignment')
    expect(findElement(child!.tree, (entry) => entry.props.children === '정렬이 필요합니다.')).toBeDefined()
    child!.unmount(); parent!.unmount(); child = undefined; parent = undefined

    ;(api.getEditorTiming as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise(() => {}))
    await mount(); expect(element(parent!.tree, (entry) => entry.type === Timeline).props.emptyState).toBe('loading')
    child!.unmount(); parent!.unmount(); child = undefined; parent = undefined

    ;(api.getEditorTiming as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('조회 실패'))
    await mount(); expect(element(parent!.tree, (entry) => entry.type === Timeline).props.emptyState).toBe('error')
  })
  it('저장된 블록 되돌리기는 타임라인에 복원 예정 표시를 남긴다', async () => {
    ;(api.getEditorTiming as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ blocks: [{ ...row, modified: true }] })
    await mount(); click(button(parent!.tree, '이 블록 되돌리기')); await sync()
    expect(element(child!.tree, (entry) => entry.props['data-reset-pending'] === true).props.className).toContain('border-dashed')
    click(button(parent!.tree, '저장')); await sync()
    expect(save.mock.calls[0][1]).toEqual([{ index: 0 }])
  })
  it('저장 뒤 늦게 나타나는 다음 줄은 노랗게 표시하고 지연 초를 설명한다', async () => {
    const second: TimingBlock = { ...row, index: 1, key: 'b', text: '둘째', show: 1.8, hide: 3.4, chars: [{ text: '나', start: 2, end: 2.8 }] }
    const third: TimingBlock = { ...row, index: 2, key: 'c', text: '셋째', show: 2.55, hide: 4.1, chars: [{ text: '다', start: 2.4, end: 3.5 }] }
    ;(api.getEditorTiming as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ blocks: [row, second, third] })
    const late: TimingProblem = { index: 2, level: 'warning', code: 'late_show', message: '3번째 블록이 0.150초 늦게 나타납니다.', seconds: 0.15 }
    save.mockResolvedValueOnce({ blocks: [moveBlock(row, 0.05, 10), second, third], problems: [late] })
    await mount(); await moveKey(); click(button(parent!.tree, '저장')); await sync()
    const warning = element(child!.tree, (entry) => entry.props['data-problem-level'] === 'warning' && Boolean(findElement(entry.props.children as ReactNode, (item) => typeof item.props['aria-label'] === 'string' && item.props['aria-label'].startsWith('3번째 블록 셋째'))))
    expect(warning.props.className).toContain('bg-amber-100')
    const select = element(parent!.tree, (entry) => entry.type === Timeline).props.onSelect as (index: number, open: boolean) => void
    select(2, true); await sync()
    expect(findElement(parent!.tree, (entry) => entry.props.children === late.message)).toBeDefined()
  })
  it('편집기를 다시 열면 저장된 늦게 나타남이 미니맵과 인스펙터에 표시된다', async () => {
    const first: TimingBlock = { ...row, modified: true, output_start: 30.8, output_end: 31.77, chars: [{ text: '가', start: 30.8, end: 31.77 }] }
    const second: TimingBlock = { ...row, index: 1, key: 'b', text: '둘째', output_start: 31, output_end: 31.3, chars: [{ text: '나', start: 31, end: 31.3 }] }
    const third: TimingBlock = { ...row, index: 2, key: 'c', text: '셋째', output_start: 31.64, output_end: 32.5, chars: [{ text: '다', start: 31.64, end: 32.5 }] }
    ;(api.getEditorTiming as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ blocks: [first, second, third] })
    ;(api.getWaveform as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ ...wave, duration: 60 })
    await mount()
    expect(element(child!.tree, (entry) => entry.props['data-minimap-index'] === 2).props['data-problem-level']).toBe('warning')
    const select = element(parent!.tree, (entry) => entry.type === Timeline).props.onSelect as (index: number, open: boolean) => void
    select(2, true); await sync(); await vi.advanceTimersByTimeAsync(1); await sync()
    expect(findElement(parent!.tree, (entry) => entry.props.children === '3번째 블록이 0.130초 늦게 나타납니다.')).toBeDefined()
    const target = element(child!.tree, (entry) => typeof entry.props['aria-label'] === 'string' && entry.props['aria-label'].startsWith('3번째 블록 셋째'))
    expect(target.props['aria-label']).toContain('0.130초 늦게 나타납니다.')
  })
  it('출력에 배치할 수 없는 자동 줄도 열 때 미니맵과 상세에 빨갛게 보인다', async () => {
    const first: TimingBlock = { ...row, output_start: 1, output_end: 3, chars: [{ text: '가', start: 1, end: 3 }] }
    const second: TimingBlock = { ...row, index: 1, key: 'b', text: '둘째', output_start: 4, output_end: 5, chars: [{ text: '나', start: 4, end: 5 }] }
    const third: TimingBlock = { ...row, index: 2, key: 'c', text: '셋째', output_start: 2, output_end: 2.8, chars: [{ text: '다', start: 2.2, end: 3 }] }
    ;(api.getEditorTiming as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ blocks: [first, second, third] })
    await mount()
    expect(element(child!.tree, (entry) => entry.props['data-minimap-index'] === 2).props['data-problem-level']).toBe('error')
    const target = element(child!.tree, (entry) => typeof entry.props['aria-label'] === 'string' && entry.props['aria-label'].startsWith('3번째 블록 셋째'))
    expect(target.props['aria-label']).toContain('표시 시간을 배치할 수 없습니다.')
  })
  it('파형 조회 실패는 타이밍 조회 성공에 지워지지 않는다', async () => {
    ;(api.getWaveform as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('파형 실패'))
    parent = new HookHarness(() => EditorScreen({ api, song, busy, visible, initialIndex: 0, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true }))
    await parent.flush()
    expect(findElement(parent.tree, (entry) => entry.props.children === '파형을 불러오지 못했습니다.')).toBeDefined()
    expect(findElement(parent.tree, (entry) => entry.type === Timeline)).toBeUndefined()
    expect(element(parent.tree, (entry) => entry.props.label === '줄 시작(첫 글자)').props.disabled).toBe(true)
    expect(element(parent.tree, (entry) => entry.props.label === '줄 끝(마지막 글자)').props.disabled).toBe(true)
    expect(findElement(parent.tree, (entry) => entry.props.children === '파형을 불러오지 못해 시각을 바꿀 수 없습니다.')).toBeDefined()
  })
  it('시각 입력은 잘못된 형식과 곡 범위 오류를 구분한다', async () => {
    await mount()
    const getInput = () => element(parent!.tree, (entry) => entry.props.label === '줄 시작(첫 글자)')
    const input = new HookHarness(() => (getInput().type as (props: Record<string, unknown>) => ReactNode)(getInput().props))
    try {
      await input.flush()
      const enter = async (value: string) => {
        ;(element(input.tree, (entry) => entry.type === 'input').props.onChange as (event: object) => void)({ target: { value } })
        await input.flush()
        ;(element(input.tree, (entry) => entry.type === 'input').props.onBlur as () => void)()
        await input.flush()
      }
      await enter('abc')
      expect(findElement(input.tree, (entry) => entry.props.children === '시각을 분:초 또는 초 형식으로 입력해 주세요.')).toBeDefined()
      await enter('100')
      expect(findElement(input.tree, (entry) => entry.props.children === '곡 범위 안에서 글자마다 20ms 이상이어야 합니다.')).toBeDefined()
    } finally { input.unmount() }
  })
})

describe('기존 화면에서 진입', () => {
  it('이전 곡 작업 오류는 편집기를 새로 열 때 지운다', async () => {
    const running: Song = { ...song, job: { job_id: 'j1', kind: 'make', status: 'running' } }
    api = { ...api, getSong: async () => running, cancelJob: vi.fn().mockRejectedValue(new ApiError(500, '이전 취소 오류')) } as unknown as Api
    parent = new HookHarness(() => SongDetail({ api, id: song.id, visible: true, onBack: () => {}, onPrepare: () => {}, onDeleted: () => {} }))
    await parent.flush()
    child = new HookHarness(() => { const entry = element(parent!.tree, (item) => typeof item.type === 'function' && 'song' in item.props); return (entry.type as (props: Record<string, unknown>) => ReactNode)(entry.props) })
    await child.flush()
    ;(element(child.tree, (item) => item.type === SongJobProgress).props.onCancel as () => void)(); await child.flush()
    expect(findElement(child.tree, (item) => item.props.children === '이전 취소 오류')).toBeDefined()
    click(button(child.tree, '편집기 열기')); await child.flush()
    expect(element(child.tree, (item) => item.type === EditorScreen).props.jobError).toBeNull()
  })
  it('가사 정렬 시작 실패는 편집기 상단과 열린 가사 창에 보인다', async () => {
    api = { ...api, getSong: async () => song, makeSong: vi.fn().mockRejectedValue(new ApiError(500, '정렬 시작 실패')) } as unknown as Api
    parent = new HookHarness(() => SongDetail({ api, id: song.id, visible: true, onBack: () => {}, onPrepare: () => {}, onDeleted: () => {} }))
    await parent.flush()
    child = new HookHarness(() => { const entry = element(parent!.tree, (item) => typeof item.type === 'function' && 'song' in item.props); return (entry.type as (props: Record<string, unknown>) => ReactNode)(entry.props) })
    await child.flush(); click(button(child.tree, '편집기 열기')); await child.flush()
    const editor = new HookHarness(() => EditorScreen(element(child!.tree, (item) => item.type === EditorScreen).props as unknown as Parameters<typeof EditorScreen>[0]))
    try {
      await editor.flush(); click(button(editor.tree, '가사 편집')); await editor.flush()
      await (element(editor.tree, (item) => item.type === LyricsEditor).props.onMake as () => Promise<void>)()
      await child.flush(); editor.rerender(); await editor.flush()
      const modal = element(editor.tree, (item) => item.type === Modal && item.props.title === '가사 편집')
      expect(modal.props.isOpen).toBe(true)
      expect(findElement(modal.props.children as ReactNode, (item) => item.props.children === '정렬 시작 실패')).toBeDefined()
      expect(findElement(editor.tree, (item) => item.type === 'header' && Boolean(findElement(item.props.children as ReactNode, (entry) => entry.props.children === '정렬 시작 실패')))).toBeDefined()
    } finally { editor.unmount() }
  })
  it('편집기 작업 취소 실패가 곡 작업 오류로 전달된다', async () => {
    const running: Song = { ...song, job: { job_id: 'j1', kind: 'make', status: 'running' } }
    api = { ...api, getSong: async () => running, cancelJob: vi.fn().mockRejectedValue(new ApiError(500, '취소 실패')) } as unknown as Api
    parent = new HookHarness(() => SongDetail({ api, id: song.id, visible: true, onBack: () => {}, onPrepare: () => {}, onDeleted: () => {} }))
    await parent.flush()
    child = new HookHarness(() => { const entry = element(parent!.tree, (item) => typeof item.type === 'function' && 'song' in item.props); return (entry.type as (props: Record<string, unknown>) => ReactNode)(entry.props) })
    await child.flush(); click(button(child.tree, '편집기 열기')); await child.flush()
    const editor = element(child.tree, (item) => item.type === EditorScreen)
    const progress = editor.props.jobProgress as Element
    ;(progress.props.onCancel as () => void)(); await child.flush()
    expect(element(child.tree, (item) => item.type === EditorScreen).props.jobError).toBe('취소 실패')
    const screen = new HookHarness(() => EditorScreen(element(child!.tree, (item) => item.type === EditorScreen).props as unknown as Parameters<typeof EditorScreen>[0]))
    try {
      await screen.flush()
      expect(findElement(screen.tree, (item) => item.type === 'header' && Boolean(findElement(item.props.children as ReactNode, (entry) => entry.props.children === '취소 실패')))).toBeDefined()
    } finally { screen.unmount() }
  })
  it('곡 상세에서 보컬 분리 상태에 따라 편집기 버튼을 제공한다', async () => {
    api = { getSong: async () => song } as unknown as Api
    parent = new HookHarness(() => SongDetail({ api, id: song.id, visible: true, onBack: () => {}, onPrepare: () => {}, onDeleted: () => {} }))
    await parent.flush()
    child = new HookHarness(() => { const entry = element(parent!.tree, (item) => typeof item.type === 'function' && 'song' in item.props); return (entry.type as (props: Record<string, unknown>) => ReactNode)(entry.props) })
    await child.flush(); click(button(child.tree, '편집기 열기')); await child.flush()
    expect(findElement(child.tree, (entry) => entry.type === EditorScreen)).toBeDefined()
  })
  it('보컬 분리가 끝나지 않았으면 진입을 막고 이유를 표시한다', async () => {
    api = { getSong: async () => ({ ...song, status: { ...song.status, separation: 'none' } }) } as unknown as Api
    parent = new HookHarness(() => SongDetail({ api, id: song.id, visible: true, onBack: () => {}, onPrepare: () => {}, onDeleted: () => {} }))
    await parent.flush()
    child = new HookHarness(() => { const entry = element(parent!.tree, (item) => typeof item.type === 'function' && 'song' in item.props); return (entry.type as (props: Record<string, unknown>) => ReactNode)(entry.props) })
    await child.flush()
    expect(button(child.tree, '편집기 열기').props.disabled).toBe(true)
    expect(findElement(child.tree, (entry) => entry.props.children === '편집기를 열려면 먼저 보컬 분리를 마쳐 주세요.')).toBeDefined()
  })
  it('옛 타이밍의 미저장을 확인한 뒤 선택 블록을 넘긴다', async () => {
    const open = vi.fn()
    parent = new HookHarness(() => TimingEditor({ api, songId: song.id, busy: false, visible: true, onChanged: () => {}, onOpenEditor: open }))
    await parent.flush()
    const handle = element(parent.tree, (entry) => entry.props['aria-label'] === '1번째 글자 끝 경계')
    ;(handle.props.onKeyDown as (event: object) => void)({ key: 'ArrowRight', shiftKey: false, preventDefault: () => {} })
    await parent.flush(); click(button(parent.tree, '편집기에서 고치기')); await parent.flush()
    const modal = element(parent.tree, (entry) => entry.type === Modal && entry.props.title === '타이밍 버리기')
    expect(modal.props.isOpen).toBe(true); expect(open).not.toHaveBeenCalled()
    click(button(modal.props.footer as ReactNode, '버리고 이동')); await parent.flush()
    expect(open).toHaveBeenCalledWith(0)
  })
  it('옛 타이밍 화면은 strict 조회 오류를 그대로 표시한다', async () => {
    ;(api.getTiming as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new ApiError(400, '가사 3번째 줄의 표시 시간을 배치할 수 없습니다.'))
    parent = new HookHarness(() => TimingEditor({ api, songId: song.id, busy: false, visible: true, onChanged: () => {} }))
    await parent.flush(); await Promise.resolve(); await parent.flush()
    expect(findElement(parent.tree, (entry) => entry.props.children === '가사 3번째 줄의 표시 시간을 배치할 수 없습니다.')).toBeDefined()
    expect(api.getEditorTiming).not.toHaveBeenCalled()
  })
  it('내보내기 가사 편집기에 이동 콜백을 전달한다', async () => {
    const open = vi.fn()
    const stale: Song = { ...song, status: { ...song.status, alignment: 'stale' }, export_defaults: { formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '', resolution: '1280x720', box_opacity: 60, lyrics: true } }
    parent = new HookHarness(() => ExportModal({ api, song: stale, setSong: () => {}, models: null, busy: false, visible: true, error: null, job: { snapshot: null, error: null, lastSequence: 0 }, snapshot: null, onClose: () => {}, onPrepare: () => {}, onMake: async () => {}, onChanged: () => {}, onCancel: () => {}, onExport: async () => false, onOpenEditor: open }))
    await parent.flush()
    expect(element(parent.tree, (entry) => entry.type === LyricsEditor).props.onOpenEditor).toBe(open)
  })
  it('타이밍 숨김 옵션은 가사 편집 단계 목록에서 타이밍을 뺀다', async () => {
    const lyricsApi = { getLyricsEditor: async () => ({ text: '', language: 'ko', ruby: false, format: 'lines', blocks: [] }), parseLyrics: async () => ({ blocks: [], removed_sections: 0, removed_notes: 0, format: 'lines', ruby: false }) } as unknown as Api
    parent = new HookHarness(() => LyricsEditor({ api: lyricsApi, song, busy: false, visible: true, onSaved: () => {}, onMake: async () => {}, onChanged: () => {}, showTiming: false }))
    await parent.flush()
    const stepper = element(parent.tree, (entry) => entry.type === Stepper)
    expect((stepper.props.steps as { id: string }[]).map((step) => step.id)).toEqual(['paste', 'ruby'])
  })
})
