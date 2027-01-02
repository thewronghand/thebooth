import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Button, Checkbox, DecimalInput, Input, ko, LocaleProvider, Modal, SegmentedControl, Select, Tabs, Tooltip, TruncatedText } from '@thewrong/ui'
import { ApiError, type Api, type LayoutChoice, type Song, type TimingBlock, type TimingProblem } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('@/components/useParked', () => ({ useParked: () => ({ keep: () => null, show: (content: ReactNode, hidden = false) => <div hidden={hidden}>{content}</div> }) }))
vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))
vi.mock('@/hooks/useJobs', () => ({ useJobs: () => ({}), useJobRestart: () => () => {} }))
const warn = vi.hoisted(() => vi.fn())
vi.mock('@/components/runningCloseToast', () => ({ warnCloseWhileRunning: warn, useRunningCloseToast: () => warn }))
const confirmToast = vi.hoisted(() => vi.fn())
const notice = vi.hoisted(() => vi.fn())
vi.mock('@/components/notice', async (importOriginal) => ({ ...await importOriginal<typeof import('@/components/notice')>(), showNotice: notice }))
const confirmKeys = vi.hoisted(() => [] as unknown[])
vi.mock('@/components/confirmToast', () => ({ useConfirmToast: (key: unknown) => { confirmKeys.push(key); return confirmToast } }))

import { LockTip } from '@/components/LockTip'
import { historyKey } from '@/features/editor/editorKeys'
import { RemakeMenu } from '@/features/editor/RemakeMenu'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { HeaderText } from '@/features/editor/HeaderText'
import { Timeline } from '@/features/editor/Timeline'
import { Mixer } from '@/features/editor/Mixer'
import { SeekBar } from '@/features/editor/SeekBar'
import { LyricsEditor, type LyricsDraftStatus } from '@/features/songs/LyricsEditor'
import { BoxOpacityInput } from '@/features/songs/BoxOpacityInput'
import { IconAction } from '@/features/songs/IconAction'
import { moveBlock } from '@/features/editor/timelineLogic'
import { createLeaveGuards, type LeaveGuard, type RegisterLeaveGuard } from '@/features/editor/leaveGuards'
import type { ProjectHandle, ProjectStatus } from '@/features/editor/projectSave'
import { EditorStatus } from '@/features/editor/EditorStatus'
import { LayoutPicker, UprightLayoutPicker } from '@/features/editor/LayoutPicker'
import { ScreenThemePicker } from '@/features/editor/ScreenThemePicker'
import { ThemePopover } from '@/features/theme/ThemePopover'
import { LyricScaleInput } from '@/features/editor/LyricScaleInput'
import { PickSection } from '@/features/editor/PickSection'
import { ViewPicker } from '@/features/editor/ViewPicker'
import { AddSlotFile, RemoveSlotFile } from '@/features/editor/SlotFileActions'
import { VisualizerPicker, type SlotFileControl, type TrackerColorControl } from '@/features/editor/VisualizerPicker'
import type { AreaPick } from '@/features/editor/useAreaPick'
import { OutlineCheck } from '@/features/editor/OutlineCheck'
import type { OutlineArea } from '@/features/editor/outlines'
import type { VisualizerSlots } from '@/features/editor/visualizer'
import { Monitor, MonitorPlaceholder } from '@/features/editor/Monitor'
import type { LaneMutes } from '@/features/editor/LaneHeads'
import { TimelinePlaceholder } from '@/features/editor/Timeline'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { RunningMakeGuard } from '@/features/editor/RunningMakeGuard'
import { exportDefaults, songOf, songSource, timingBlock } from './fixtures'

const song: Song = songOf({ id: '20261113-abcdef', title: '곡', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null })
const row: TimingBlock = timingBlock({ index: 0, key: 'a', occurrence: 0, text: '가나', show: 1, hide: 3, modified: false, chars: [{ text: '가', start: 1.5, end: 2 }, { text: '나', start: 2, end: 2.5 }] })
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
type LandscapeOutlines = NonNullable<Parameters<typeof exportDefaults>[0]>['outlines_off']
const onBack = vi.fn()
const onChanged = vi.fn()
let exportOpen = false
let registerLeaveGuard: RegisterLeaveGuard | undefined
let project: ProjectStatus | undefined
let onSaveProject: (() => void) | undefined
function element(tree: ReactNode, predicate: (item: Element) => boolean): Element {
  const result = findElement(tree, predicate)
  if (!result) throw new Error('요소가 없습니다.')
  return result
}
const isInput = (item: Element): boolean => item.type === 'input' || item.type === Input || item.type === DecimalInput
function typeInto(input: Element, value: string): void {
  if (input.type === DecimalInput) (input.props.onValueChange as (next: string) => void)(value)
  else (input.props.onChange as (event: object) => void)({ target: { value } })
}
function blurWith(input: Element, value: string): void { (input.props.onBlur as (event: object) => void)({ currentTarget: { value } }) }
function button(tree: ReactNode, label: string): Element { return element(tree, (item) => (item.props.children === label || (item.type === IconAction && item.props.label === label)) && typeof item.props.onClick === 'function') }
function click(item: Element): void { (item.props.onClick as () => void)() }
function undoButton(): Element { return button(parent!.tree, '되돌리기') }
async function undo(): Promise<void> { click(undoButton()); await parent!.flush(); await parent!.flush() }
function savedDefaults(updateSong: ReturnType<typeof vi.fn>): object { return Object.assign({}, ...updateSong.mock.calls.map(([, patch]) => (patch as { export_defaults: object }).export_defaults)) as object }
function heldSaves(): { updateSong: ReturnType<typeof vi.fn>; finish: (index: number) => Promise<void>; fail: (index: number) => Promise<void>; patches: () => unknown[] } {
  const pending: { resolve: (song: Song) => void; reject: (reason: Error) => void }[] = []
  const updateSong = vi.fn().mockImplementation(() => new Promise<Song>((resolve, reject) => { pending.push({ resolve, reject }) }))
  const settle = async () => { await parent!.flush(); await parent!.flush() }
  return {
    updateSong,
    finish: (index) => { pending[index].resolve(song); return settle() },
    fail: (index) => { pending[index].reject(new Error('저장 오류')); return settle() },
    patches: () => updateSong.mock.calls.map(([, patch]) => patch as unknown)
  }
}
function selectNamed(name: string): Element { return element(parent!.tree, (item) => item.type === Select && (item.props['aria-label'] === name || item.props.label === name)) }
async function pickIn(name: string, value: string): Promise<void> { (selectNamed(name).props.onValueChange as (value: string) => void)(value); await parent!.flush() }
function monitorSettings(): Record<string, unknown> { return element(parent!.tree, (item) => item.type === Monitor).props.settings as Record<string, unknown> }
function visualizerPicker(): Element { return element(parent!.tree, (item) => item.type === VisualizerPicker) }
function pickedViews(): VisualizerSlots { return visualizerPicker().props.slots as VisualizerSlots }
function chooseViews(views: Partial<VisualizerSlots>): void { (visualizerPicker().props.onChange as (slots: VisualizerSlots) => void)({ ...pickedViews(), ...views }) }
function lockReason(label: string): unknown { return element(parent!.tree, (item) => item.type === LockTip && findElement(item.props.children as ReactNode, (child) => child.props['aria-label'] === label || child.props.label === label) !== undefined).props.reason }
function renderChild(parentTree: ReactNode, component: typeof Timeline): ReactNode {
  const item = element(parentTree, (entry) => entry.type === component)
  return component(item.props as unknown as Parameters<typeof Timeline>[0])
}

beforeEach(() => {
  vi.useFakeTimers()
  confirmToast.mockReset(); notice.mockReset(); confirmKeys.length = 0
  narrow = false; visible = true; busy = false; exportOpen = false; registerLeaveGuard = undefined; project = undefined; onSaveProject = undefined; onBack.mockClear(); onChanged.mockClear()
  vi.stubGlobal('document', { activeElement: null, addEventListener: () => {}, removeEventListener: () => {} })
  vi.stubGlobal('window', { innerHeight: 760, innerWidth: 1200, setTimeout, clearTimeout, requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(fn, 16), cancelAnimationFrame: clearTimeout, matchMedia: () => ({ get matches() { return narrow }, addEventListener: (_: string, callback: () => void) => { changeMedia = callback }, removeEventListener: () => {} }), addEventListener: () => {}, removeEventListener: () => {} })
  save = vi.fn().mockResolvedValue({ blocks: [row], problems: [warning] })
  api = { getTiming: vi.fn().mockResolvedValue({ blocks: [row] }), getEditorTiming: vi.fn().mockResolvedValue({ blocks: [row] }), getWaveform: vi.fn().mockResolvedValue(wave), getNotes: vi.fn().mockResolvedValue({ notes: [] }), getWaveformRange: vi.fn().mockResolvedValue({ ...wave, start: 0, end: 10 }), saveTimingBlocks: save, updateSong: vi.fn(async () => song), audioUrl: () => '' } as unknown as Api
})
afterEach(() => { child?.unmount(); parent?.unmount(); child = undefined; parent = undefined; changeMedia = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })
async function mount(currentSong: Song | (() => Song) = song): Promise<void> {
  const songOf = typeof currentSong === 'function' ? currentSong : () => currentSong
  parent = new HookHarness(() => EditorScreen({ api, song: songOf(), busy, visible, exportOpen, initialIndex: 0, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true, registerLeaveGuard, project, onSaveProject }))
  await parent.flush()
  child = new HookHarness(() => renderChild(parent!.tree, Timeline))
  await child.flush()
}
function focusInput(onBlur: () => void): ReturnType<typeof vi.fn> {
  const blur = vi.fn(onBlur)
  class FakeElement { blur = blur }
  vi.stubGlobal('HTMLElement', FakeElement)
  vi.stubGlobal('document', { activeElement: new FakeElement() })
  return blur
}
async function sync(): Promise<void> { await parent!.flush(); child!.rerender(); await child!.flush() }
type HeaderProps = Parameters<typeof HeaderText>[0]
function header(name: string): HeaderProps { return element(parent!.tree, (entry) => entry.type === HeaderText && entry.props['aria-label'] === name).props as unknown as HeaderProps }
async function openHeader(name: string): Promise<{ type: (value: string) => void; commit: () => void; cancel: () => void }> {
  header(name).onEditingChange!(true); await parent!.flush()
  const { editing, value: original } = header(name)
  if (!editing) throw new Error('편집이 열리지 않았습니다.')
  let draft = original
  const close = () => header(name).onEditingChange!(false)
  return {
    type: (value) => { draft = value; header(name).onDraftChange!(value) },
    commit: () => { if (draft === original) close(); else void Promise.resolve(header(name).onCommit(draft)).then((saved) => { if (saved !== false) close() }) },
    cancel: close
  }
}
function reset(): void {
  confirmToast.mockClear()
  click(button(parent!.tree, '초기화'))
  expect(confirmToast).toHaveBeenCalledOnce()
  ;(confirmToast.mock.calls[0][0] as { onConfirm: () => void }).onConfirm()
}

function captureWindow(): (name: string, event: object) => void {
  const listeners = new Map<string, Set<(event: object) => void>>()
  const target = { addEventListener: (name: string, handler: (event: object) => void) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)!.add(handler) }, removeEventListener: (name: string, handler: (event: object) => void) => { listeners.get(name)?.delete(handler) } }
  vi.stubGlobal('window', { ...window, ...target }); vi.stubGlobal('document', { ...document, ...target })
  return (name, event) => { for (const handler of [...(listeners.get(name) ?? [])]) handler(event) }
}
async function moveKey(): Promise<void> {
  const item = element(child!.tree, (entry) => typeof entry.props['aria-label'] === 'string' && entry.props['aria-label'].startsWith('1번째 블록 가나 0:01.50'))
  ;(item.props.onKeyDown as (event: object) => void)({ key: 'ArrowRight', shiftKey: false, preventDefault: () => {} })
  await sync()
}

describe('편집기 흐름', () => {
  it('실행 취소와 다시 실행은 편집을 한 단계씩 오가고 저장하면 기록을 비운다', async () => {
    await mount()
    expect(button(parent!.tree, '실행 취소').props.disabled).toBe(true)
    const blockButton = () => element(child!.tree, (entry) => typeof entry.props['aria-label'] === 'string' && entry.props['aria-label'].startsWith('1번째 블록 가나 '))
    const changed = () => blockButton().props['aria-label'] as string
    for (let index = 0; index < 2; index += 1) { (blockButton().props.onKeyDown as (event: object) => void)({ key: 'ArrowRight', shiftKey: false, preventDefault: () => {} }); await sync() }
    expect(changed()).toContain('0:01.60')
    click(button(parent!.tree, '실행 취소')); await sync()
    expect(changed()).toContain('0:01.55')
    click(button(parent!.tree, '실행 취소')); await sync()
    expect(changed()).toContain('0:01.50')
    expect(button(parent!.tree, '저장').props.disabled).toBe(true)
    expect(button(parent!.tree, '실행 취소').props.disabled).toBe(true)
    click(button(parent!.tree, '다시 실행')); await sync()
    expect(changed()).toContain('0:01.55')
    click(button(parent!.tree, '저장')); await sync()
    expect(button(parent!.tree, '실행 취소').props.disabled).toBe(true)
    expect(button(parent!.tree, '다시 실행').props.disabled).toBe(true)
  })
  it('끌기 한 번의 여러 변경은 실행 취소 한 단계다', async () => {
    await mount()
    const timeline = element(parent!.tree, (entry) => entry.type === Timeline)
    const onChange = timeline.props.onChange as (block: TimingBlock, gesture?: string) => void
    const moved = (amount: number): TimingBlock => ({ ...row, chars: row.chars.map((char) => ({ ...char, start: char.start + amount, end: char.end + amount })) })
    onChange(moved(0.1), 'g1'); await sync()
    onChange(moved(0.2), 'g1'); await sync()
    onChange(moved(0.3), 'g2'); await sync()
    click(button(parent!.tree, '실행 취소')); await sync()
    click(button(parent!.tree, '실행 취소')); await sync()
    expect(button(parent!.tree, '저장').props.disabled).toBe(true)
  })
  it('창의 단축키로 실행 취소·다시 실행하고, 입력 칸에서는 가로채지 않으며, 새 편집은 다시 실행을 지운다', async () => {
    const fire = captureWindow()
    await mount(); await moveKey()
    const press = async (key: string, mods: { shiftKey?: boolean; target?: object } = {}) => {
      const preventDefault = vi.fn()
      const mac = /Mac/i.test(navigator.platform || navigator.userAgent)
      fire('keydown', { key, ctrlKey: !mac, metaKey: mac, altKey: false, shiftKey: mods.shiftKey ?? false, target: mods.target ?? null, preventDefault })
      await sync()
      return preventDefault
    }
    expect(await press('z', { target: { tagName: 'INPUT' } })).not.toHaveBeenCalled()
    expect(button(parent!.tree, '저장').props.disabled).toBe(false)
    expect(await press('z')).toHaveBeenCalled()
    expect(button(parent!.tree, '저장').props.disabled).toBe(true)
    expect(button(parent!.tree, '다시 실행').props.disabled).toBe(false)
    await moveKey()
    expect(button(parent!.tree, '다시 실행').props.disabled).toBe(true)
    await press('z')
    if (/Mac/i.test(navigator.platform || navigator.userAgent)) await press('z', { shiftKey: true }); else await press('y')
    expect(button(parent!.tree, '저장').props.disabled).toBe(false)
  })
  it.each(['내보내기 창', '키 전환 창', '저장 중'] as const)('%s에는 실행 취소 단축키를 무시한다', async (state) => {
    const fire = captureWindow()
    exportOpen = state === '내보내기 창'
    if (state === '저장 중') save.mockReturnValueOnce(new Promise(() => {}))
    await mount(); await moveKey()
    if (state === '키 전환 창') { (element(parent!.tree, (item) => item.type === Mixer).props.onKeyOpenChange as (open: boolean) => void)(true); await sync() }
    if (state === '저장 중') { click(button(parent!.tree, '저장')); await sync() }
    const mac = /Mac/i.test(navigator.platform || navigator.userAgent)
    fire('keydown', { key: 'z', ctrlKey: !mac, metaKey: mac, altKey: false, shiftKey: false, target: null, preventDefault: () => {} })
    await sync()
    expect(button(parent!.tree, '다시 실행').props.disabled).toBe(true)
    expect(findElement(child!.tree, (entry) => typeof entry.props['aria-label'] === 'string' && entry.props['aria-label'].startsWith('1번째 블록 가나 0:01.55'))).toBeDefined()
  })
  it('입력 칸 밖에서 ←/→는 5초씩 옮기고, Space는 포커스된 버튼을 누르지 않게 막는다', async () => {
    const fire = captureWindow()
    await mount()
    const press = async (key: string, target: object | null = null) => {
      const preventDefault = vi.fn()
      fire('keydown', { key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, target, preventDefault })
      fire('keyup', { key, target })
      await sync()
      return preventDefault
    }
    const seekPosition = () => element(parent!.tree, (item) => item.type === SeekBar).props.position
    const focused = { tagName: 'BUTTON', closest: () => null }
    expect(await press('ArrowRight', focused)).toHaveBeenCalled()
    expect(seekPosition()).toBe(5)
    await press('ArrowRight'); await press('ArrowRight')
    expect(seekPosition()).toBe(10)
    await press('ArrowLeft')
    expect(seekPosition()).toBe(5)
    expect(await press('ArrowLeft', { tagName: 'INPUT', type: 'text' })).not.toHaveBeenCalled()
    expect(await press('ArrowLeft', { tagName: 'BUTTON', closest: (selector: string) => selector.includes('[role="tab"]') ? {} : null })).not.toHaveBeenCalled()
    expect(seekPosition()).toBe(5)
    expect(await press(' ', focused)).toHaveBeenCalled()
    expect(await press(' ', { tagName: 'INPUT', type: 'range' })).toHaveBeenCalled()
    expect(await press(' ', { tagName: 'TEXTAREA' })).not.toHaveBeenCalled()
    expect(await press(' ', { tagName: 'INPUT', type: 'checkbox' })).not.toHaveBeenCalled()
    expect(await press(' ', { tagName: 'BUTTON', closest: (selector: string) => selector.includes('[role="dialog"]') ? {} : null })).not.toHaveBeenCalled()
  })
  it('실행 취소 단축키는 운영체제에 맞는 조합만 받는다', () => {
    const key = (value: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey', boolean>> = {}) => ({ key: value, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods })
    expect(historyKey(key('z', { metaKey: true }), true)).toBe('undo')
    expect(historyKey(key('Z', { metaKey: true, shiftKey: true }), true)).toBe('redo')
    expect(historyKey(key('z', { ctrlKey: true }), true)).toBeNull()
    expect(historyKey(key('z', { ctrlKey: true }), false)).toBe('undo')
    expect(historyKey(key('y', { ctrlKey: true }), false)).toBe('redo')
    expect(historyKey(key('y', { metaKey: true }), true)).toBeNull()
    expect(historyKey(key('z'), false)).toBeNull()
    expect(historyKey(key('z', { ctrlKey: true, altKey: true }), false)).toBeNull()
  })
  it('재생 음원 선택 대신 믹서가 표시된다', async () => {
    await mount()
    expect(findElement(parent!.tree, (entry) => entry.props['aria-label'] === '재생 음원')).toBeUndefined()
    expect(findElement(parent!.tree, (entry) => entry.type === Mixer)).toBeDefined()
  })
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
    expect(findElement(parent!.tree, (entry) => entry.type === TruncatedText && String(entry.props.children).includes('문제 2개 · 4번째 블록:'))).toBeDefined()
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
    expect(findElement(parent!.tree, (entry) => entry.type === TruncatedText && entry.props.children === '문제 1개 · 요청 내용을 확인해 주세요.')).toBeDefined()
    expect(findElement(parent!.tree, (entry) => entry.props.children === '문제 블록으로 이동')).toBeUndefined()
  })
  it('저장 요청 중 편집을 막고 작업 중에는 저장 이유를 표시한다', async () => {
    let finish!: (result: { blocks: TimingBlock[]; problems: TimingProblem[] }) => void
    save.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    await mount(); await moveKey(); click(button(parent!.tree, '저장')); await sync()
    const timeline = element(parent!.tree, (entry) => entry.type === Timeline)
    expect(timeline.props.editable).toBe(false)
    expect(button(parent!.tree, '시작 화면').props.disabled).toBe(true)
    finish({ blocks: [row], problems: [] }); await sync()
    busy = true; parent!.rerender(); await sync()
    expect(button(parent!.tree, '저장').props).toMatchObject({ disabled: true, reason: '작업 중에는 저장할 수 없습니다' })
  })
  it('저장 버튼은 프로젝트 파일만 저장 안 된 상태에서도 켜지고, 타이밍 저장 대신 프로젝트 저장을 부른다', async () => {
    onSaveProject = vi.fn()
    project = { path: '/docs/곡.booth', title: '곡', dirty: true }
    await mount()
    expect(button(parent!.tree, '저장').props).toMatchObject({ disabled: false, reason: null })
    click(button(parent!.tree, '저장')); await sync()
    expect(onSaveProject).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
    project = { ...project, dirty: false }; parent!.rerender(); await sync()
    expect(button(parent!.tree, '저장').props).toMatchObject({ disabled: true, reason: '저장할 변경이 없습니다' })
    await moveKey()
    click(button(parent!.tree, '저장')); await sync()
    expect(onSaveProject).toHaveBeenCalledTimes(2)
  })
  it('입력칸에 적고 아직 반영하지 않은 제목·시각도 저장할 변경으로 본다', async () => {
    onSaveProject = vi.fn()
    project = { path: '/docs/곡.booth', title: '곡', dirty: false }
    await mount()
    const disabled = () => button(parent!.tree, '저장').props.disabled
    expect(disabled()).toBe(true)
    const title = await openHeader('곡 제목'); await sync()
    expect(disabled()).toBe(true)
    const type = async (value: string) => { title.type(value); await sync() }
    await type('새 제목')
    expect(disabled()).toBe(false)
    await type(song.title)
    expect(disabled()).toBe(true)
    const start = element(parent!.tree, (entry) => entry.props.label === '줄 시작(첫 글자)')
    ;(start.props.onInputDraft as (key: string, draft: string | null) => void)('block-start', '0:01.6'); await sync()
    expect(disabled()).toBe(false)
    ;(start.props.onInputDraft as (key: string, draft: string | null) => void)('block-start', null); await sync()
    expect(disabled()).toBe(true)
  })
  it('작업 중에는 프로젝트만 저장할 수 있고, 저장 안 한 타이밍이 있으면 저장 버튼을 잠근다', async () => {
    onSaveProject = vi.fn()
    project = { path: '/docs/곡.booth', title: '곡', dirty: true }
    await mount(); await moveKey()
    busy = true; parent!.rerender(); await sync()
    expect(button(parent!.tree, '저장').props).toMatchObject({ disabled: true, reason: '작업 중에는 저장할 수 없습니다' })
    busy = false; parent!.rerender(); await sync()
    reset(); await sync()
    busy = true; parent!.rerender(); await sync()
    expect(button(parent!.tree, '저장').props.disabled).toBe(false)
  })
  it('초기화는 확인 토스트에서 고른 뒤에만 되돌리고, 그사이 저장이 시작됐으면 되돌리지 않는다', async () => {
    let fail!: (reason: unknown) => void
    save.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject }))
    await mount(); await moveKey()
    click(button(parent!.tree, '초기화')); await sync()
    expect(confirmToast).toHaveBeenCalledOnce()
    expect(confirmToast.mock.calls[0][0]).toMatchObject({ message: '저장하지 않은 블록 1개의 수정을 되돌릴까요?', action: '초기화' })
    expect(button(parent!.tree, '저장').props.disabled).toBe(false)
    click(button(parent!.tree, '저장')); await sync()
    ;(confirmToast.mock.calls[0][0] as { onConfirm: () => void }).onConfirm(); await sync()
    fail(new Error('저장 실패')); await sync()
    expect(button(parent!.tree, '저장').props.disabled).toBe(false)
    reset(); await sync()
    expect(button(parent!.tree, '저장').props.disabled).toBe(true)
  })
  it('초기화 확인은 수정이 바뀌거나 편집기가 숨으면 닫히도록 그 기준을 넘긴다', async () => {
    await mount()
    const before = confirmKeys.at(-1)
    expect(before).toEqual({ timing: {}, notes: undefined })
    await moveKey()
    const edited = confirmKeys.at(-1)
    expect(edited).not.toBe(before); expect(Object.keys((edited as { timing: object }).timing)).toHaveLength(1)
    visible = false; parent!.rerender(); await sync()
    expect(confirmKeys.at(-1)).toBeNull()
  })
  it('미저장 상태에서 곡 상세로 돌아갈 때 확인하고 화면 숨김 시 확인을 취소한다', async () => {
    await mount(); await moveKey(); click(button(parent!.tree, '시작 화면')); await sync()
    const dialog = element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '편집기 닫기')
    expect(dialog.props.open).toBe(true); expect(onBack).not.toHaveBeenCalled()
    visible = false; parent!.rerender(); await sync()
    expect(element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '편집기 닫기').props.open).toBe(false)
    expect(onBack).not.toHaveBeenCalled()
  })
  it('떠나기 확인 체인에 등록하면 저장 안 한 타이밍을 체인에서 묻고, 시작 화면 버튼은 체인(onBack)으로 넘긴다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    await mount()
    await expect(guards.confirm()).resolves.toBe(true)
    await moveKey()
    const first = guards.confirm(); await sync(); await sync()
    const dialog = () => element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '편집기 닫기')
    expect(dialog().props.open).toBe(true)
    click(element(dialog().props.footer as ReactNode, (entry) => entry.props.children === '취소' && typeof entry.props.onClick === 'function'))
    await expect(first).resolves.toBe(false)
    await sync()
    const second = guards.confirm(); await sync(); await sync()
    click(element(dialog().props.footer as ReactNode, (entry) => entry.props.children === '버리고 이동' && typeof entry.props.onClick === 'function'))
    await expect(second).resolves.toBe(true)
    await sync()
    click(button(parent!.tree, '시작 화면')); await sync()
    expect(onBack).toHaveBeenCalledOnce()
    expect(dialog().props.open).toBe(false)
    parent!.unmount(); parent = undefined
    await expect(guards.confirm()).resolves.toBe(true)
  })
  it('타이밍 저장 중에는 체인이 이유와 함께 막는다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    let finish!: (value: unknown) => void
    save.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    await mount(); await moveKey(); click(button(parent!.tree, '저장')); await sync()
    await expect(guards.confirm()).resolves.toEqual({ blocked: expect.stringContaining('저장하는 중') })
    finish({ blocks: [row], problems: [] }); await sync()
    await expect(guards.confirm()).resolves.toBe(true)
  })
  it('만들기 진행 중 확인과 같은 체인에 있어도, 편집기의 다른 확인 창이 떠 있거나 편집한 내용을 저장하는 중이면 진행 중 확인 없이 먼저 막고, 아니면 진행 중 → 타이밍 순으로 묻는다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    const running = new HookHarness(() => RunningMakeGuard({ job: 'make-1', registerLeaveGuard: guards.register, onCancel: () => {} }))
    try {
      await running.flush()
      await mount(); await moveKey()
      const settle = async () => { for (let i = 0; i < 3; i += 1) { await sync(); await running.flush() } }
      const runningDialog = () => element(running.tree, (entry) => entry.type === Modal)
      const editorDialog = () => findElement(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '편집기 닫기')
      click(button(parent!.tree, '가사 편집')); await sync()
      const lyricsConfirm = () => element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '가사 편집' && entry.props.open === true)
      const closing = guards.confirm(undefined, 'close'); await settle()
      expect(runningDialog().props.open).toBe(false)
      await expect(closing).resolves.toEqual({ blocked: '' })
      click(element(lyricsConfirm().props.footer as ReactNode, (entry) => entry.props.children === '취소' && typeof entry.props.onClick === 'function')); await sync()
      let finish!: (value: unknown) => void
      save.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
      click(button(parent!.tree, '저장')); await sync()
      const saving = guards.confirm(); await settle()
      expect(runningDialog().props.open).toBe(false)
      await expect(saving).resolves.toEqual({ blocked: expect.stringContaining('편집한 내용을 저장하는 중') })
      finish({ blocks: [row], problems: [] }); await sync()
      await moveKey()
      const leaving = guards.confirm(); await settle()
      expect(runningDialog().props.open).toBe(true)
      expect(editorDialog()?.props.open ?? false).toBe(false)
      click(element(runningDialog().props.footer as ReactNode, (entry) => entry.props.children === '이동')); await settle()
      expect(editorDialog()?.props.open).toBe(true)
      click(element(editorDialog()!.props.footer as ReactNode, (entry) => entry.props.children === '버리고 이동' && typeof entry.props.onClick === 'function'))
      await expect(leaving).resolves.toBe(true)
    } finally { running.unmount() }
  })
  it('.booth 저장 직전(beforeSave) 저장 안 한 타이밍을 먼저 저장하고, 저장하지 못하면 안내 문구를 돌려준다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    await mount()
    await expect(guards.flush()).resolves.toEqual([])
    expect(save).not.toHaveBeenCalled()
    await moveKey()
    const flushed = guards.flush(); await sync()
    await expect(flushed).resolves.toEqual([])
    expect(save).toHaveBeenCalledOnce()
    expect(onChanged).toHaveBeenCalledOnce()
    await sync()
    expect(button(parent!.tree, '저장').props.disabled).toBe(true)
    await moveKey()
    busy = true; parent!.rerender(); await sync()
    await expect(guards.flush()).resolves.toEqual(['반영하지 못한 타이밍 수정은 프로젝트 파일에 들어가지 않았어요.'])
    expect(save).toHaveBeenCalledOnce()
  })
  it('가사 편집에서 입력을 비운 것은 곡에 저장된 가사가 있을 때만 반영 안 된 편집이다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    await mount({ ...song, has_lyrics: false })
    click(button(parent!.tree, '가사 편집')); await sync()
    const draft = (value: LyricsDraftStatus) => (element(parent!.tree, (entry) => entry.type === LyricsEditor).props.onDraftChange as (draft: LyricsDraftStatus) => void)(value)
    draft({ edited: true, empty: true }); await sync()
    expect(guards.unsaved()).toBe(false)
    draft({ edited: true, empty: false }); await sync()
    expect(guards.unsaved()).toBe(true)
  })
  it('곡의 저장된 가사 유무만 바뀌어도 가사 편집의 반영 안 된 편집 여부를 체인에 알린다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    const seen: boolean[] = []; guards.subscribe(() => seen.push(guards.unsaved()))
    let shown = song
    await mount(() => shown)
    click(button(parent!.tree, '가사 편집')); await sync()
    ;(element(parent!.tree, (entry) => entry.type === LyricsEditor).props.onDraftChange as (draft: LyricsDraftStatus) => void)({ edited: true, empty: true }); await sync()
    expect(seen.at(-1)).toBe(true)
    shown = { ...song, has_lyrics: false }; parent!.rerender(); await sync()
    expect(seen.at(-1)).toBe(false)
  })
  it('반영 안 된 편집(타이밍·가사 편집) 여부를 체인에 알리고, 창 닫기(close)면 닫기 문구로 함께 묻는다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    const changes = vi.fn(); guards.subscribe(changes)
    await mount()
    expect(guards.unsaved()).toBe(false)
    changes.mockClear()
    await moveKey()
    expect(guards.unsaved()).toBe(true)
    expect(changes).toHaveBeenCalled()
    const dialog = () => element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '편집기 닫기')
    const closing = guards.confirm(undefined, 'close'); await sync(); await sync()
    expect(dialog().props.children).toBeDefined()
    expect(JSON.stringify(dialog().props.children)).toContain('저장하지 않은 블록 1개의 타이밍을 버리고 닫을까요?')
    click(element(dialog().props.footer as ReactNode, (entry) => entry.props.children === '버리고 닫기' && typeof entry.props.onClick === 'function'))
    await expect(closing).resolves.toBe(true)
    await sync()
    reset(); await sync()
    expect(guards.unsaved()).toBe(false)
    click(button(parent!.tree, '가사 편집')); await sync()
    ;(element(parent!.tree, (entry) => entry.type === LyricsEditor).props.onDraftChange as (draft: LyricsDraftStatus) => void)({ edited: true, empty: false }); await sync()
    expect(guards.unsaved()).toBe(true)
    const leaving = guards.confirm(); await sync(); await sync()
    expect(JSON.stringify(dialog().props.children)).toContain('저장하지 않은 가사를 버리고 이동할까요?')
    click(element(dialog().props.footer as ReactNode, (entry) => entry.props.children === '취소' && typeof entry.props.onClick === 'function'))
    await expect(leaving).resolves.toBe(false)
  })
  it('.booth 저장 직전 포커스 중인 입력란을 blur해 그 저장(제목)이 끝날 때까지 기다리되 다시 그리기는 기다리지 않고, 실패하면 안내한다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    let finish!: (value: Song) => void
    const updateSong = vi.fn(() => new Promise<Song>((resolve) => { finish = resolve }))
    api = { ...api, updateSong } as unknown as Api
    await mount()
    let title = await openHeader('곡 제목')
    title.type('새 제목'); await sync()
    const blur = focusInput(() => title.commit())
    let settled = false
    const flushed = guards.flush().then((notes) => { settled = true; return notes })
    await sync()
    expect(blur).toHaveBeenCalledOnce()
    expect(updateSong).toHaveBeenCalledWith(song.id, { title: '새 제목' })
    expect(settled).toBe(false)
    finish({ ...song, title: '새 제목' })
    for (let tick = 0; tick < 20; tick += 1) await Promise.resolve()
    expect(settled).toBe(true)
    await expect(flushed).resolves.toEqual([])
    await sync()
    title = await openHeader('곡 제목')
    title.type('또 다른 제목'); await sync()
    updateSong.mockImplementationOnce(async () => { throw new Error('저장 실패') })
    const failed = guards.flush(); await sync()
    await expect(failed).resolves.toEqual(['저장하지 못한 제목·가수·화면 설정 수정은 프로젝트 파일에 들어가지 않았어요.'])
  })
  it('떠나기 체인은 먼저 입력란을 blur하고 그 저장이 끝나 반영될 때까지 기다린 뒤 묻는다(settle)', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    let finish!: (value: Song) => void
    const updateSong = vi.fn(() => new Promise<Song>((resolve) => { finish = resolve }))
    api = { ...api, updateSong } as unknown as Api
    const saved = vi.fn()
    parent = new HookHarness(() => EditorScreen({ api, song, busy, visible, exportOpen, initialIndex: 0, reloadKey: null, jobProgress: null, onBack, onSaved: saved, onChanged, onMake: async () => true, registerLeaveGuard }))
    await parent.flush()
    child = new HookHarness(() => renderChild(parent!.tree, Timeline)); await child.flush()
    const artist = await openHeader('가수')
    artist.type('새 가수'); await sync()
    const blur = focusInput(() => artist.commit())
    const last = vi.fn(async () => { expect(saved).toHaveBeenCalledWith({ ...song, artist: '새 가수' }); return true as const })
    let done = false
    const leaving = guards.confirm(last).then((decision) => { done = true; return decision })
    await sync()
    expect(blur).toHaveBeenCalledOnce()
    expect(updateSong).toHaveBeenCalledWith(song.id, { artist: '새 가수' })
    expect(last).not.toHaveBeenCalled()
    finish({ ...song, artist: '새 가수' }); await sync()
    await expect(leaving).resolves.toBe(true)
    expect(done).toBe(true)
    expect(last).toHaveBeenCalledOnce()
    vi.stubGlobal('document', { activeElement: null })
    await expect(guards.settle()).resolves.toEqual([])
  })
  it('편집기 컨테이너에서 입력란 쓰기 응답이 곡 상세(setSong)에 들어간 그 자리에서, 다시 그리기 전에 묻는 떠나기 마지막 단계가 .booth 저장 손잡이로 새 dirty를 본다', async () => {
    const guards = createLeaveGuards()
    let finish!: (value: Song) => void
    const clean: Song = { ...song, project_state: { id: 'p', path: '/docs/곡.booth', dirty: false } }
    const edited: Song = { ...clean, title: '새 제목', project_state: { id: 'p', path: '/docs/곡.booth', dirty: true } }
    const updateSong = vi.fn(() => new Promise<Song>((resolve) => { finish = resolve }))
    api = { ...api, getSong: vi.fn().mockResolvedValue(clean), updateSong } as unknown as Api
    let project: ProjectHandle | undefined
    const container = new HookHarness(() => EditorContainer({ api, id: song.id, visible: true, onBack, onPrepare: () => {}, registerLeaveGuard: guards.register, registerProject: (handle) => { project = handle; return () => {} } }))
    let content: HookHarness | undefined
    try {
      for (let i = 0; i < 3; i += 1) await container.flush()
      expect(project?.status()).toEqual({ path: '/docs/곡.booth', title: song.title, dirty: false })
      content = new HookHarness(() => { const found = element(container.tree, (entry) => typeof entry.type === 'function' && 'session' in entry.props); return (found.type as (props: Record<string, unknown>) => ReactNode)(found.props) })
      await content.flush()
      parent = new HookHarness(() => EditorScreen(element(content!.tree, (entry) => entry.type === EditorScreen).props as unknown as Parameters<typeof EditorScreen>[0]))
      await parent.flush()
      const title = await openHeader('곡 제목')
      title.type('새 제목'); await parent.flush()
      focusInput(() => title.commit())
      let seen: ReturnType<ProjectHandle['status']> | undefined
      const last = vi.fn(async () => { seen = project!.status(); return true as const })
      const leaving = guards.confirm(last)
      await parent.flush()
      expect(updateSong).toHaveBeenCalledWith(song.id, { title: '새 제목' })
      expect(last).not.toHaveBeenCalled()
      finish(edited)
      for (let tick = 0; tick < 20; tick += 1) await Promise.resolve()
      await expect(leaving).resolves.toBe(true)
      expect(seen).toEqual({ path: '/docs/곡.booth', title: '새 제목', dirty: true })
    } finally { parent?.unmount(); parent = undefined; content?.unmount(); container.unmount() }
  })
  it('입력란 저장이 실패하면 떠나기 체인이 blocked로 막는다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    const updateSong = vi.fn(async () => { throw new Error('저장 실패') })
    api = { ...api, updateSong } as unknown as Api
    await mount()
    const title = await openHeader('곡 제목')
    title.type('새 제목'); await sync()
    focusInput(() => title.commit())
    const last = vi.fn(async () => true as const)
    const leaving = guards.confirm(last); await sync(); await sync()
    await expect(leaving).resolves.toEqual({ blocked: '제목·가수·화면 설정 수정을 저장하지 못했어요. 입력란을 확인한 뒤 다시 시도해 주세요.' })
    expect(last).not.toHaveBeenCalled()
  })
  it('이미 확인 창이 떠 있으면 겹친 ask는 사용자 취소(false)가 아니라 조용한 막힘(빈 blocked)이다', async () => {
    let guard: LeaveGuard | undefined
    registerLeaveGuard = (value) => { guard = value; return Object.assign(() => {}, { changed: () => {} }) }
    await mount(); await moveKey()
    const first = guard!.ask!('close'); await sync(); await sync()
    await expect(guard!.ask!('close')).resolves.toEqual({ blocked: '' })
    const dialog = element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '편집기 닫기')
    click(element(dialog.props.footer as ReactNode, (entry) => entry.props.children === '취소' && typeof entry.props.onClick === 'function'))
    await expect(first).resolves.toBe(false)
  })
  it('제목·가수 입력란에 타이핑만 하고 blur하지 않아도 unsaved이고, 원래 값으로 되돌리면 unsaved가 아니다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    const changes = vi.fn(); guards.subscribe(changes)
    await mount()
    expect(guards.unsaved()).toBe(false)
    for (const name of ['곡 제목', '가수']) {
      const field = await openHeader(name); await sync()
      expect(guards.unsaved()).toBe(false)
      changes.mockClear()
      field.type('새 값'); await sync()
      expect(guards.unsaved()).toBe(true)
      expect(changes).toHaveBeenCalled()
      field.type(name === '곡 제목' ? song.title : ''); await sync()
      expect(guards.unsaved()).toBe(false)
      field.type('버릴 값'); await sync()
      field.cancel()
      expect(guards.unsaved()).toBe(false)
      await sync()
    }
  })
  it('반영 안 된 편집(제목·박스 불투명도·하위 입력란·타이밍·실행 취소·초기화·가사 편집 창)이 바뀌는 그 핸들러에서 체인에 알리고, 알림을 받는 순간(다시 그리기 전) 읽어도 바뀐 값이다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    const seen: boolean[] = []
    guards.subscribe(() => seen.push(guards.unsaved()))
    await mount()
    const last = () => seen.at(-1)
    const title = await openHeader('곡 제목')
    title.type('새 제목')
    expect(last()).toBe(true)
    title.type(song.title)
    expect(last()).toBe(false)
    title.cancel(); await sync()
    const opacity = () => element(parent!.tree, (entry) => typeof entry.props.onDraft === 'function' && 'value' in entry.props)
    const original = opacity().props.value as string
    ;(opacity().props.onDraft as (value: string) => void)('55')
    expect(last()).toBe(true)
    ;(opacity().props.onDraft as (value: string) => void)(original)
    expect(last()).toBe(false)
    await sync()
    const field = element(parent!.tree, (entry) => entry.props.editKey === 'countdown-gap')
    ;(field.props.onInputDraft as (key: string, draft: string | null) => void)('countdown-gap', '9')
    expect(last()).toBe(true)
    ;(field.props.onInputDraft as (key: string, draft: string | null) => void)('countdown-gap', null)
    expect(last()).toBe(false)
    await sync()
    seen.length = 0
    await moveKey()
    expect(last()).toBe(true)
    click(button(parent!.tree, '실행 취소'))
    expect(last()).toBe(false)
    await sync()
    click(button(parent!.tree, '다시 실행'))
    expect(last()).toBe(true)
    await sync()
    seen.length = 0
    reset()
    expect(last()).toBe(false)
    await sync()
    expect(last()).toBe(false)
    click(button(parent!.tree, '가사 편집')); await sync()
    seen.length = 0
    ;(element(parent!.tree, (entry) => entry.type === LyricsEditor).props.onDraftChange as (draft: LyricsDraftStatus) => void)({ edited: true, empty: false })
    expect(last()).toBe(true)
  })
  it('박스 불투명도 입력 초안이 반영 전이면 unsaved다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    await mount()
    const opacity = () => element(parent!.tree, (entry) => typeof entry.props.onDraft === 'function' && 'value' in entry.props)
    const original = opacity().props.value as string
    ;(opacity().props.onDraft as (value: string) => void)('55'); await sync()
    expect(guards.unsaved()).toBe(true)
    ;(opacity().props.onDraft as (value: string) => void)(original); await sync()
    expect(guards.unsaved()).toBe(false)
  })
  it('시각·초 입력란은 글자를 바꾸거나 반영하는 그 핸들러에서 editKey로 초안을 알리고, 언마운트하면 초안을 지운다', async () => {
    await mount()
    for (const [label, editKey] of [['줄 시작(첫 글자)', 'block-start'], ['곡 정보 카드 길이', 'title-card-seconds']] as const) {
      const found = element(parent!.tree, (entry) => (entry.props.label === label) && typeof entry.type === 'function')
      expect(found.props.editKey).toBe(editKey)
      const onInputDraft = vi.fn()
      const harness = new HookHarness(() => (found.type as (props: Record<string, unknown>) => ReactNode)({ ...found.props, disabled: false, onInputDraft }))
      try {
        await harness.flush()
        expect(onInputDraft).not.toHaveBeenCalled()
        const original = element(harness.tree, isInput).props.value as string
        typeInto(element(harness.tree, isInput), '7')
        expect(onInputDraft).toHaveBeenLastCalledWith(editKey, '7')
        await harness.flush()
        typeInto(element(harness.tree, isInput), original); await harness.flush()
        expect(onInputDraft).toHaveBeenLastCalledWith(editKey, original)
        typeInto(element(harness.tree, isInput), '7'); await harness.flush()
        expect(onInputDraft).toHaveBeenLastCalledWith(editKey, '7')
      } finally { harness.unmount() }
      expect(onInputDraft).toHaveBeenLastCalledWith(editKey, null)
    }
  })
  it('하위 입력란의 초안이 화면의 원래 값과 다르면 unsaved이고, 같아지거나 지워지면 아니다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    await mount()
    const field = element(parent!.tree, (entry) => entry.props.editKey === 'countdown-gap')
    const report = field.props.onInputDraft as (key: string, draft: string | null) => void
    const original = String(field.props.value)
    report('countdown-gap', '9'); await sync()
    expect(guards.unsaved()).toBe(true)
    report('countdown-gap', original); await sync()
    expect(guards.unsaved()).toBe(false)
    report('countdown-gap', '9'); await sync()
    expect(guards.unsaved()).toBe(true)
    report('countdown-gap', null); await sync()
    expect(guards.unsaved()).toBe(false)
  })
  it('시각 입력란에 잘못 입력한 초안이 남아 있으면 떠나기 체인이 안내와 함께 막고(busy), 고치면 풀린다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    await mount()
    const getInput = () => element(parent!.tree, (entry) => entry.props.label === '줄 시작(첫 글자)')
    const input = new HookHarness(() => (getInput().type as (props: Record<string, unknown>) => ReactNode)(getInput().props))
    try {
      await input.flush()
      const field = () => element(input.tree, isInput)
      ;(field().props.onChange as (event: object) => void)({ target: { value: 'abc' } }); await input.flush(); await sync()
      expect(guards.unsaved()).toBe(true)
      focusInput(() => (field().props.onBlur as () => void)())
      const leaving = guards.confirm(); await sync(); await sync()
      await expect(leaving).resolves.toEqual({ blocked: '잘못 입력했거나 반영하지 못한 시각·초 값이 있어요. 입력란을 확인한 뒤 다시 시도해 주세요.' })
      expect(guards.busy()).toBe(true)
      ;(field().props.onChange as (event: object) => void)({ target: { value: '0:01.5' } }); await input.flush()
      expect(guards.busy()).toBe(false)
    } finally { input.unmount() }
    expect(guards.busy()).toBe(false)
  })
  it('초 입력란 반영이 실패해 초안이 남으면 떠나기 체인이 막는다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    await mount()
    const getInput = () => element(parent!.tree, (entry) => entry.props.label === '카운트다운 앞 공백')
    const props = { ...getInput().props, disabled: false, onCommit: () => false }
    const input = new HookHarness(() => (getInput().type as (props: Record<string, unknown>) => ReactNode)(props))
    try {
      await input.flush()
      const field = () => element(input.tree, isInput)
      typeInto(field(), '10'); await input.flush()
      blurWith(field(), '10'); await input.flush()
      await expect(guards.confirm()).resolves.toEqual({ blocked: expect.stringContaining('잘못 입력했거나 반영하지 못한 시각·초 값이 있어요.') })
    } finally { input.unmount() }
    await expect(guards.confirm()).resolves.toBe(true)
  })
  it('시각 입력 초안은 떠나기 체인의 blur로 타이밍에 반영되고, 이어서 저장 안 한 타이밍을 버릴지 묻는다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    await mount()
    const getInput = () => element(parent!.tree, (entry) => entry.props.label === '줄 시작(첫 글자)')
    const input = new HookHarness(() => (getInput().type as (props: Record<string, unknown>) => ReactNode)(getInput().props))
    try {
      await input.flush()
      const field = () => element(input.tree, isInput)
      ;(field().props.onChange as (event: object) => void)({ target: { value: '1.2' } }); await input.flush(); await sync()
      focusInput(() => (field().props.onBlur as () => void)())
      const leaving = guards.confirm(); await sync(); await sync(); await sync()
      const dialog = element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '편집기 닫기')
      expect(dialog.props.open).toBe(true)
      expect(JSON.stringify(dialog.props.children)).toContain('저장하지 않은 블록 1개의 타이밍을 버리고 이동할까요?')
      click(element(dialog.props.footer as ReactNode, (entry) => entry.props.children === '취소' && typeof entry.props.onClick === 'function'))
      await expect(leaving).resolves.toBe(false)
      expect(button(parent!.tree, '저장').props.disabled).toBe(false)
    } finally { input.unmount() }
  })
  it('타이밍 저장 중·제목 저장 실패가 남은 동안 체인의 busy가 참이다(막힌 창 닫기 대기 해제 판정)', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    let finish!: (value: unknown) => void
    save.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    await mount()
    expect(guards.busy()).toBe(false)
    await moveKey(); click(button(parent!.tree, '저장')); await sync()
    expect(guards.busy()).toBe(true)
    finish({ blocks: [row], problems: [] }); await sync()
    expect(guards.busy()).toBe(false)
    const title = await openHeader('곡 제목')
    title.type('  '); await sync()
    title.commit(); await sync()
    expect(guards.busy()).toBe(true)
    title.type('새 제목'); await sync()
    expect(guards.busy()).toBe(false)
  })
  it('언마운트된 뒤의 settle도 쓰기 응답이 오면 끝난다', async () => {
    let guard: LeaveGuard | undefined
    registerLeaveGuard = (value) => { guard = value; return Object.assign(() => {}, { changed: () => {} }) }
    let finish!: (value: Song) => void
    api = { ...api, updateSong: vi.fn(() => new Promise<Song>((resolve) => { finish = resolve })) } as unknown as Api
    await mount()
    const title = await openHeader('곡 제목')
    title.type('새 제목'); await sync()
    void header('곡 제목').onCommit('새 제목'); await sync()
    const settling = guard!.settle!()
    child!.unmount(); parent!.unmount(); child = undefined; parent = undefined
    finish({ ...song, title: '새 제목' })
    await expect(settling).resolves.toBeNull()
  }, 1000)
  it('포커스가 HTMLElement가 아니면 blur하지 않는다', async () => {
    const guards = createLeaveGuards()
    const blur = vi.fn()
    vi.stubGlobal('HTMLElement', class {})
    vi.stubGlobal('document', { activeElement: { blur } })
    await expect(guards.settle()).resolves.toEqual([])
    await expect(guards.flush()).resolves.toEqual([])
    expect(blur).not.toHaveBeenCalled()
  })
  it('상단 작업 상태는 프로젝트 파일·분리·음표·정렬을 아이콘과 표시로 보이고, 툴팁과 접근성 설명에 파일 경로까지 보인다', async () => {
    const status = { path: '/docs/thebooth/곡 - 가수.booth', title: '곡', dirty: true }
    parent = new HookHarness(() => EditorScreen({ api, song, busy, visible, initialIndex: 0, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true, project: status }))
    await parent.flush()
    const header = element(parent.tree, (entry) => entry.type === 'header')
    expect(element(header, (entry) => entry.type === EditorStatus).props).toMatchObject({ song, project: status })
    const icons = (target: Song, project?: { path: string | null; title: string; dirty: boolean }) => {
      const found: Record<string, unknown>[] = []
      const walk = (node: ReactNode): void => {
        if (Array.isArray(node)) { node.forEach(walk); return }
        if (!node || typeof node !== 'object' || !('props' in node)) return
        const item = node as Element
        if (item.type === Tooltip) found.push({ tooltip: item.props.content })
        else if (typeof item.type === 'function') { walk((item.type as (props: Record<string, unknown>) => ReactNode)(item.props)); return }
        if (item.props.role === 'img') found.push(item.props)
        walk(item.props.children as ReactNode)
      }
      walk(EditorStatus({ song: target, project }))
      const text = (node: ReactNode): string => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).filter(Boolean).join(' ') : node && typeof node === 'object' && 'props' in node ? text((node as Element).props.children as ReactNode) : ''
      return found.flatMap((props, index) => 'tooltip' in props ? [] : [[props['aria-label'], props['data-mark'], text(found[index - 1]?.tooltip as ReactNode), ...(props['aria-description'] ? [props['aria-description']] : [])]])
    }
    expect(icons(song, status)).toEqual([
      ['프로젝트 파일: 곡 - 가수.booth · 저장하지 않은 변경 있음', 'warn', '프로젝트 파일 곡 - 가수.booth · 저장하지 않은 변경 있음 /docs/thebooth/곡 - 가수.booth', '/docs/thebooth/곡 - 가수.booth'],
      ['보컬 분리: 완료', 'done', '보컬 분리 완료'], ['음표: 완료', 'done', '음표 완료'], ['가사 정렬: 완료', 'done', '가사 정렬 완료']
    ])
    const unmade: Song = { ...song, status: { separation: 'none', notes: 'stale', alignment: 'none' } }
    expect(icons(unmade, { path: null, title: '곡', dirty: false })).toEqual([
      ['프로젝트 파일: 저장 안 됨', 'todo', '프로젝트 파일 저장 안 됨'],
      ['보컬 분리: 아직 안 함', 'todo', '보컬 분리 아직 안 함'], ['음표: 다시 필요', 'warn', '음표 다시 필요'], ['가사 정렬: 아직 안 함', 'todo', '가사 정렬 아직 안 함']
    ])
    expect(icons(song, { path: 'C:\\docs\\윈도.booth', title: '곡', dirty: false })[0]).toEqual(['프로젝트 파일: 윈도.booth', 'done', '프로젝트 파일 윈도.booth C:\\docs\\윈도.booth', 'C:\\docs\\윈도.booth'])
    expect(icons(song)).toHaveLength(3)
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
    expect(lyrics.props.showTiming).toBeUndefined()
    const editModal = element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '가사 편집')
    expect(editModal.props.open).toBe(true)
    expect((editModal.props.footer as Element).props.className).toContain('border-t border-slate-200')
    expect(element(editModal.props.children as ReactNode, (entry) => typeof entry.props.className === 'string' && entry.props.className.includes('pb-5') && findElement(entry.props.children as ReactNode, (inner) => inner.type === LyricsEditor) !== undefined)).toBeDefined()
  })
  it('가사 저장 요청 중에 가사 편집을 닫으려 하면 경고 토스트를 띄우고 고른 뒤에만 닫는다', async () => {
    warn.mockClear()
    await mount(); click(button(parent!.tree, '가사 편집')); await sync()
    const lyrics = element(parent!.tree, (entry) => entry.type === LyricsEditor)
    ;(lyrics.props.onSubmittingChange as (value: boolean) => void)(true); await sync()
    const opened = (): Element => element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '가사 편집')
    ;(opened().props.onClose as () => void)(); await sync()
    expect(warn).toHaveBeenCalledOnce(); expect(opened().props.open).toBe(true)
    expect(warn.mock.calls[0][0]).toMatchObject({ label: '가사 저장하기' })
    ;(warn.mock.calls[0][0] as { onClose: () => void }).onClose(); await sync()
    expect(opened().props.open).toBe(false)
  })
  it('미저장 타이밍 확인 후 가사가 저장되면 정렬 시작 실패와 무관하게 이전 수정 대기를 버린다', async () => {
    await mount(); await moveKey(); click(button(parent!.tree, '가사 편집')); await sync()
    const confirmation = element(parent!.tree, (entry) => entry.type === Modal && entry.props.title === '가사 편집')
    expect(confirmation.props.open).toBe(true)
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
  it.each(['내보내기 창', '키 전환 창', '가사 창'] as const)('%s이 열려 있으면 뒤의 설정 서랍은 Esc와 Tab을 처리하지 않는다', async (state) => {
    const fire = captureWindow()
    narrow = true; await mount()
    click(button(parent!.tree, '설정')); await sync()
    const drawer = element(parent!.tree, (entry) => entry.props['aria-label'] === '편집기 설정').props.ref as { current: unknown }
    const querySelectorAll = vi.fn(() => []); const focus = vi.fn()
    drawer.current = { focus, querySelectorAll }
    const expanded = () => button(parent!.tree, '설정').props['aria-expanded']
    const setKeyOpen = (open: boolean) => (element(parent!.tree, (item) => item.type === Mixer).props.onKeyOpenChange as (open: boolean) => void)(open)
    if (state === '내보내기 창') { exportOpen = true; parent!.rerender() }
    if (state === '키 전환 창') setKeyOpen(true)
    if (state === '가사 창') click(button(parent!.tree, '가사 편집'))
    await sync(); focus.mockClear()
    for (const key of ['Tab', 'Escape']) { fire('keydown', { key, shiftKey: false, target: null, preventDefault: () => {} }); await sync() }
    expect(querySelectorAll).not.toHaveBeenCalled(); expect(focus).not.toHaveBeenCalled(); expect(expanded()).toBe(true)
    if (state !== '키 전환 창') return
    setKeyOpen(false); await sync()
    fire('keydown', { key: 'Escape', shiftKey: false, target: null, preventDefault: () => {} }); await sync()
    expect(expanded()).toBe(false)
  })
  it('셀렉트의 목록이나 메뉴가 열려 있으면 Esc와 Tab은 그것만 쓴다', async () => {
    const fire = captureWindow()
    narrow = true; await mount()
    click(button(parent!.tree, '설정')); await sync()
    const drawer = element(parent!.tree, (entry) => entry.props['aria-label'] === '편집기 설정').props.ref as { current: unknown }
    drawer.current = { focus: vi.fn(), querySelectorAll: () => [] }
    const preventDefault = vi.fn()
    const expanded = () => button(parent!.tree, '설정').props['aria-expanded']
    const option = { closest: (selector: string) => selector === '[role="listbox"]' ? {} : null }
    for (const key of ['Tab', 'Escape']) { fire('keydown', { key, shiftKey: false, target: option, preventDefault }); await sync() }
    const menuItem = { closest: (selector: string) => selector.includes('[role="menu"]') ? {} : null }
    for (const key of ['Tab', 'Escape']) { fire('keydown', { key, shiftKey: false, target: menuItem, preventDefault }); await sync() }
    expect(preventDefault).not.toHaveBeenCalled(); expect(expanded()).toBe(true)
    fire('keydown', { key: 'Tab', shiftKey: false, target: { closest: () => null }, preventDefault }); await sync()
    expect(preventDefault).toHaveBeenCalledOnce()
    fire('keydown', { key: 'Escape', shiftKey: false, target: { closest: () => null }, preventDefault }); await sync()
    expect(expanded()).toBe(false)
    fire('keydown', { key: 'Tab', shiftKey: false, target: { closest: () => null }, preventDefault }); await sync()
    expect(preventDefault).toHaveBeenCalledOnce()
    click(button(parent!.tree, '설정')); await sync()
    const documentTarget = {}
    fire('keydown', { key: 'Escape', shiftKey: false, target: documentTarget, preventDefault }); await sync()
    expect(expanded()).toBe(false)
  })
  it('편집기가 숨으면 키 전환 창도 숨는다', async () => {
    await mount()
    const mixer = () => element(parent!.tree, (item) => item.type === Mixer).props
    ;(mixer().onKeyOpenChange as (open: boolean) => void)(true); await sync()
    expect(mixer().keyOpen).toBe(true)
    visible = false; parent!.rerender(); await sync()
    expect(mixer().keyOpen).toBe(false)
  })
  it('늦은 이전 타이밍 조회는 일괄 저장 응답을 덮어쓰지 않는다', async () => {
    let current = song
    await mount(() => current); await moveKey()
    let finish!: (value: { blocks: TimingBlock[] }) => void
    ;(api.getEditorTiming as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    busy = true; current = { ...song, job: { job_id: 'made', kind: 'make', status: 'running' } }; parent!.rerender(); await sync()
    busy = false; current = song; parent!.rerender(); await sync()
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
  it('내보내는 중에 곡을 열어도 타이밍과 음정을 불러온다', async () => {
    busy = true
    await mount({ ...song, job: { job_id: 'out', kind: 'export', status: 'running' } })
    expect(element(parent!.tree, (entry) => entry.type === Timeline).props.blocks).toHaveLength(1)
    expect(api.getNotes).toHaveBeenCalledOnce()
  })
  it('만드는 중에는 타이밍과 음정을 부르지 않는다', async () => {
    busy = true
    await mount({ ...song, job: { job_id: 'made', kind: 'make', status: 'running' } })
    expect(api.getEditorTiming).not.toHaveBeenCalled()
    expect(api.getNotes).not.toHaveBeenCalled()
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
    expect(lockReason('줄 시작(첫 글자)')).toBeNull()
  })
  it('파형을 불러오는 동안 꺼진 시각 입력칸 두 개를 묶어 이유를 달고, 다 불러오면 뗀다', async () => {
    const reason = '파형을 불러오는 동안 시각을 바꿀 수 없습니다.'
    let finish!: (value: typeof wave) => void
    ;(api.getWaveform as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    parent = new HookHarness(() => EditorScreen({ api, song, busy, visible, initialIndex: 0, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true }))
    await parent.flush()
    const inputs = () => ['줄 시작(첫 글자)', '줄 끝(마지막 글자)'].map((label) => ({ disabled: element(parent!.tree, (entry) => entry.props.label === label).props.disabled, reason: lockReason(label) }))
    expect(inputs()).toEqual([{ disabled: true, reason }, { disabled: true, reason }])
    expect(findElement(parent.tree, (entry) => entry.props.children === reason)).toBeUndefined()
    finish(wave); await parent.flush()
    expect(inputs()).toEqual([{ disabled: false, reason: null }, { disabled: false, reason: null }])
  })
  it('맞춰야 할 줄이 있을 때만 제목과 목록을 보인다', async () => {
    const heading = () => findElement(parent!.tree, (entry) => entry.type === 'h3' && entry.props.children === '맞춰야 할 줄')
    await mount()
    expect(heading()).toBeUndefined()
    expect(findElement(parent!.tree, (entry) => entry.props.children === '맞춰야 할 줄이 없습니다.')).toBeUndefined()
    child!.unmount(); parent!.unmount()
    ;(api.getEditorTiming as ReturnType<typeof vi.fn>).mockResolvedValue({ blocks: [{ ...row, issue: 'failed' }] })
    await mount()
    expect(heading()).toBeDefined()
    expect(findElement(parent!.tree, (entry) => entry.type === Button && Array.isArray(entry.props.children) && entry.props.children.join('') === '1. 가나')).toBeDefined()
  })
  it('시각 입력은 잘못된 형식과 곡 범위 오류를 구분한다', async () => {
    await mount()
    const getInput = () => element(parent!.tree, (entry) => entry.props.label === '줄 시작(첫 글자)')
    const input = new HookHarness(() => (getInput().type as (props: Record<string, unknown>) => ReactNode)(getInput().props))
    try {
      await input.flush()
      const enter = async (value: string) => {
        ;(element(input.tree, isInput).props.onChange as (event: object) => void)({ target: { value } })
        await input.flush()
        ;(element(input.tree, isInput).props.onBlur as () => void)()
        await input.flush()
      }
      await enter('abc')
      expect(element(input.tree, isInput).props).toMatchObject({ help: '시각을 분:초 또는 초 형식으로 입력해 주세요.', hasError: true, 'aria-invalid': true })
      await enter('100')
      expect(element(input.tree, isInput).props).toMatchObject({ help: '곡 범위 안에서 글자마다 20ms 이상이어야 합니다.', hasError: true, 'aria-invalid': true })
      await enter('1.2')
      expect(element(input.tree, isInput).props).toMatchObject({ help: null, hasError: false, 'aria-invalid': false })
    } finally { input.unmount() }
  })
})

describe('편집기 상단과 화면 설정', () => {
  it('제목은 확정한 값만 저장하고, 취소하거나 빈 값·저장 실패면 저장하지 않거나 편집을 유지한다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    const updateSong = vi.fn().mockResolvedValue({ ...song, title: '새 제목' })
    api = { ...api, updateSong } as unknown as Api
    await mount()
    expect(header('곡 제목')).toMatchObject({ value: '곡', editing: false })
    let title = await openHeader('곡 제목')
    title.type('  새 제목 '); await parent!.flush()
    expect(guards.unsaved()).toBe(true)
    await expect(header('곡 제목').onCommit('  새 제목 ')).resolves.toBe(true)
    expect(guards.unsaved()).toBe(false)
    await parent!.flush()
    expect(updateSong).toHaveBeenCalledExactlyOnceWith(song.id, { title: '새 제목' })
    expect(header('곡 제목').editing).toBe(false)
    title = await openHeader('곡 제목')
    title.type('취소할 제목'); await parent!.flush()
    title.cancel(); await parent!.flush()
    expect(updateSong).toHaveBeenCalledTimes(1)
    expect(header('곡 제목').editing).toBe(false)
    title = await openHeader('곡 제목')
    expect(guards.unsaved()).toBe(false)
    const shown = (message: string) => findElement(parent!.tree, (item) => item.props.role === 'alert' && item.props.children === message)
    title.type('   ')
    await expect(header('곡 제목').onCommit('   ')).resolves.toBe(false); await parent!.flush()
    expect(updateSong).toHaveBeenCalledTimes(1)
    expect(shown('곡 제목은 비워 둘 수 없습니다.')).toBeDefined()
    expect(header('곡 제목').editing).toBe(true)
    updateSong.mockRejectedValueOnce(new Error('저장 실패'))
    title.type('다시 쓴 제목'); await parent!.flush()
    expect(shown('곡 제목은 비워 둘 수 없습니다.')).toBeUndefined()
    await expect(header('곡 제목').onCommit('다시 쓴 제목')).resolves.toBe(false); await parent!.flush()
    expect(updateSong).toHaveBeenCalledTimes(2)
    expect(shown('제목을 저장하지 못했습니다.')).toBeDefined()
    expect(header('곡 제목').editing).toBe(true)
    expect(guards.unsaved()).toBe(true)
    title.cancel(); await parent!.flush()
    expect(shown('제목을 저장하지 못했습니다.')).toBeUndefined()
    expect(guards.unsaved()).toBe(false)
  })
  it('화면 설정은 고르는 즉시 미리보기에 보이고 저장하며, 실패하면 저장된 값으로 돌아가고 오류를 탭에 보인다', async () => {
    const updateSong = vi.fn().mockResolvedValueOnce(song).mockRejectedValueOnce(new Error('저장 오류')).mockResolvedValue(song)
    api = { ...api, updateSong } as unknown as Api
    await mount()
    const failed = () => findElement(parent!.tree, (item) => item.props.children === '화면 설정을 저장하지 못했습니다.')
    expect(findElement(parent!.tree, (item) => item.props.children === '적용')).toBeUndefined()
    await pickIn('미리보기 해상도', '1920x1080')
    expect(updateSong).toHaveBeenCalledExactlyOnceWith(song.id, { export_defaults: { resolution: '1920x1080' } })
    expect(monitorSettings().resolution).toBe('1920x1080')
    await parent!.flush()
    chooseViews({ square: 'graph' })
    chooseViews({ wide: 'heat' }); await parent!.flush(); await parent!.flush()
    expect(failed()).toBeDefined()
    expect(monitorSettings()).toMatchObject({ resolution: '1920x1080', squareView: 'off', wideView: 'off' })
    await undo()
    expect(failed()).toBeUndefined()
    expect(monitorSettings().resolution).toBe('1280x720')
    expect(undoButton().props.disabled).toBe(true)
  })
  it('저장하는 동안 이어서 바꾼 것은 하나씩, 끝난 뒤 달라진 것만 한 번 더 저장한다', async () => {
    const { updateSong, finish, patches } = heldSaves()
    api = { ...api, updateSong } as unknown as Api
    await mount()
    await pickIn('미리보기 해상도', '1920x1080')
    chooseViews({ square: 'graph' }); await parent!.flush()
    chooseViews({ square: 'trail' }); await parent!.flush()
    chooseViews({ wide: 'heat' }); await parent!.flush()
    expect(patches()).toEqual([{ export_defaults: { resolution: '1920x1080' } }])
    expect(visualizerPicker().props.disabled).toBe(false)
    expect(monitorSettings()).toMatchObject({ resolution: '1920x1080', squareView: 'trail', wideView: 'heat' })
    await finish(0)
    expect(monitorSettings()).toMatchObject({ resolution: '1920x1080', squareView: 'trail', wideView: 'heat' })
    expect(patches().slice(1)).toEqual([{ export_defaults: { square_view: 'trail', wide_view: 'heat' } }])
    await finish(1)
    expect(updateSong).toHaveBeenCalledTimes(2)
    expect(monitorSettings()).toMatchObject({ resolution: '1920x1080', squareView: 'trail', wideView: 'heat' })
  })
  it('나중 저장이 실패하면 먼저 저장된 값까지만 남고, 버려진 변경은 되돌리기에도 남지 않는다', async () => {
    const { updateSong, finish, fail } = heldSaves()
    api = { ...api, updateSong } as unknown as Api
    await mount()
    await pickIn('미리보기 해상도', '1920x1080')
    chooseViews({ square: 'graph' }); await parent!.flush()
    await finish(0); await fail(1)
    expect(monitorSettings()).toMatchObject({ resolution: '1920x1080', squareView: 'off' })
    await undo()
    expect(monitorSettings()).toMatchObject({ resolution: '1280x720', squareView: 'off' })
    expect(undoButton().props.disabled).toBe(true)
  })
  it.each(['내보내기', '프로젝트 저장하기', '나가기'])('저장하는 동안 %s를 누르면 마지막 변경까지 저장한 뒤 이어진다', async (action) => {
    const { updateSong, finish } = heldSaves()
    api = { ...api, updateSong } as unknown as Api
    const guards = createLeaveGuards()
    const done = vi.fn()
    parent = new HookHarness(() => EditorScreen({ api, song, busy: false, visible: true, initialIndex: 0, reloadKey: null, jobProgress: null, onBack: done, onSaved: () => {}, onChanged, onMake: async () => true, onOpenExport: done, registerLeaveGuard: guards.register }))
    await parent.flush()
    await pickIn('미리보기 해상도', '1920x1080')
    chooseViews({ square: 'graph' }); await parent.flush()
    expect(guards.unsaved()).toBe(true)
    if (action === '내보내기') click(button(parent.tree, '내보내기'))
    else if (action === '나가기') void guards.confirm().then(done)
    else void guards.flush().then(done)
    await parent.flush(); await finish(0)
    expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { square_view: 'graph' } })
    expect(done).not.toHaveBeenCalled()
    await finish(1); await parent.flush()
    expect(done).toHaveBeenCalledOnce()
    expect(guards.unsaved()).toBe(false)
  })
  it('기다리던 저장이 실패하면 내보내기를 열지 않고 알린다', async () => {
    const { updateSong, fail } = heldSaves()
    api = { ...api, updateSong } as unknown as Api
    const open = vi.fn()
    parent = new HookHarness(() => EditorScreen({ api, song, busy: false, visible: true, initialIndex: 0, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true, onOpenExport: open }))
    await parent.flush()
    await pickIn('미리보기 해상도', '1920x1080')
    click(button(parent.tree, '내보내기')); await fail(0); await parent.flush()
    expect(open).not.toHaveBeenCalled()
    expect(notice).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('저장하지 못해'), 'danger')
  })
  it('제목을 저장하는 동안 바꾼 화면 설정은 버리지 않고 차례를 기다려 저장한다', async () => {
    const { updateSong, finish, patches } = heldSaves()
    api = { ...api, updateSong } as unknown as Api
    await mount()
    chooseViews({ square: 'graph' }); await parent!.flush()
    const title = await openHeader('곡 제목')
    title.type('새 제목'); await parent!.flush()
    title.commit(); await parent!.flush()
    expect(patches()).toEqual([{ export_defaults: { square_view: 'graph' } }])
    await finish(0)
    expect(patches().slice(1)).toEqual([{ title: '새 제목' }])
    await finish(1)
    expect(header('곡 제목').editing).toBe(false)
  })
  describe('미리보기에서 눌러 고르기', () => {
    const pick = () => visualizerPicker().props.pick as AreaPick
    const tab = () => element(parent!.tree, (item) => item.type === Tabs).props.value
    const press = async (area: string) => { (element(parent!.tree, (item) => item.type === Monitor).props.onPick as (area: string) => void)(area); await parent!.flush() }
    const split = (): Song => ({ ...song, note_count: 3, background: { filename: 'background.png', original_name: '사진.png' }, export_defaults: exportDefaults({ layout: 'collage', background: 'image', square_view: 'graph', wide_view: 'bars' }) })
    beforeEach(() => { api = { ...api, updateSong: vi.fn().mockResolvedValue(song) } as unknown as Api })

    it.each(['background', 'lyrics', 'third', 'wide'])('%s를 누르면 「화면」 탭이 열리고 그 묶음만 강조하며 목록은 열지 않는다', async (area) => {
      await mount(split())
      expect([tab() === 'screen', pick().picked]).toEqual([false, null])
      for (let turn = 0; turn < 2; turn += 1) {
        await press(area)
        expect(tab()).toBe('screen')
        expect(pick()).toMatchObject({ picked: area, opened: null, target: { area } })
        pick().reached(); await parent!.flush()
      }
    })
    it('배경과 가사의 설정을 저마다의 묶음에 둔다', async () => {
      await mount(split())
      const group = (area: string) => element(parent!.tree, (item) => item.type === PickSection && item.props.area === area).props.children as ReactNode
      const has = (area: string, label: string) => findElement(group(area), (item) => item.props['aria-label'] === label || item.props.label === label || item.props.children === label || (Array.isArray(item.props.children) && item.props.children.includes(label))) !== undefined
      for (const label of ['미리보기 배경', '배경 이미지 바꾸기', '배경 이미지 지우기', '사진.png']) expect([label, has('background', label), has('lyrics', label)]).toEqual([label, true, false])
      for (const label of ['자막 박스', '박스 불투명도', '루비 표시', '카운트다운', '카운트다운 앞 공백']) expect([label, has('lyrics', label), has('background', label)]).toEqual([label, true, false])
      expect(findElement(group('lyrics'), (item) => item.type === LyricScaleInput)).toBeDefined()
    })
    it('골라서 저장해도 목록은 열려 있고, 탭이나 레이아웃을 바꾸면 닫는다', async () => {
      await mount(split())
      const reopen = async () => { await press('third'); pick().open('square'); await parent!.flush(); expect(pick()).toMatchObject({ picked: 'square', opened: 'square' }) }
      await reopen()
      chooseViews({ square: 'trail' }); await parent!.flush(); await parent!.flush()
      expect(api.updateSong).toHaveBeenCalled()
      expect(pick().opened).toBe('square')
      ;(element(parent!.tree, (item) => item.type === Tabs).props.onValueChange as (tab: string) => void)('lyrics'); await parent!.flush()
      expect(pick().opened).toBeNull()
      await reopen()
      ;(element(parent!.tree, (item) => item.type === LayoutPicker).props.onChange as (layout: LayoutChoice) => void)('tall'); await parent!.flush()
      expect(pick().opened).toBeNull()
    })
  })
  describe('레이아웃 고르기', () => {
    const imaged = (changes: Parameters<typeof exportDefaults>[0] = {}): Song => ({ ...song, note_count: 3, background: { filename: 'background.png', original_name: '사진.png' }, export_defaults: exportDefaults({ background: 'image', square_view: 'graph', wide_view: 'off', box_tone: 'auto', ...changes }) })
    const layoutPicker = () => element(parent!.tree, (item) => item.type === LayoutPicker)
    const choose = async (layout: LayoutChoice | undefined) => { (layoutPicker().props.onChange as (layout: LayoutChoice | undefined) => void)(layout); await parent!.flush() }
    const select = (label: string) => element(parent!.tree, (item) => item.type === Select && (item.props['aria-label'] === label || item.props.label === label))
    const pick = async (label: string, value: string) => { (select(label).props.onValueChange as (value: string) => void)(value); await parent!.flush() }
    const slots = () => { return { ...pickedViews(), layout: visualizerPicker().props.layout, tone: select('밝기').props.value } }
    const BEFORE = { square: 'graph', wide: 'off', layout: undefined, tone: 'auto' }

    it('세로 그림을 고르면 밝기를 라이트로 하고 꺼진 칸만 채워 한 번에 저장하고, 한 번에 되돌린다', async () => {
      const updateSong = vi.fn().mockImplementation(async () => imaged())
      api = { ...api, updateSong } as unknown as Api
      await mount(imaged())
      expect(slots()).toEqual(BEFORE)
      await choose('tall')
      expect(slots()).toEqual({ square: 'graph', wide: 'bars', second: 'graph', layout: 'tall', tone: 'light' })
      expect(updateSong).toHaveBeenCalledExactlyOnceWith(song.id, { export_defaults: { layout: 'tall', box_tone: 'light', wide_view: 'bars', second_view: 'graph' } })
      await undo()
      expect(slots()).toEqual(BEFORE)
      expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { layout: null, box_tone: 'auto', wide_view: 'off', second_view: null } })
      expect(undoButton().props.disabled).toBe(true)
    })
    it('세로로 바꾸면 세로 구성을 고르고 미리보기도 따라가며, 가로에서 고른 것은 그대로 둔다', async () => {
      const updateSong = vi.fn().mockImplementation(async () => imaged())
      api = { ...api, updateSong } as unknown as Api
      await mount(imaged())
      const turn = async (to: string) => { (element(parent!.tree, (item) => item.props['aria-label'] === '화면 방향').props.onValueChange as (to: string) => void)(to); await parent!.flush() }
      const shown = () => element(parent!.tree, (item) => item.type === Monitor).props.settings
      expect(shown()).toMatchObject({ squareView: 'graph', layout: undefined })
      await turn('portrait')
      expect(shown()).toMatchObject({ squareView: 'radar', sixthView: 'spectrum', layout: 'panel' })
      expect(undoButton().props.disabled).toBe(true)
      expect(pickedViews()).toMatchObject({ square: 'radar', wide: 'bars', sixth: 'spectrum' })
      ;(visualizerPicker().props.onChange as (slots: VisualizerSlots) => void)({ ...(visualizerPicker().props.slots as VisualizerSlots), sixth: 'ridge' })
      await parent!.flush()
      ;(element(parent!.tree, (item) => item.type === LyricScaleInput).props.onChange as (scale: number) => void)(80)
      await parent!.flush()
      expect([(shown() as { boxTone: string }).boxTone, select('밝기').props.value]).toEqual(['light', 'light'])
      await pick('밝기', 'dark')
      expect(select('밝기').props.value).toBe('dark')
      await turn('landscape')
      expect(slots()).toEqual(BEFORE)
      await parent!.flush()
      expect(savedDefaults(updateSong)).toEqual({ portrait: { sixth_view: 'ridge', lyric_scale: 80, box_tone: 'dark' } })
    })
    it('세로 레이아웃은 단색 배경에서도 고를 수 있고, 바로 저장하며 한 번에 되돌린다', async () => {
      const updateSong = vi.fn().mockImplementation(async () => imaged())
      api = { ...api, updateSong } as unknown as Api
      await mount(imaged({ background: 'solid', portrait: { third_view: 'wave', lyric_scale: 80 } }))
      ;(element(parent!.tree, (item) => item.props['aria-label'] === '화면 방향').props.onValueChange as (to: string) => void)('portrait'); await parent!.flush()
      const cards = () => element(parent!.tree, (item) => item.type === UprightLayoutPicker).props
      expect(cards()).toMatchObject({ value: 'panel', disabled: false })
      ;(cards().onChange as (layout: string) => void)('cinema'); await parent!.flush()
      expect(cards().value).toBe('cinema')
      expect(monitorSettings()).toMatchObject({ layout: 'cinema', background: 'solid', squareView: 'ridge', thirdView: 'wave', fourthView: 'vector', lyricScale: 80 })
      expect(updateSong).toHaveBeenCalledExactlyOnceWith(song.id, { export_defaults: { portrait: { layout: 'cinema', third_view: 'wave', lyric_scale: 80 } } })
      await undo()
      expect(monitorSettings()).toMatchObject({ layout: 'panel', squareView: 'radar', thirdView: 'wave', lyricScale: 80 })
      expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { portrait: { third_view: 'wave', lyric_scale: 80 } } })
      expect(undoButton().props.disabled).toBe(true)
    })
    describe('칸의 사진·영상', () => {
      const VIDEO = { filename: 'slot-third-0.mp4', original_name: '바다.mov', kind: 'video' as const }
      const PORTRAIT = { layout: 'duo' as const, third_view: 'wave' as const }
      const filled = (slot_media: Song['slot_media'], portrait: object = PORTRAIT): Song => ({ ...imaged({ portrait }), slot_media })
      let current: Song
      let openFile: ReturnType<typeof vi.fn>
      const settle = async () => { await parent!.flush(); await parent!.flush(); await parent!.flush() }
      const open = async (first: Song, methods: object) => {
        current = first
        api = { ...api, ...methods } as unknown as Api
        openFile = vi.fn().mockResolvedValue('/tmp/바다.mov')
        Object.assign(window, { thebooth: { openFile } })
        parent = new HookHarness(() => EditorScreen({ api, song: current, busy, visible, exportOpen, initialIndex: 0, reloadKey: null, jobProgress: null, onBack, onSaved: (saved) => { current = saved; parent!.rerender() }, onChanged, onMake: async () => true }))
        await parent.flush()
        ;(element(parent.tree, (item) => item.props['aria-label'] === '화면 방향').props.onValueChange as (to: string) => void)('portrait'); await parent.flush()
      }
      const media = () => visualizerPicker().props.media as SlotFileControl
      const pickView = async (views: Partial<VisualizerSlots>, slot: string) => { (visualizerPicker().props.onChange as (slots: VisualizerSlots, slot: string) => void)({ ...pickedViews(), ...views }, slot); await settle() }

      it('칸에 넣으면 바꾸는 동안 다른 설정을 잠그고, 끝나면 그 칸에 보이며, 앞서 바꾼 설정은 되돌리지 못한다', async () => {
        let finish!: (song: Song) => void
        const setSlotMedia = vi.fn(() => new Promise<Song>((resolve) => { finish = resolve }))
        await open(filled({}), { setSlotMedia, updateSong: vi.fn(async () => filled({}, { ...PORTRAIT, sixth_view: 'ridge' })) })
        await pickView({ fifth: 'ridge' }, 'fifth')
        expect(undoButton().props.disabled).toBe(false)
        media().onAdd('third'); await settle()
        expect(setSlotMedia).toHaveBeenCalledExactlyOnceWith(song.id, 'third', '/tmp/바다.mov', 'portrait')
        expect(media().changing).toBe('third')
        expect([visualizerPicker().props.disabled, selectNamed('화면 밝기').props.disabled, undoButton().props.disabled]).toEqual([true, true, true])
        const leave = () => element(parent!.tree, (item) => item.props.label === '시작 화면').props
        expect([leave().disabled, leave().reason]).toEqual([true, '사진이나 영상을 바꾸는 중입니다'])
        finish(filled({ third: VIDEO })); await settle()
        expect([leave().disabled, leave().reason]).toEqual([false, null])
        expect([media().changing, media().files, visualizerPicker().props.disabled]).toEqual([null, { third: VIDEO }, false])
        expect(undoButton().props.disabled).toBe(true)
        expect(monitorSettings()).toMatchObject({ thirdView: 'wave' })
      })
      it('파일을 고르지 않으면 아무것도 바꾸지 않고, 넣지 못하면 이전 파일을 두고 알린다', async () => {
        const setSlotMedia = vi.fn().mockRejectedValue(new ApiError(400, '읽을 수 없는 영상입니다.', []))
        await open(filled({ third: VIDEO }), { setSlotMedia })
        openFile.mockResolvedValueOnce(null)
        media().onAdd('third'); await settle()
        expect(setSlotMedia).not.toHaveBeenCalled()
        media().onAdd('third'); await settle()
        expect(media().files).toEqual({ third: VIDEO })
        expect(element(parent!.tree, (item) => item.props.role === 'alert').props.children).toBe('읽을 수 없는 영상입니다.')
      })
      it('파일이 든 칸에서 비주얼라이저를 고르면 고른 것을 저장한 뒤 파일을 빼고, 저장하지 못하면 파일을 남긴다', async () => {
        const { updateSong, finish, fail } = heldSaves()
        const deleteSlotMedia = vi.fn(async () => filled({}, { ...PORTRAIT, third_view: 'spectrum' }))
        await open(filled({ third: VIDEO }), { updateSong, deleteSlotMedia })
        await pickView({ third: 'spectrum' }, 'third')
        expect(updateSong).toHaveBeenCalledExactlyOnceWith(song.id, { export_defaults: { portrait: { ...PORTRAIT, third_view: 'spectrum' } } })
        expect(deleteSlotMedia).not.toHaveBeenCalled()
        await fail(0); await settle()
        expect(deleteSlotMedia).not.toHaveBeenCalled()
        expect(monitorSettings()).toMatchObject({ thirdView: 'wave' })
        await pickView({ third: 'spectrum' }, 'third'); await finish(1); await settle()
        expect(deleteSlotMedia).toHaveBeenCalledExactlyOnceWith(song.id, 'third', 'portrait')
        expect(undoButton().props.disabled).toBe(true)
      })
      it('고르던 비주얼라이저를 그대로 골라도 파일이 빠지고, 파일이 없는 다른 칸을 고르면 파일은 남는다', async () => {
        const updateSong = vi.fn(async () => filled({ third: VIDEO }))
        const deleteSlotMedia = vi.fn(async () => filled({}))
        await open(filled({ third: VIDEO }), { updateSong, deleteSlotMedia })
        await pickView({ fifth: 'ridge' }, 'fifth')
        expect(deleteSlotMedia).not.toHaveBeenCalled()
        updateSong.mockClear()
        await pickView({ third: 'wave' }, 'third')
        expect([deleteSlotMedia.mock.calls, updateSong.mock.calls]).toEqual([[[song.id, 'third', 'portrait']], []])
        expect(media().files).toEqual({})
      })
      it('파일을 빼면 전에 고른 비주얼라이저로 돌아가고, 가로에는 그 파일이 보이지 않는다', async () => {
        const deleteSlotMedia = vi.fn(async () => filled({}))
        await open(filled({ third: VIDEO }), { deleteSlotMedia })
        media().onRemove('third'); await settle()
        expect(deleteSlotMedia).toHaveBeenCalledExactlyOnceWith(song.id, 'third', 'portrait')
        expect(monitorSettings()).toMatchObject({ thirdView: 'wave' })
        ;(element(parent!.tree, (item) => item.props['aria-label'] === '화면 방향').props.onValueChange as (to: string) => void)('landscape'); await settle()
        expect(media()).toMatchObject({ files: {}, backdropsOnly: true })
      })
      it('파일이 든 칸에서 트래커를 고르면 파일이 배경으로 남고, 다른 그림으로 바꾸면 빠진다', async () => {
        const updateSong = vi.fn(async (_: string, { export_defaults }: { export_defaults: { portrait: object } }) => filled({ third: VIDEO }, export_defaults.portrait))
        const deleteSlotMedia = vi.fn(async () => filled({}, { ...PORTRAIT, third_view: 'spectrum' }))
        await open(filled({ third: VIDEO }), { updateSong, deleteSlotMedia })
        await pickView({ third: 'tracker' }, 'third')
        expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { portrait: { ...PORTRAIT, third_view: 'tracker' } } })
        expect([deleteSlotMedia.mock.calls, media().files]).toEqual([[], { third: VIDEO }])
        await pickView({ third: 'tracker' }, 'third')
        expect(deleteSlotMedia).not.toHaveBeenCalled()
        await pickView({ third: 'spectrum' }, 'third')
        expect(deleteSlotMedia).toHaveBeenCalledExactlyOnceWith(song.id, 'third', 'portrait')
      })
      it('트래커 색은 칸마다 저장하고, 테마 색으로 돌리거나 다른 그림을 고르면 저장하지 않으며, 가로와 따로다', async () => {
        const updateSong = vi.fn(async (_: string, { export_defaults }: { export_defaults: { portrait: object } }) => filled({}, export_defaults.portrait))
        await open(filled({}, { layout: 'duo', third_view: 'tracker' }), { updateSong })
        const color = () => visualizerPicker().props.trackerColor as TrackerColorControl
        const saved = () => updateSong.mock.lastCall![1].export_defaults.portrait
        expect(color()).toMatchObject({ colors: {}, tone: 'light' })
        color().onChange({ third: 'blue' }); await settle()
        expect(saved()).toEqual({ layout: 'duo', third_view: 'tracker', tracker_colors: { third: 'blue' } })
        expect(monitorSettings()).toMatchObject({ trackerColors: { third: 'blue' } })
        color().onChange({ third: undefined }); await settle()
        expect(saved()).toEqual({ layout: 'duo', third_view: 'tracker' })
        color().onChange({ third: 'auto' }); await settle()
        await pickView({ third: 'wave' }, 'third')
        expect(saved()).toEqual(PORTRAIT)
        ;(element(parent!.tree, (item) => item.props['aria-label'] === '화면 방향').props.onValueChange as (to: string) => void)('landscape'); await settle()
        expect(color()).toMatchObject({ colors: {}, tone: 'auto' })
      })
      describe('가로', () => {
        const wide = (landscape_media: Song['landscape_media'], defaults: Parameters<typeof imaged>[0] = {}): Song => ({ ...imaged({ layout: 'collage', square_view: 'tracker', second_view: 'graph', third_view: 'tracker', fourth_view: 'ring', ...defaults }), landscape_media })
        const lay = async (first: Song, methods: object) => {
          await open(first, methods)
          ;(element(parent!.tree, (item) => item.props['aria-label'] === '화면 방향').props.onValueChange as (to: string) => void)('landscape'); await settle()
        }

        it('트래커 칸의 파일은 가로 것으로 넣고 빼며, 다른 그림으로 바꾸면 그림을 저장한 뒤 빠진다', async () => {
          const setSlotMedia = vi.fn(async () => wide({ square: VIDEO, third: VIDEO }))
          const updateSong = vi.fn(async (_: string, { export_defaults }: { export_defaults: object }) => wide({ square: VIDEO, third: VIDEO }, export_defaults))
          const deleteSlotMedia = vi.fn(async () => wide({ third: VIDEO }, { square_view: 'radar' }))
          await lay(wide({ third: VIDEO }), { setSlotMedia, updateSong, deleteSlotMedia })
          expect(media()).toMatchObject({ files: { third: VIDEO }, backdropsOnly: true })
          media().onAdd('square'); await settle()
          expect(setSlotMedia).toHaveBeenCalledExactlyOnceWith(song.id, 'square', '/tmp/바다.mov', 'landscape')
          await pickView({ fourth: 'wave' }, 'fourth')
          expect(deleteSlotMedia).not.toHaveBeenCalled()
          await pickView({ square: 'radar' }, 'square')
          expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { square_view: 'radar' } })
          expect(deleteSlotMedia).toHaveBeenCalledExactlyOnceWith(song.id, 'square', 'landscape')
          expect(media().files).toEqual({ third: VIDEO })
        })
        it('그림을 저장하지 못하면 가로 파일도 남긴다', async () => {
          const deleteSlotMedia = vi.fn()
          await lay(wide({ third: VIDEO }), { deleteSlotMedia, updateSong: vi.fn().mockRejectedValue(new ApiError(500, '실패', [])) })
          await pickView({ third: 'wave' }, 'third')
          expect([deleteSlotMedia.mock.calls, media().files]).toEqual([[], { third: VIDEO }])
        })
        it('레이아웃을 바꿔 칸이 없어져도 파일과 색은 지우라고 하지 않고, 트래커 색은 가로 설정에 저장한다', async () => {
          const updateSong = vi.fn<(id: string, patch: { export_defaults: object }) => Promise<Song>>(async () => current)
          const deleteSlotMedia = vi.fn()
          await lay(wide({ third: VIDEO }), { updateSong, deleteSlotMedia })
          const color = visualizerPicker().props.trackerColor as TrackerColorControl
          color.onChange({ square: 'blue', third: 'auto', fourth: 'red' }); await settle()
          expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { tracker_colors: { square: 'blue', third: 'auto' } } })
          expect(monitorSettings()).toMatchObject({ trackerColors: { square: 'blue', third: 'auto' } })
          await choose('tall')
          expect(updateSong.mock.lastCall![1].export_defaults).toMatchObject({ layout: 'tall', tracker_colors: { square: 'blue' } })
          expect(deleteSlotMedia).not.toHaveBeenCalled()
          await choose('collage')
          expect(updateSong.mock.lastCall![1].export_defaults).toMatchObject({ tracker_colors: { square: 'blue', third: 'auto' } })
          expect(media().files).toEqual({ third: VIDEO })
        })
      })
      it('레이아웃을 바꿔도 칸의 파일은 그대로이고, 음표가 없어도 칸에 넣을 수 있다', async () => {
        await open({ ...filled({ third: VIDEO }), note_count: 0, status: { ...song.status, notes: 'none' } }, { updateSong: vi.fn(async () => filled({ third: VIDEO }, { third_view: 'wave' })) })
        expect(visualizerPicker().props).toMatchObject({ disabled: false, viewsLocked: true })
        ;(element(parent!.tree, (item) => item.type === UprightLayoutPicker).props.onChange as (layout: string) => void)('panel'); await settle()
        expect([monitorSettings().layout, media().files]).toEqual(['panel', { third: VIDEO }])
      })
      it('둘째 그림은 「그림 두 칸」과 「위아래 그림」의 배경 묶음에서 넣고 빼며, 단색이거나 다른 레이아웃이면 없다', async () => {
        const deleteSlotMedia = vi.fn(async () => filled({}))
        const updateSong = vi.fn(async () => current)
        await open(filled({ closeup: VIDEO }), { deleteSlotMedia, updateSong })
        const remove = () => findElement(parent!.tree, (item) => item.type === RemoveSlotFile && item.props.place === '둘째 그림')
        const add = () => findElement(parent!.tree, (item) => item.type === AddSlotFile && item.props.place === '둘째 그림')
        expect(add()!.props.file).toEqual(VIDEO)
        click(remove()!); await settle()
        expect(deleteSlotMedia).toHaveBeenCalledExactlyOnceWith(song.id, 'closeup', 'portrait')
        expect(add()!.props.file).toBeUndefined()
        await pick('미리보기 배경', 'solid'); expect(add()).toBeUndefined()
        await pick('미리보기 배경', 'image'); expect(add()).toBeDefined()
        const turn = async (layout: string) => { (element(parent!.tree, (item) => item.type === UprightLayoutPicker).props.onChange as (layout: string) => void)(layout); await settle() }
        for (const [layout, shown] of [['cinema', false], ['twin', true], ['pillar', false]] as const) { await turn(layout); expect([layout, add() !== undefined]).toEqual([layout, shown]) }
      })
    })
    it('레이아웃을 골라 본 뒤 전체 배경이나 단색으로 돌아가면 고르기 전 값으로 되돌리고, 되돌리기는 한 단계씩 거슬러 간다', async () => {
      const updateSong = vi.fn().mockImplementation(async () => imaged())
      api = { ...api, updateSong } as unknown as Api
      await mount(imaged())
      await choose('tall'); await parent!.flush(); await choose(undefined); await parent!.flush()
      expect(slots()).toEqual(BEFORE)
      expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { layout: null, box_tone: 'auto', wide_view: 'off', second_view: null } })
      await choose('tall'); await pick('미리보기 배경', 'solid')
      expect(slots()).toEqual(BEFORE)
      const TALL = { square: 'graph', wide: 'bars', second: 'graph', layout: 'tall', tone: 'light' }
      const trail: unknown[] = []
      for (let index = 0; index < 4; index += 1) { await undo(); trail.push(slots()) }
      expect(trail).toEqual([TALL, BEFORE, TALL, BEFORE])
      expect(undoButton().props.disabled).toBe(true)
    })
    it('되돌린 레이아웃에서도 전체 배경으로 돌아가면 고르기 전 값을 쓴다', async () => {
      await mount(imaged())
      await choose('tall'); await choose(undefined); await undo()
      expect(slots()).toMatchObject({ wide: 'bars', layout: 'tall' })
      await choose(undefined)
      expect(slots()).toEqual(BEFORE)
    })
    it('레이아웃을 고른 뒤 칸을 직접 바꾸면 전체 배경에 다녀와도 고른 칸을 그대로 둔다', async () => {
      await mount(imaged())
      await choose('tall')
      chooseViews({ square: 'ring', wide: 'heat', second: 'trail' }); await parent!.flush()
      await choose(undefined)
      expect(slots()).toMatchObject({ square: 'ring', wide: 'heat', layout: undefined })
      await choose('tall')
      expect(slots()).toMatchObject({ square: 'ring', wide: 'heat', second: 'trail', layout: 'tall' })
    })
    it('레이아웃을 고른 뒤 바꾼 칸만 남기고, 손대지 않은 칸과 밝기는 전체 배경에서 고르기 전 값으로 돌린다', async () => {
      await mount(imaged({ square_view: 'off' }))
      await choose('tall')
      expect(slots()).toMatchObject({ square: 'radar', tone: 'light' })
      chooseViews({ wide: 'heat' }); await parent!.flush()
      await choose(undefined)
      expect(slots()).toMatchObject({ square: 'off', wide: 'heat', layout: undefined, tone: 'auto' })
    })
    it('이미 고른 그림을 다시 눌러도 전체 배경에서 고르기 전 값으로 돌아간다', async () => {
      await mount(imaged())
      await choose('tall')
      chooseViews({}); await parent!.flush()
      await choose(undefined)
      expect(slots()).toEqual(BEFORE)
    })
    it('레이아웃을 고른 뒤 칸을 바꿨으면 단색에 다녀와도 레이아웃과 칸을 그대로 둔다', async () => {
      await mount(imaged())
      await choose('tall')
      chooseViews({ second: 'trail' }); await parent!.flush()
      const picked = slots()
      await pick('미리보기 배경', 'solid'); await pick('미리보기 배경', 'image')
      expect(slots()).toEqual(picked)
    })
    it('콜라주는 둘째 칸을 Melody Trail로 채운다', async () => {
      await mount(imaged())
      await choose('collage')
      expect(slots()).toEqual({ square: 'graph', wide: 'bars', second: 'trail', third: 'wave', fourth: 'ridge', tone: 'light', layout: 'collage' })
    })
    it('콜라주의 비어 있는 네모 칸은 Beat Ring으로 채운다', async () => {
      await mount(imaged({ square_view: 'off' }))
      await choose('collage')
      expect(slots()).toMatchObject({ square: 'ring', second: 'trail' })
    })
    it('작은 칸 없이 저장한 콜라주는 다시 고르거나 띠로 바꿔도 비워 둔다', async () => {
      await mount(imaged({ layout: 'collage', square_view: 'radar', wide_view: 'bars', second_view: 'trail', box_tone: 'light' }))
      await choose(undefined); await choose('collage')
      expect(pickedViews()).toEqual({ square: 'radar', wide: 'bars', second: 'trail' })
      await choose('strip')
      expect(pickedViews()).toEqual({ square: 'radar', wide: 'bars', second: 'trail' })
    })
    it('저장된 세로 그림에서 띠로 바꾸면 새로 생긴 작은 칸만 채운다', async () => {
      await mount(imaged({ layout: 'tall', square_view: 'off', wide_view: 'bars', second_view: 'graph' }))
      await choose('strip')
      expect(pickedViews()).toEqual({ square: 'off', wide: 'bars', second: 'graph', third: 'wave', fourth: 'ridge' })
    })
    it('계기 가득은 비어 있는 칸을 저마다 다른 비주얼라이저로 채운다', async () => {
      await mount(imaged({ square_view: 'off' }))
      await choose('gauge')
      expect(slots()).toEqual({ square: 'radar', wide: 'bars', second: 'ridge', third: 'ring', fourth: 'spectrum', fifth: 'plexus', tone: 'light', layout: 'gauge' })
    })
    it('계기 가득에서 고른 작은 세 칸을 화면에 보이고 저장한다', async () => {
      const updateSong = vi.fn().mockImplementation(async () => imaged())
      api = { ...api, updateSong } as unknown as Api
      await mount(imaged({ layout: 'gauge', square_view: 'radar', wide_view: 'bars', second_view: 'ridge', third_view: 'ring', fourth_view: 'spectrum', fifth_view: 'plexus' }))
      const chosen = { third: 'wave', fourth: 'ridge', fifth: 'spectrum' } as const
      chooseViews(chosen); await parent!.flush()
      expect(pickedViews()).toMatchObject(chosen)
      expect(updateSong).toHaveBeenCalledExactlyOnceWith(song.id, { export_defaults: { third_view: 'wave', fourth_view: 'ridge', fifth_view: 'spectrum' } })
    })
    it('저장된 띠에서 계기 가득으로 바꾸면 비워 둔 칸은 두고 새로 생긴 칸만 채운다', async () => {
      await mount(imaged({ layout: 'strip', square_view: 'radar', wide_view: 'bars', second_view: 'trail', third_view: 'wave' }))
      await choose('gauge')
      expect(pickedViews()).toEqual({ square: 'radar', wide: 'bars', second: 'trail', third: 'wave', fifth: 'plexus' })
    })
    it('그림 크게는 네 칸을 저마다 다른 비주얼라이저로 채우고 둘째 네모 칸은 비워 둔다', async () => {
      await mount(imaged({ square_view: 'off' }))
      await choose('scene')
      expect(pickedViews()).toEqual({ square: 'graph', wide: 'rhythm', third: 'spectrum', fourth: 'ring' })
      expect(slots()).toMatchObject({ tone: 'light', layout: 'scene' })
    })
    it('저장된 그림 크게에서 다른 레이아웃으로 바꾸면 그때 생기는 둘째 네모 칸을 채운다', async () => {
      await mount(imaged({ layout: 'scene', square_view: 'graph', wide_view: 'rhythm', third_view: 'wave' }))
      await choose('collage')
      expect(pickedViews()).toEqual({ square: 'graph', wide: 'rhythm', second: 'trail', third: 'wave' })
    })
    it('비워 둔 둘째 네모 칸은 그림 크게를 거쳐 돌아와도 비어 있다', async () => {
      await mount(imaged({ layout: 'tall', square_view: 'radar', wide_view: 'bars' }))
      await choose('scene')
      await choose('tall')
      expect(pickedViews()).toMatchObject({ square: 'radar', wide: 'bars', second: undefined })
    })
    it.each([undefined, 'scene'] as const)('저장된 레이아웃이 %s일 때 직접 끈 둘째 칸은 그림 크게를 거쳐도 다시 채우지 않는다', async (layout) => {
      await mount(imaged({ layout }))
      await choose('tall')
      expect(pickedViews()).toMatchObject({ second: 'graph' })
      chooseViews({ second: 'off' }); await parent!.flush()
      await choose('scene')
      await choose('tall')
      expect(pickedViews()).toMatchObject({ second: 'off' })
      await choose('gauge')
      expect(pickedViews()).toMatchObject({ second: 'off' })
    })
    it('띠는 둘째 칸을 Melody Trail로 채운다', async () => {
      await mount(imaged())
      await choose('strip')
      expect(slots()).toEqual({ square: 'graph', wide: 'bars', second: 'trail', third: 'wave', fourth: 'ridge', tone: 'light', layout: 'strip' })
    })
    it('가사 판은 둘째 칸을 Melody Trail로 채우고, 세로 그림을 거쳐 골라도 전체 배경의 값을 기억한다', async () => {
      await mount(imaged())
      await choose('sheet')
      const filled = { square: 'graph', wide: 'bars', second: 'trail', tone: 'light' }
      expect(slots()).toEqual({ ...filled, layout: 'sheet' })
      await choose('tall')
      expect(slots()).toEqual({ ...filled, layout: 'tall' })
      await choose(undefined)
      expect(slots()).toEqual(BEFORE)
    })
    it('저장된 세로 그림에서 가사 판으로 바꾸면 고른 칸과 밝기를 그대로 둔다', async () => {
      const updateSong = vi.fn().mockImplementation(async () => imaged())
      api = { ...api, updateSong } as unknown as Api
      const kept = { square: 'off', wide: 'bars', second: 'graph', tone: 'dark' }
      await mount(imaged({ layout: 'tall', box_tone: 'dark', square_view: 'off', wide_view: 'bars', second_view: 'graph' }))
      await choose(undefined); await choose('sheet')
      expect(slots()).toEqual({ ...kept, layout: 'sheet' })
      const reasons: unknown[] = []; findElement(parent!.tree, (item) => { if (item.type === LockTip) reasons.push(item.props.reason); return false })
      expect(reasons).toContain('「가사 판」에서는 자막 박스를 쓰지 않습니다.')
      await parent!.flush()
      expect(savedDefaults(updateSong)).toEqual({ layout: 'sheet', second_view: 'graph' })
    })
    it('저장된 세로 그림은 전체 배경으로 바꿔도 지금 값을 남기고, 다시 골라도 끈 칸을 채우지 않는다', async () => {
      await mount(imaged({ layout: 'tall', box_tone: 'dark', square_view: 'off', wide_view: 'bars', second_view: 'graph' }))
      const kept = { square: 'off', wide: 'bars', second: 'graph', tone: 'dark' }
      expect(slots()).toEqual({ ...kept, layout: 'tall' })
      await choose(undefined)
      expect(slots()).toEqual({ ...kept, layout: undefined })
      await choose('tall')
      expect(slots()).toEqual({ ...kept, layout: 'tall' })
    })
    it('세로 그림이면 자막 박스·불투명도·배경에 맞추기를 잠그고, 단색이면 세로 그림 카드를 잠근다', async () => {
      await mount(imaged())
      const reasons = () => { const found: unknown[] = []; findElement(parent!.tree, (item) => { if (item.type === LockTip) found.push(item.props.reason); return false }); return found }
      const auto = () => (select('밝기').props.options as { value: string; disabled?: boolean }[]).find(({ value }) => value === 'auto')!.disabled
      const BOX = '「세로 그림」에서는 자막 박스를 쓰지 않습니다.'
      expect([reasons().includes(BOX), auto(), layoutPicker().props.splitLock]).toEqual([false, false, null])
      await choose('tall')
      expect(reasons().filter((reason) => reason === BOX)).toHaveLength(2)
      expect(auto()).toBe(true)
      expect(element(parent!.tree, (item) => item.type === BoxOpacityInput).props.disabled).toBe(true)
      expect(select('밝기').props.disabled).toBe(false)
      await pick('미리보기 배경', 'solid')
      expect(layoutPicker().props).toMatchObject({ splitLock: '배경이 단색이면 고를 수 없습니다.', value: undefined })
      expect(reasons()).not.toContain(BOX)
    })
    it('비주얼라이저가 꺼져 있으면 자막이 그리는 외곽선이 있을 때만 도트를 고를 수 있다', async () => {
      const lock = async (layout: 'sheet' | 'strip' | 'tall' | undefined, outlines_off?: LandscapeOutlines) => { await mount(imaged({ layout, outlines_off, box: false, square_view: 'off', wide_view: 'off', second_view: 'off' })); const { dotsLock } = element(parent!.tree, (item) => item.type === ScreenThemePicker).props; parent!.unmount(); return dotsLock !== null }
      expect([await lock('sheet'), await lock('strip', ['background', 'lyrics']), await lock('tall', ['lyrics'])]).toEqual([false, false, false])
      expect([await lock('sheet', ['background', 'lyrics']), await lock('strip', ['background', 'lyrics', 'wide', 'square', 'second']), await lock(undefined)]).toEqual([true, true, true])
    })
    const outlineOf = (area: OutlineArea, place = '칸') => {
      const group = area === 'background' || area === 'lyrics' ? element(parent!.tree, (item) => item.type === OutlineCheck && item.props.name === (area === 'lyrics' ? '가사' : '배경')) : (visualizerPicker().props.outline as (slot: OutlineArea, place: string) => Element)(area, place)
      return group.props as unknown as Parameters<typeof OutlineCheck>[0]
    }
    it('외곽선을 끄면 바로 미리보기에 보이고 저장하며, 되돌리기로 하나씩 되돌리고, 다시 켜면 지운다', async () => {
      const updateSong = vi.fn().mockImplementation(async () => imaged())
      api = { ...api, updateSong } as unknown as Api
      await mount(imaged({ layout: 'tall', second_view: 'trail' }))
      const turn = async (area: OutlineArea, shown: boolean) => { outlineOf(area).onChange(shown); await parent!.flush(); await parent!.flush() }
      for (const area of ['background', 'lyrics', 'square', 'second'] as const) expect(outlineOf(area)).toMatchObject({ shown: true, lock: null, disabled: false })
      await turn('second', false)
      expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { outlines_off: ['second'] } })
      await turn('background', false)
      expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { outlines_off: ['background', 'second'] } })
      expect(monitorSettings().outlinesOff).toEqual(['background', 'second'])
      expect([outlineOf('background').shown, outlineOf('lyrics').shown]).toEqual([false, true])
      await undo()
      expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { outlines_off: ['second'] } })
      await turn('second', true)
      expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { outlines_off: null } })
    })
    it('눌러도 바뀌는 것이 없는 외곽선은 잠근다', async () => {
      const locks = async (song: Song) => { await mount(song); const found = (['background', 'lyrics', 'square', 'wide'] as const).map((area) => outlineOf(area).lock !== null); parent!.unmount(); return found }
      const boxed = imaged({ box: true })
      expect(await locks(boxed)).toEqual([true, false, false, true])
      expect(await locks(imaged({ box: false }))).toEqual([true, true, false, true])
      expect(await locks({ ...boxed, has_lyrics: false })).toEqual([true, true, false, true])
      expect(await locks({ ...boxed, status: { ...boxed.status, alignment: 'none' } } as unknown as Song)).toEqual([true, true, false, true])
      expect(await locks(imaged({ layout: 'tall', wide_view: 'bars' }))).toEqual([false, false, false, false])
    })
    it('가사도 비주얼라이저도 없는 전체 배경에서는 도트를 잠근다', async () => {
      await mount({ ...imaged({ box: true, square_view: 'off', wide_view: 'off' }), has_lyrics: false })
      expect(element(parent!.tree, (item) => item.type === ScreenThemePicker).props.dotsLock).not.toBeNull()
    })
    it('음표가 없는 곡도 「띠」의 칸 줄은 고를 수 있게 목록을 열어 둔다', async () => {
      const picker = async (layout: 'strip' | 'tall') => { await mount({ ...imaged({ layout }), note_count: 0 }); const { disabled, viewsLocked } = visualizerPicker().props; const outline = outlineOf('wide'); const small = outlineOf('third').lock; parent!.unmount(); return { disabled, viewsLocked, outline: [outline.disabled, outline.lock], small } }
      expect(await picker('strip')).toEqual({ disabled: false, viewsLocked: true, outline: [false, null], small: '이 곡에 음표가 없습니다.' })
      expect(await picker('tall')).toMatchObject({ disabled: true, viewsLocked: true })
    })
    it('세로에서 끈 외곽선은 가로와 따로 저장한다', async () => {
      const updateSong = vi.fn().mockImplementation(async () => imaged())
      api = { ...api, updateSong } as unknown as Api
      await mount(imaged({ layout: 'tall', outlines_off: ['lyrics'] }))
      const turn = async (to: string) => { (element(parent!.tree, (item) => item.props['aria-label'] === '화면 방향').props.onValueChange as (to: string) => void)(to); await parent!.flush() }
      await turn('portrait')
      expect(outlineOf('lyrics').shown).toBe(true)
      outlineOf('sixth').onChange(false); await parent!.flush()
      expect(monitorSettings().outlinesOff).toEqual(['sixth'])
      await turn('landscape')
      expect(monitorSettings().outlinesOff).toEqual(['lyrics'])
      await parent!.flush()
      expect(savedDefaults(updateSong)).toEqual({ portrait: { outlines_off: ['sixth'] } })
    })
    it('가사 크기를 바꾸면 저장하고, 100%로 되돌리면 지운다', async () => {
      const updateSong = vi.fn().mockImplementation(async () => imaged())
      api = { ...api, updateSong } as unknown as Api
      await mount(imaged({ lyric_scale: 120 }))
      const scale = () => element(parent!.tree, (item) => item.type === LyricScaleInput)
      expect(scale().props.value).toBe(120)
      ;(scale().props.onChange as (value: number) => void)(100); await parent!.flush()
      expect(updateSong).toHaveBeenCalledExactlyOnceWith(song.id, { export_defaults: { lyric_scale: null } })
    })
  })
  it('화면 테마를 고르면 도트를 그 테마의 값으로 맞추고, 비주얼라이저가 꺼져 있으면 도트를 잠근다', async () => {
    const updateSong = vi.fn().mockImplementation(async () => ({ ...song, note_count: 3 }))
    api = { ...api, updateSong } as unknown as Api
    const viewed = (view: string) => ({ ...song, note_count: 3, status: { ...song.status, notes: 'ready' }, export_defaults: { square_view: view, screen_dots: true } }) as unknown as Song
    await mount(viewed('radar'))
    const picker = () => element(parent!.tree, (item) => item.type === ScreenThemePicker).props as unknown as Parameters<typeof ScreenThemePicker>[0]
    const part = async (type: unknown) => { const drawn = new HookHarness(() => ScreenThemePicker(picker())); await drawn.flush(); const found = element(drawn.tree, (item) => item.type === type).props; drawn.unmount(); return found }
    const theme = async (value?: string) => { ((await part(ThemePopover)).onPick as (value?: string) => void)(value); await parent!.flush() }
    const dots = async (checked: boolean) => { ((await part(Checkbox.Line)).onChange as (event: object) => void)({ target: { checked } }); await parent!.flush() }
    expect([(await part(ThemePopover)).value, (await part(ThemePopover)).follow, (await part(Checkbox.Line)).checked, (await part(Checkbox.Line)).disabled]).toEqual([undefined, '앱 테마대로', true, false])
    await theme('dither')
    expect((await part(Checkbox.Line)).checked).toBe(true)
    await theme('akira')
    expect([(await part(ThemePopover)).value, (await part(Checkbox.Line)).checked]).toEqual(['akira', false])
    await theme(undefined)
    expect(picker()).toMatchObject({ theme: undefined, dots: undefined })
    await theme('default')
    expect([(await part(ThemePopover)).value, (await part(Checkbox.Line)).checked]).toEqual(['default', false])
    await theme('rpg')
    expect((await part(Checkbox.Line)).checked).toBe(true)
    await dots(false); expect(picker()).toMatchObject({ theme: 'rpg', dots: false })
    await dots(true); expect(picker().dots).toBeUndefined()
    await dots(false); await parent!.flush()
    expect(savedDefaults(updateSong)).toMatchObject({ screen_theme: 'rpg', screen_dots: false })
    parent!.unmount(); await mount(viewed('off'))
    expect(picker().dotsLock).toBe('비주얼라이저를 켜면 바꿀 수 있습니다.')
    parent!.unmount(); await mount({ ...viewed('off'), note_count: 0 })
    expect(picker().dotsLock).toBe('이 곡에 음표가 없습니다.')
    expect([(await part(Checkbox.Line)).disabled, (await part(ThemePopover)).disabled]).toEqual([true, false])
  })
  it('되돌리기는 누를 때마다 직전 변경을 하나씩 취소하고 저장하며, 되돌릴 것이 없으면 이유를 달고 잠근다', async () => {
    const updateSong = vi.fn().mockResolvedValue(song)
    api = { ...api, updateSong } as unknown as Api
    await mount()
    const reason = () => element(parent!.tree, (item) => item.type === LockTip && findElement(item.props.children as ReactNode, (child) => child.props.children === '되돌리기') !== undefined).props.reason
    const seen = () => [monitorSettings().resolution, monitorSettings().squareView, monitorSettings().wideView]
    expect([undoButton().props.disabled, reason()]).toEqual([true, '되돌릴 화면 설정이 없습니다'])
    await pickIn('미리보기 해상도', '1920x1080')
    chooseViews({ square: 'graph' }); await parent!.flush()
    chooseViews({ square: 'graph' }); await parent!.flush()
    chooseViews({ wide: 'heat' }); await parent!.flush()
    expect(reason()).toBeNull()
    await undo(); expect(seen()).toEqual(['1920x1080', 'graph', 'off'])
    expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { wide_view: 'off' } })
    await undo(); expect(seen()).toEqual(['1920x1080', 'off', 'off'])
    await undo(); expect(seen()).toEqual(['1280x720', 'off', 'off'])
    expect([undoButton().props.disabled, reason()]).toEqual([true, '되돌릴 화면 설정이 없습니다'])
  })
  it('저장된 화면 설정은 unsaved가 아니고, 떠날 때 묻지 않는다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    api = { ...api, updateSong: vi.fn().mockResolvedValue(song) } as unknown as Api
    await mount()
    await pickIn('미리보기 해상도', '1920x1080'); await parent!.flush()
    expect(guards.unsaved()).toBe(false)
    await expect(guards.confirm()).resolves.toBe(true)
  })
  it('가수를 편집하고 비우거나 취소할 수 있다', async () => {
    const updateSong = vi.fn().mockResolvedValue(song)
    api = { ...api, updateSong } as unknown as Api
    await mount({ ...song, artist: '가수' })
    let artist = await openHeader('가수')
    artist.type(''); await parent!.flush()
    artist.commit(); await parent!.flush(); await parent!.flush()
    expect(updateSong).toHaveBeenCalledWith(song.id, { artist: '' })
    expect(header('가수').editing).toBe(false)
    artist = await openHeader('가수')
    artist.type('다른 가수'); await parent!.flush()
    artist.cancel(); await parent!.flush()
    expect(updateSong).toHaveBeenCalledTimes(1)
    expect(header('가수').editing).toBe(false)
  })
  it('루비와 카드, 카운트다운을 고치면 저장한다', async () => {
    const updateSong = vi.fn().mockResolvedValue(song)
    api = { ...api, updateSong } as unknown as Api
    await mount({ ...song, has_ruby: true })
    for (const label of ['루비 표시', '곡 정보 카드', '카운트다운']) {
      const checkbox = element(parent!.tree, (item) => item.type === Checkbox.Line && item.props['aria-label'] === label)
      ;(checkbox.props.onChange as (event: object) => void)({ target: { checked: true } }); await parent!.flush()
    }
    const card = element(parent!.tree, (item) => item.props.label === '곡 정보 카드 길이')
    expect((card.props.onCommit as (value: number) => boolean)(7.5)).toBe(true); await parent!.flush()
    const countdown = element(parent!.tree, (item) => item.props.label === '카운트다운 앞 공백')
    expect((countdown.props.onCommit as (value: number) => boolean)(8)).toBe(true); await parent!.flush()
    await parent!.flush()
    expect(savedDefaults(updateSong)).toEqual({ ruby: true, title_card: { seconds: 7.5 }, countdown: { min_gap: 8 } })
  })
  it('루비 없는 곡은 루비 표시를 비활성화한다', async () => {
    const updateSong = vi.fn().mockResolvedValue(song)
    api = { ...api, updateSong } as unknown as Api
    await mount({ ...song, has_ruby: false, export_defaults: exportDefaults({ ruby: true }) })
    const checkbox = element(parent!.tree, (item) => item.type === Checkbox.Line && item.props['aria-label'] === '루비 표시')
    expect(checkbox.props.disabled).toBe(true)
    expect(checkbox.props.checked).toBe(false)
    expect(updateSong).not.toHaveBeenCalled()
    expect(lockReason('루비 표시')).toBe('이 곡 가사에 루비가 없습니다')
    expect(findElement(parent!.tree, (item) => item.props.children === '이 곡 가사에 루비가 없습니다')).toBeUndefined()
    child!.unmount(); parent!.unmount()
    await mount({ ...song, has_ruby: true })
    expect(lockReason('루비 표시')).toBeNull()
  })
  it.each([
    ['음표가 없으면', { status: { separation: 'ready', notes: 'none', alignment: 'ready' } }, '먼저 만들기를 마쳐 주세요.'],
    ['음표가 오래됐으면', { status: { separation: 'ready', notes: 'stale', alignment: 'ready' } }, '먼저 만들기를 마쳐 주세요.'],
    ['찾은 음표가 0개면', { note_count: 0 }, '이 곡에 음표가 없습니다.']
  ] as const)('%s 비주얼라이저를 잠그고 이유를 단다', async (_name, patch, reason) => {
    await mount({ ...song, ...patch, export_defaults: exportDefaults({ square_view: 'radar', wide_view: 'bars' }) })
    const picker = visualizerPicker()
    expect(picker.props.disabled).toBe(true)
    expect([pickedViews().square, pickedViews().wide]).toEqual(['off', 'off'])
    expect(lockReason('비주얼라이저')).toBe(reason)
  })
  it('비주얼라이저를 고르면 저장하고, 지금 값을 다시 고르면 저장도 되돌릴 것도 늘지 않는다', async () => {
    const updateSong = vi.fn().mockResolvedValue(song)
    api = { ...api, updateSong } as unknown as Api
    await mount()
    expect(lockReason('비주얼라이저')).toBeNull()
    expect([pickedViews().square, pickedViews().wide]).toEqual(['off', 'off'])
    chooseViews({ square: 'trail' }); await parent!.flush()
    chooseViews({ wide: 'heat' }); await parent!.flush(); await parent!.flush()
    expect([pickedViews().square, pickedViews().wide]).toEqual(['trail', 'heat'])
    expect(savedDefaults(updateSong)).toEqual({ square_view: 'trail', wide_view: 'heat' })
    const saves = updateSong.mock.calls.length
    chooseViews({ wide: 'heat' }); await parent!.flush()
    expect(updateSong).toHaveBeenCalledTimes(saves)
    await undo()
    expect([pickedViews().square, pickedViews().wide]).toEqual(['trail', 'off'])
  })
  it('칸마다 따라갈 소리를 차례로 고르면 앞서 고른 칸도 그대로 두고 함께 저장한다', async () => {
    const updateSong = vi.fn().mockResolvedValue(song)
    api = { ...api, updateSong } as unknown as Api
    await mount({ ...song, background: { filename: 'background.png', original_name: '사진.png' }, export_defaults: exportDefaults({ layout: 'tall', background: 'image', square_view: 'spectrum', wide_view: 'bars', second_view: 'wave' }) })
    const chooseSource = async (place: string, source: string) => {
      const picker = new HookHarness(() => VisualizerPicker(visualizerPicker().props as unknown as Parameters<typeof VisualizerPicker>[0]))
      await picker.flush()
      const slot = element(picker.tree, (item) => item.type === ViewPicker && item.props.place === place)
      const { type, props } = element(slot.props.settings as ReactNode, (item) => 'source' in item.props)
      const control = element((type as (props: object) => ReactNode)(props), (item) => item.type === SegmentedControl)
      ;(control.props.onValueChange as (value: string) => void)(source)
      picker.unmount()
      await parent!.flush()
    }
    await chooseSource('오른쪽 위', 'vocals')
    await chooseSource('오른쪽 아래', 'mr')
    expect(visualizerPicker().props.sources).toEqual({ square: 'vocals', second: 'mr' })
    await parent!.flush()
    expect(savedDefaults(updateSong)).toMatchObject({ square_source: 'vocals', second_source: 'mr' })
  })
  it('밝기를 고르면 저장한다', async () => {
    const updateSong = vi.fn().mockResolvedValue(song)
    api = { ...api, updateSong } as unknown as Api
    await mount({ ...song, export_defaults: exportDefaults({ box: true }) })
    const tone = () => element(parent!.tree, (item) => item.type === Select && item.props.label === '밝기')
    expect(tone().props.value).toBe('dark')
    for (const value of ['light', 'auto', 'dark']) {
      ;(tone().props.onValueChange as (value: string) => void)(value); await parent!.flush()
      expect(tone().props.value).toBe(value)
      await parent!.flush()
      expect(updateSong).toHaveBeenLastCalledWith(song.id, { export_defaults: { box_tone: value } })
    }
  })
  it.each(['해상도', '미리보기 배경', '밝기'])('%s에서 지금 값을 다시 고르면 저장하지 않는다', async (label) => {
    const updateSong = vi.fn().mockResolvedValue(song)
    api = { ...api, updateSong } as unknown as Api
    await mount({ ...song, export_defaults: exportDefaults({ box: true }) })
    const select = selectNamed(label)
    ;(select.props.onValueChange as (value: unknown) => void)(select.props.value); await parent!.flush()
    expect(undoButton().props.disabled).toBe(true)
    expect(updateSong).not.toHaveBeenCalled()
  })
  it('박스 불투명도는 값이 바뀌었을 때만 저장한다', async () => {
    const updateSong = vi.fn().mockResolvedValue(song)
    api = { ...api, updateSong } as unknown as Api
    await mount({ ...song, export_defaults: exportDefaults({ box: true }) })
    const commit = (value: string) => (element(parent!.tree, (item) => item.type === BoxOpacityInput).props.onCommit as (value: string) => void)(value)
    commit('60'); await parent!.flush()
    expect(updateSong).not.toHaveBeenCalled()
    commit('40'); await parent!.flush()
    expect(updateSong).toHaveBeenCalledExactlyOnceWith(song.id, { export_defaults: { box_opacity: 40 } })
  })
  it('배경은 곡에 있는 것만 고를 수 있다', async () => {
    const labels = () => (element(parent!.tree, (item) => item.type === Select && item.props['aria-label'] === '미리보기 배경').props.options as { label: string }[]).map((option) => option.label)
    await mount(); expect(labels()).toEqual(['단색'])
    child!.unmount(); parent!.unmount()
    await mount({ ...song, source: { ...song.source!, video: true }, background: { filename: 'background.png', original_name: '배경.png' } })
    expect(labels()).toEqual(['원본 영상', '배경 이미지', '단색'])
  })
  it.each([
    ['자막 박스만 켜면', { box: true, square_view: 'off', wide_view: 'off' }, {}, false],
    ['왼쪽 칸만 켜면', { box: false, square_view: 'graph', wide_view: 'off' }, {}, false],
    ['아래 칸만 켜면', { box: false, square_view: 'off', wide_view: 'rhythm' }, {}, false],
    ['예전 음정 막대만 켜면', { box: false, pitch_bars: true }, {}, false],
    ['모두 끄면', { box: false, square_view: 'off', wide_view: 'off' }, {}, true],
    ['비주얼라이저를 켰어도 음표가 없으면', { box: false, square_view: 'radar', wide_view: 'bars' }, { note_count: 0 }, true]
  ] as const)('%s 밝기와 불투명도의 잠금이 정해진다', async (_name, export_defaults, patch, locked) => {
    await mount({ ...song, ...patch, export_defaults: exportDefaults(export_defaults) })
    expect(element(parent!.tree, (item) => item.type === Select && item.props.label === '밝기').props.disabled).toBe(locked)
    expect(element(parent!.tree, (item) => item.type === BoxOpacityInput).props.disabled).toBe(locked)
    expect(lockReason('밝기')).toBe(locked ? '자막 박스나 비주얼라이저를 켜면 바꿀 수 있습니다.' : null)
  })
  it.each([
    ['저장한 비주얼라이저 설정을', { square_view: 'graph', wide_view: 'rhythm' }, ['graph', 'rhythm']],
    ['예전 음정 막대 설정을 레이더 + 음정 막대로', { pitch_bars: true }, ['radar', 'bars']],
    ['예전 음정 막대 위에 한 칸만 고친 설정을', { pitch_bars: true, square_view: 'off' }, ['off', 'bars']]
  ] as const)('%s 고른 채로 연다', async (_name, export_defaults, expected) => {
    await mount({ ...song, export_defaults: exportDefaults(export_defaults) })
    const picker = visualizerPicker()
    expect(picker.props.disabled).toBe(false)
    expect([pickedViews().square, pickedViews().wide]).toEqual(expected)
  })
  it.each([
    ['곡 정보 카드 길이', '7', { title_card: { seconds: 7 } }],
    ['카운트다운 앞 공백', '8', { countdown: { min_gap: 8 } }]
  ] as const)('%s 입력은 확정할 때 저장하고, 저장하는 동안 잠기거나 사라지지 않는다', async (label, value, patch) => {
    let finish!: (updated: Song) => void
    const updateSong = vi.fn().mockImplementationOnce(() => new Promise<Song>((resolve) => { finish = resolve })).mockResolvedValue(song)
    api = { ...api, updateSong } as unknown as Api
    await mount({ ...song, export_defaults: exportDefaults({ title_card: { seconds: 5 }, countdown: { min_gap: 5 } }) })
    child!.unmount()
    child = new HookHarness(() => {
      const item = element(parent!.tree, (entry) => entry.props.label === label)
      return (item.type as (props: Record<string, unknown>) => ReactNode)(item.props)
    })
    await child.flush()
    let input = element(child.tree, isInput)
    typeInto(input, value); await child.flush(); await parent!.flush()
    expect(undoButton().props.disabled).toBe(false)
    expect(updateSong).not.toHaveBeenCalled()
    input = element(child.tree, isInput)
    blurWith(input, value); await child.flush(); await parent!.flush()
    child.rerender(); await child.flush()
    expect(updateSong).toHaveBeenCalledExactlyOnceWith(song.id, { export_defaults: patch })
    expect(element(child.tree, isInput).props).toMatchObject({ disabled: false, value })
    finish(song); await parent!.flush(); child.rerender(); await child.flush()
    expect(element(child.tree, isInput).props).toMatchObject({ disabled: false, value })
  })
  it.each([
    ['곡 정보 카드 길이', 2, 15],
    ['카운트다운 앞 공백', 3, 60]
  ] as const)('%s 입력은 0.5초 단위와 범위를 넘기고, 완성되지 않은 글자로 벗어나면 저장한 값으로 돌아간다', async (label, min, max) => {
    await mount({ ...song, export_defaults: exportDefaults({ title_card: { seconds: 5 }, countdown: { min_gap: 5 } }) })
    const found = element(parent!.tree, (entry) => entry.props.label === label)
    const onCommit = vi.fn(() => true)
    const harness = new HookHarness(() => (found.type as (props: Record<string, unknown>) => ReactNode)({ ...found.props, disabled: false, onCommit }))
    try {
      await harness.flush()
      const field = () => element(harness.tree, isInput)
      expect(field().type).toBe(DecimalInput)
      expect(field().props).toMatchObject({ step: 0.5, min, max, value: '5' })
      typeInto(field(), '12'); await harness.flush()
      blurWith(field(), ''); await harness.flush()
      expect(onCommit).not.toHaveBeenCalled()
      expect(field().props.value).toBe('5')
      typeInto(field(), '5.5'); await harness.flush()
      blurWith(field(), '5.5'); await harness.flush()
      expect(onCommit).toHaveBeenCalledExactlyOnceWith(5.5)
    } finally { harness.unmount() }
  })
  it('분리 전에는 파형 API를 부르지 않는다', async () => {
    const getWaveform = vi.fn()
    api = { ...api, getWaveform } as unknown as Api
    const unmade: Song = { ...song, has_lyrics: false, status: { separation: 'none', notes: 'none', alignment: 'none' } }
    parent = new HookHarness(() => EditorScreen({ api, song: unmade, busy: false, visible: true, initialIndex: null, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true }))
    await parent.flush()
    expect(getWaveform).not.toHaveBeenCalled()
    expect(element(parent.tree, (item) => item.type === TimelinePlaceholder).props.wave).toBe('idle')
    expect(element(parent.tree, (item) => item.type === MonitorPlaceholder).props.busy).toBe(false)
    parent.unmount()
    const making: Song = { ...unmade, job: { job_id: 'make-1', kind: 'make', status: 'running' } }
    parent = new HookHarness(() => EditorScreen({ api, song: making, busy: true, visible: true, initialIndex: null, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true }))
    await parent.flush()
    expect(getWaveform).not.toHaveBeenCalled()
    expect(element(parent.tree, (item) => item.type === TimelinePlaceholder).props.wave).toBe('loading')
    const mutes = () => element(parent!.tree, (item) => item.type === TimelinePlaceholder).props.mutes as LaneMutes
    expect(mutes()).toMatchObject({ muted: { vocals: false, mr: false, original: true }, reason: '믹서가 준비되면 쓸 수 있습니다.' })
    mutes().onToggle('vocals'); await parent.flush()
    expect(mutes().muted.vocals).toBe(true)
    expect(element(parent.tree, (item) => item.type === MonitorPlaceholder).props.busy).toBe(true)
  })
  it('아직 만들지 않은 곡은 만들기 진입 버튼을 강조된 만들기로 보이고, 원곡 길이는 오디오 메타데이터로 채운다', async () => {
    const openMake = vi.fn()
    const unmade: Song = { ...song, has_lyrics: false, status: { separation: 'none', notes: 'none', alignment: 'none' } }
    parent = new HookHarness(() => EditorScreen({ api, song: unmade, busy: false, visible: true, initialIndex: null, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true, onOpenMake: openMake }))
    await parent.flush()
    expect(findElement(parent.tree, (item) => item.props.children === '다시 만들기')).toBeUndefined()
    const make = button(parent.tree, '만들기')
    expect(make.props).toMatchObject({ disabled: false, variant: 'primary', appearance: 'filled' })
    click(make); await parent.flush(); expect(openMake).toHaveBeenCalledOnce()
    const time = () => (element(parent!.tree, (item) => Array.isArray(item.props.children) && item.props.children[1] === ' / ').props.children as string[]).join('')
    expect(time()).toBe('0:00.00 / 0:00.00')
    ;(element(parent.tree, (item) => item.type === 'audio').props.onLoadedMetadata as (event: object) => void)({ currentTarget: { duration: 185.5 } }); await parent.flush()
    expect(time()).toBe('0:00.00 / 3:05.50')
  })
  it('음원이 없으면 편집기 틀은 그대로 보이되 음원 넣기만 열어 두고, 만들기·가사 편집·화면 설정은 끄며 원곡을 불러오지 않는다', async () => {
    const onOpen = vi.fn()
    const sourceless: Song = { ...song, has_lyrics: false, source: null, status: { separation: 'none', notes: 'none', alignment: 'none' } }
    const render = (pending: boolean) => EditorScreen({ api, song: sourceless, busy: pending, visible: true, initialIndex: null, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true, sourceEntry: { pending, onOpen } })
    parent = new HookHarness(() => render(false))
    await parent.flush()
    const entry = element(parent.tree, (item) => typeof item.props.onClick === 'function' && Array.isArray(item.props.children) && item.props.children.includes('음원 넣기'))
    expect(entry.props.disabled).toBe(false)
    click(entry); expect(onOpen).toHaveBeenCalledOnce()
    expect(button(parent.tree, '만들기').props).toMatchObject({ disabled: true, variant: 'secondary', appearance: 'outlined' })
    expect(findElement(parent.tree, (item) => item.type === IconAction && item.props.label === '내보내기')?.props).toMatchObject({ disabled: true, reason: '먼저 음원을 넣어 주세요.' })
    for (const label of ['곡 전체 재생', '블록 반복']) expect(findElement(parent.tree, (item) => item.type === IconAction && item.props.label === label)?.props).toMatchObject({ disabled: true, reason: '먼저 음원을 넣어 주세요.' })
    expect(button(parent.tree, '가사 편집').props.disabled).toBe(true)
    expect(findElement(parent.tree, (item) => item.type === 'fieldset')?.props.disabled).toBe(true)
    expect(element(parent.tree, (item) => item.type === Select && item.props.label === '해상도').props.disabled).toBe(true)
    expect(element(parent.tree, (item) => item.type === 'audio').props.src).toBeUndefined()
    expect(element(parent.tree, (item) => item.type === MonitorPlaceholder).props.busy).toBe(false)
    expect(element(parent.tree, (item) => item.type === TimelinePlaceholder).props.wave).toBe('idle')
    expect(findElement(parent.tree, (item) => item.type === Mixer)?.props.song).toBe(sourceless)
    expect(button(parent.tree, '시작 화면').props.disabled).toBe(false)
    parent.unmount()
    parent = new HookHarness(() => render(true))
    await parent.flush()
    expect(button(parent.tree, '시작 화면').props.disabled).toBe(true)
    expect(element(parent.tree, (item) => typeof item.props.onClick === 'function' && Array.isArray(item.props.children) && item.props.children.includes('음원을 넣는 중…')).props.disabled).toBe(true)
  })
  it('분리된 곡은 기본 캐시를 사용하는 전체 파형을 요청한다', async () => {
    await mount()
    expect(api.getWaveform).toHaveBeenCalledWith(song.id, 10000)
  })
  it('처리만 도는 동안에는 만들기 창을 다시 열 수 있고, 만드는 동안에는 못 연다', async () => {
    for (const kind of ['prepare', 'make'] as const) {
      const openMake = vi.fn()
      const working: Song = { ...song, status: { separation: 'none', notes: 'none', alignment: 'none' }, job: { job_id: 'sound', kind, status: 'running' } }
      parent = new HookHarness(() => EditorScreen({ api, song: working, busy: true, visible: true, initialIndex: null, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true, onOpenMake: openMake }))
      await parent.flush()
      const make = button(parent.tree, '만들기'); expect(make.props.disabled, kind).toBe(kind === 'make')
      click(make); await parent.flush(); await parent.flush()
      expect(openMake, kind).toHaveBeenCalledTimes(kind === 'prepare' ? 1 : 0)
      if (kind === 'prepare') parent.unmount()
    }
  })
  it('모든 단계가 완료되어도 다시 만들기를 열 수 있다', async () => {
    const openMake = vi.fn()
    parent = new HookHarness(() => EditorScreen({ api, song, busy: false, visible: true, initialIndex: null, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true, onOpenMake: openMake }))
    await parent.flush()
    const remake = element(parent.tree, (item) => item.type === RemakeMenu)
    expect(remake.props).toMatchObject({ label: '다시 만들기', hasLyrics: song.has_lyrics, disabled: false })
    ;(remake.props.onSelect as (target: string) => void)('lyrics'); await parent.flush(); await parent.flush()
    expect(openMake).toHaveBeenCalledExactlyOnceWith('lyrics')
  })
  it('배경 이미지를 선택하고 곡 화면 설정으로 저장한다', async () => {
    const imageSong: Song = { ...song, background: { filename: 'background.png', original_name: '배경.png' } }
    const setBackground = vi.fn().mockResolvedValue(imageSong)
    const updateSong = vi.fn().mockResolvedValue(imageSong)
    api = { ...api, setBackground, updateSong } as unknown as Api
    Object.assign(window, { thebooth: { openFile: vi.fn().mockResolvedValue('/tmp/background.png') } })
    await mount(); click(button(parent!.tree, '배경 이미지 고르기')); await parent!.flush(); await parent!.flush()
    expect(setBackground).toHaveBeenCalledWith(song.id, '/tmp/background.png')
    expect(updateSong).toHaveBeenCalledWith(song.id, { export_defaults: { background: 'image', box: false } })
  })
  it.each([false, true])('곡 화면 설정이 없을 때 배경 이미지를 바꿔도 보이는 값과 저장한 값이 같고 되돌릴 것은 비운다 (삭제=%s)', async (remove) => {
    const picture = { filename: 'background.png', original_name: '배경.png' }
    const before: Song = remove ? { ...song, background: picture } : song
    const changed: Song = remove ? song : { ...song, background: picture }
    const keptBox = remove
    const saved: Song = { ...changed, export_defaults: exportDefaults({ background: remove ? 'solid' : 'image', box: keptBox }) }
    const updateSong = vi.fn().mockResolvedValue(saved)
    api = { ...api, setBackground: vi.fn().mockResolvedValue(changed), deleteBackground: vi.fn().mockResolvedValue(changed), updateSong } as unknown as Api
    Object.assign(window, { thebooth: { openFile: vi.fn().mockResolvedValue('/tmp/background.png') } })
    await mount(before)
    click(remove ? element(parent!.tree, (item) => item.type === IconAction && item.props.label === '배경 이미지 지우기') : button(parent!.tree, '배경 이미지 고르기'))
    await parent!.flush(); await parent!.flush()
    expect(updateSong).toHaveBeenCalledExactlyOnceWith(song.id, { export_defaults: { background: remove ? 'solid' : 'image', box: keptBox } })
    expect((element(parent!.tree, (item) => item.type === Monitor).props.settings as { box: boolean }).box).toBe(keptBox)
    const boxLine = element(parent!.tree, (item) => item.type === 'label' && Array.isArray(item.props.children) && (item.props.children as unknown[]).includes('자막 박스'))
    expect(element(boxLine.props.children as ReactNode, (item) => item.type === Checkbox.Line).props.checked).toBe(keptBox)
    expect(undoButton().props.disabled).toBe(true)
  })
  it.each([[false, '성공'], [false, '실패'], [true, '성공'], [true, '실패']] as const)('화면 설정을 저장하는 동안 배경 이미지를 바꾸면 앞 저장이 끝난 뒤 바꾸고 마지막 값까지 저장한다 (삭제=%s, 앞 저장 %s)', async (remove, first) => {
    const picture = { filename: 'background.png', original_name: '배경.png' }
    const changed: Song = remove ? song : { ...song, background: picture }
    const { updateSong, finish, fail, patches } = heldSaves()
    const swap = vi.fn().mockResolvedValue(changed)
    api = { ...api, setBackground: swap, deleteBackground: swap, updateSong } as unknown as Api
    Object.assign(window, { thebooth: { openFile: vi.fn().mockResolvedValue('/tmp/background.png') } })
    await mount(remove ? { ...song, background: picture } : song)
    await pickIn('미리보기 해상도', '1920x1080')
    click(remove ? element(parent!.tree, (item) => item.type === IconAction && item.props.label === '배경 이미지 지우기') : button(parent!.tree, '배경 이미지 고르기'))
    await parent!.flush(); await parent!.flush()
    expect(swap).not.toHaveBeenCalled()
    await (first === '성공' ? finish(0) : fail(0))
    expect(swap).toHaveBeenCalledOnce()
    const background = remove ? 'solid' : 'image'
    expect(patches().slice(1)).toEqual([{ export_defaults: expect.objectContaining({ background }) as unknown }])
    await finish(1)
    expect(updateSong).toHaveBeenCalledTimes(2)
    expect(monitorSettings()).toMatchObject({ background, resolution: first === '성공' ? '1920x1080' : '1280x720' })
  })
  it('배경 이미지를 지우면 남은 단색 배경도 곡 설정에 저장한다', async () => {
    const imageSong: Song = { ...song, background: { filename: 'background.png', original_name: '배경.png' } }
    const deleteBackground = vi.fn().mockResolvedValue(song)
    const updateSong = vi.fn().mockResolvedValue(song)
    api = { ...api, deleteBackground, updateSong } as unknown as Api
    await mount(imageSong)
    const clear = element(parent!.tree, (item) => item.type === IconAction && item.props.label === '배경 이미지 지우기')
    click(clear); await parent!.flush(); await parent!.flush()
    expect(deleteBackground).toHaveBeenCalledWith(song.id)
    expect(updateSong).toHaveBeenCalledWith(song.id, { export_defaults: { background: 'solid', box: true } })
  })
  it('단색을 고른 채 배경 이미지를 지우면 고른 배경을 덮어쓰지 않는다', async () => {
    const imageSong: Song = { ...song, background: { filename: 'background.png', original_name: '배경.png' }, export_defaults: exportDefaults({ background: 'solid' }) }
    const after: Song = { ...song, export_defaults: exportDefaults({ background: 'solid' }) }
    const deleteBackground = vi.fn().mockResolvedValue(after)
    const updateSong = vi.fn().mockResolvedValue(after)
    api = { ...api, deleteBackground, updateSong } as unknown as Api
    await mount(imageSong)
    const clear = element(parent!.tree, (item) => item.type === IconAction && item.props.label === '배경 이미지 지우기')
    click(clear); await parent!.flush(); await parent!.flush()
    expect(deleteBackground).toHaveBeenCalledWith(song.id)
    expect(updateSong).not.toHaveBeenCalled()
    expect(element(parent!.tree, (item) => item.props['aria-label'] === '미리보기 배경').props.value).toBe('solid')
  })
  it('배경 이미지를 지우면 고른 배경은 이미지일 때만 바뀌고, 되돌리기 기록을 비운다', async () => {
    const video = { ...song.source!, video: true }
    const imageSong: Song = { ...song, source: video, background: { filename: 'background.png', original_name: '배경.png' }, export_defaults: exportDefaults({ background: 'solid' }) }
    const after: Song = { ...song, source: video, export_defaults: exportDefaults({ background: 'solid' }) }
    api = { ...api, deleteBackground: vi.fn().mockResolvedValue(after), updateSong: vi.fn().mockResolvedValue(after) } as unknown as Api
    for (const [picked, expected] of [['source', 'source'], ['image', 'source']] as const) {
      await mount(imageSong)
      const background = () => element(parent!.tree, (item) => item.props['aria-label'] === '미리보기 배경')
      ;(background().props.onValueChange as (value: string) => void)(picked); await parent!.flush()
      click(element(parent!.tree, (item) => item.type === IconAction && item.props.label === '배경 이미지 지우기')); await parent!.flush(); await parent!.flush()
      expect(background().props.value).toBe(expected)
      expect(undoButton().props.disabled).toBe(true)
      child!.unmount(); parent!.unmount()
    }
  })
  it.each([false, true])('배경 이미지 처리 뒤 화면 설정 저장 실패를 구분한다 (삭제=%s)', async (remove) => {
    const imageSong: Song = { ...song, background: { filename: 'background.png', original_name: '배경.png' }, export_defaults: exportDefaults({ background: 'image' }) }
    const before = remove ? imageSong : song
    const after = remove ? { ...song, export_defaults: { background: null } } : { ...imageSong, export_defaults: { background: 'solid' } }
    api = { ...api, setBackground: vi.fn().mockResolvedValue(after), deleteBackground: vi.fn().mockResolvedValue(after), updateSong: vi.fn().mockRejectedValue(new Error('patch')) } as unknown as Api
    Object.assign(window, { thebooth: { openFile: vi.fn().mockResolvedValue('/tmp/background.png') } })
    await mount(before)
    click(remove ? element(parent!.tree, (item) => item.type === IconAction && item.props.label === '배경 이미지 지우기') : button(parent!.tree, '배경 이미지 고르기'))
    await parent!.flush(); await parent!.flush()
    const message = remove ? '배경 이미지는 지웠지만 화면 설정을 저장하지 못했습니다.' : '배경 이미지는 저장했지만 화면 설정을 저장하지 못했습니다.'
    expect(findElement(parent!.tree, (item) => item.props.children === message)).toBeDefined()
    expect(element(parent!.tree, (item) => item.props['aria-label'] === '미리보기 배경').props.value).toBe('solid')
  })
  it('제목·가수는 눌러서 고친다고 툴팁으로 알리고, 실행 취소·다시 실행·초기화·내보내기·저장을 오른쪽 끝에 둔다', async () => {
    parent = new HookHarness(() => EditorScreen({ api, song, busy: false, visible: true, initialIndex: 0, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true, onOpenExport: vi.fn() }))
    await parent.flush()
    for (const name of ['곡 제목', '가수']) {
      expect(element(HeaderText(header(name)), (item) => item.type === Tooltip).props.content).toBe('클릭하여 편집')
      const markup = renderToStaticMarkup(<LocaleProvider messages={ko}>{HeaderText(header(name))}</LocaleProvider>)
      expect(markup).toContain(`aria-label="${name}: ${name === '곡 제목' ? song.title : '가수 추가'}, 수정"`)
      expect(markup).toContain('hover:bg-')
      await openHeader(name)
      expect(element(HeaderText(header(name)), (item) => item.type === Tooltip).props.content).toBeNull()
    }
    const group = element(parent.tree, (item) => typeof item.props.className === 'string' && item.props.className.split(' ').includes('ml-auto'))
    const actions = (group.props.children as unknown[]).filter((item): item is Element => typeof item === 'object' && item !== null && (item as Element).type === IconAction)
    expect(actions.map((item) => item.props.label)).toEqual(['실행 취소', '다시 실행', '초기화', '내보내기', '저장'])
    expect(actions.map((item) => [Boolean(item.props.quiet), Boolean(item.props.filled), Boolean(item.props.showLabel)])).toEqual([[true, false, false], [true, false, false], [false, true, false], [false, false, true], [false, false, true]])
  })
  it('저장하지 않은 타이밍이 있으면 내보내기 창을 열기 전에 확인한다', async () => {
    const openExport = vi.fn()
    parent = new HookHarness(() => EditorScreen({ api, song, busy: false, visible: true, initialIndex: 0, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true, onOpenExport: openExport }))
    await parent.flush(); child = new HookHarness(() => renderChild(parent!.tree, Timeline)); await child.flush()
    await moveKey()
    const action = element(parent.tree, (item) => item.type === IconAction && item.props.label === '내보내기')
    click(action); await parent.flush()
    const confirmation = element(parent.tree, (item) => item.type === Modal && item.props.title === '내보내기')
    expect(confirmation.props.open).toBe(true)
    expect(findElement(confirmation.props.children as ReactNode, (item) => typeof item.props.children === 'string' && item.props.children.includes('저장하지 않은 타이밍은 내보내기에 반영되지 않습니다'))).toBeDefined()
    click(button(confirmation.props.footer as ReactNode, '계속')); await parent.flush()
    expect(openExport).toHaveBeenCalledOnce()
  })
  it('내보내는 중에도 편집기 아이콘에서 진행 표시를 다시 연다', async () => {
    const current: Song = { ...song, job: { job_id: 'export', kind: 'export', status: 'running' } }
    const openExport = vi.fn()
    parent = new HookHarness(() => EditorScreen({ api, song: current, busy: true, visible: true, initialIndex: null, reloadKey: null, jobProgress: null, onBack, onSaved: () => {}, onChanged, onMake: async () => true, onOpenExport: openExport }))
    await parent.flush()
    const icon = element(parent.tree, (item) => item.type === IconAction && item.props.label === '내보내기')
    expect(icon.props.disabled).toBe(false); click(icon); await parent.flush()
    expect(openExport).toHaveBeenCalledOnce()
  })
})
