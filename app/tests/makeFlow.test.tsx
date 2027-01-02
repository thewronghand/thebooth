import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { Checkbox, Modal, Select, Stepper, Textarea, Tooltip, type SelectOption } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { Api, JobSnapshot, Model, Song } from '@/lib/api'
import type { RefreshResult } from '@/lib/modelsContext'
import { findElement, HookHarness, type Element } from './hookHarness'
import { alignmentIssues, modelOf, snapshot, songOf, songSource } from './fixtures'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const warn = vi.hoisted(() => vi.fn())
const pulls = vi.hoisted(() => ({ states: new Map<string, import('@/lib/jobEvents').JobEventsState>(), cache: null as { key: string; value: Record<string, unknown> } | null, restarted: [] as string[] }))
vi.mock('@/hooks/useJobs', async () => {
  const { useEffect } = await import('./hookHarness')
  return {
    useJobs: (ids: readonly string[], onUpdate?: (states: Record<string, unknown>) => void) => {
      const empty = { snapshot: null, lastSequence: 0, error: null }
      const value = Object.fromEntries(ids.map((id) => [id, pulls.states.get(id) ?? empty]))
      const key = JSON.stringify(value)
      if (pulls.cache?.key !== key) pulls.cache = { key, value }
      const states = pulls.cache.value
      useEffect(() => { onUpdate?.(states) }, [onUpdate, states])
      return states
    },
    useJobRestart: () => (id: string) => { pulls.restarted.push(id); if (pulls.states.get(id)?.error) pulls.states.delete(id) }
  }
})
vi.mock('@/components/runningCloseToast', () => ({ warnCloseWhileRunning: warn, useRunningCloseToast: () => warn }))
import { MakeFooter } from '@/features/editor/MakeFooter'
import { MakeModal } from '@/features/editor/MakeModal'
import { RunningMakeGuard } from '@/features/editor/RunningMakeGuard'
import { LyricsEditor, type LyricsDraftStatus } from '@/features/songs/LyricsEditor'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { createLeaveGuards, type RegisterLeaveGuard } from '@/features/editor/leaveGuards'
import { TastePanel } from '@/features/editor/TastePanel'

const model = (id: string): Model => (modelOf({ id, arch: 'x', purpose: id === 'htdemucs' ? 'vocal-separation' : 'alignment', description: '', details: null, license: '', size: 1, installed: true, supported: true }))
const song: Song = songOf({ id: 'song', title: '곡', unreadable: false, status: { separation: 'none', notes: 'none', alignment: 'none' }, has_lyrics: false, job: null, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null })
let current: Song; let job: JobSnapshot | null; let first: boolean; let parent: HookHarness | undefined; let child: HookHarness | undefined
type MakeProps = Parameters<typeof MakeModal>[0]
let onFinished: Mock<MakeProps['onFinished']>; let onClose: Mock<MakeProps['onClose']>; let onUpdate: Mock<MakeProps['onUpdate']>; let onMake: Mock<MakeProps['onMake']>; let onProcess: Mock<MakeProps['onProcess']>; let remake: MakeProps['remake']; let api: Api
let modelsError: string | null
let onCancel: Mock<MakeProps['onCancel']>
let pending: boolean
let registerLeaveGuard: RegisterLeaveGuard | undefined
let pullJobs: Record<string, string>
let refreshModels: Mock<() => Promise<RefreshResult>>
let onSaved: (value: Song) => void
let forgotten: string[]
const modelPull = () => ({ jobs: pullJobs, onJob: (modelId: string, jobId: string) => { pullJobs = { ...pullJobs, [modelId]: jobId }; parent?.rerender() }, onForget: (modelId: string, jobId: string) => { forgotten.push(jobId); if (pullJobs[modelId] === jobId) pullJobs = Object.fromEntries(Object.entries(pullJobs).filter(([id]) => id !== modelId)); parent?.rerender() }, refresh: refreshModels })
function element(tree: ReactNode, test: (item: Element) => boolean): Element { const value = findElement(tree, test); if (!value) throw new Error('요소가 없습니다.'); return value }
function modal(tree: ReactNode): Element { return element(tree, (item) => item.type === Modal && (item.props.title === '만들기' || item.props.title === '다시 만들기' || item.props.title === '가사 넣기')) }
function button(tree: ReactNode, name: string): Element { return element(tree, (item) => item.props.children === name && typeof item.props.onClick === 'function') }
function footerTree(): ReactNode { const shown = modal(parent!.tree).props.footer as Element | undefined; return shown && MakeFooter(shown.props as unknown as Parameters<typeof MakeFooter>[0]) }
function footer(name: string): Element { return button(footerTree(), name) }
function click(item: Element): void { (item.props.onClick as () => void)() }
async function settle(): Promise<void> { for (let i = 0; i < 4; i += 1) await parent!.flush() }
function closeModal(): void { (modal(parent!.tree).props.onClose as () => void)() }
async function mount(models: Model[] = [model('htdemucs'), { ...model('other'), purpose: 'vocal-separation' }, model('whisper-large-v3')]) {
  parent = new HookHarness(() => MakeModal({ api, song: current, models, modelsError, modelPull: modelPull(), visible: true, first, remake, pending, error: null, snapshot: job, job: { snapshot: job, error: null, lastSequence: 0 }, onSaved: (value: Song) => onSaved(value), onUpdate, onMake, onProcess, onCancel, onClose, onPrepare: () => {}, onFinished, registerLeaveGuard }))
  await parent.flush()
}
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal('window', { setTimeout, clearTimeout })
  pullJobs = {}; refreshModels = vi.fn(async (): Promise<RefreshResult> => 'ok'); pulls.states.clear(); pulls.cache = null; pulls.restarted = []; forgotten = []
  current = song; job = null; first = true; modelsError = null; registerLeaveGuard = undefined; onCancel = vi.fn(); pending = false; onFinished = vi.fn(); onClose = vi.fn()
  onUpdate = vi.fn(async () => song); onMake = vi.fn(async () => true); onProcess = vi.fn(async () => true); remake = 'sound'; onSaved = () => {}
  api = { getLyricsEditor: async () => ({ text: '', language: 'ko', ruby: false, format: 'lines', blocks: [] }), parseLyrics: async (text: string) => ({ blocks: text ? [{ number: 1, original: text, pronunciation: '', translation: null, ruby: [], syllables: 1, pronunciation_syllables: 0, error: null }] : [], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }), saveLyricsEditor: vi.fn(async () => ({ ...song, has_lyrics: true })) } as unknown as Api
})
afterEach(() => { child?.unmount(); parent?.unmount(); child = undefined; parent = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

it('첫 만들기도 닫을 수 있고 가사 없이 시작하면 완료까지 진행을 유지하며, 완료돼도 모달이 스스로 끝내지 않는다', async () => {
  await mount(); expect(modal(parent!.tree).props.dismissible).toBe(true)
  ;(modal(parent!.tree).props.onClose as () => void)(); await parent!.flush(); expect(onClose).toHaveBeenCalledOnce()
  click(footer('다음')); await settle(); click(footer('건너뛰기')); await parent!.flush(); await parent!.flush()
  expect(onUpdate).toHaveBeenCalledWith({ model_id: 'htdemucs', pitch_extractor: 'fcpe' }); expect(onMake).toHaveBeenCalledOnce()
  expect(findElement(parent!.tree, (item) => item.type === SongJobProgress)).toBeDefined()
  job = snapshot({ id: 'new', status: 'done' }); current = { ...song, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: job }
  parent!.rerender(); await parent!.flush(); expect(onFinished).not.toHaveBeenCalled()
})
it('가사가 있으면 설정 저장 후 가사를 저장하고 만들기를 요청한다', async () => {
  const order: string[] = []; onUpdate.mockImplementation(async () => { order.push('settings'); return song }); onProcess.mockImplementation(async () => { order.push('process'); return true }); onMake.mockImplementation(async () => { order.push('make'); return true })
  ;(api.saveLyricsEditor as ReturnType<typeof vi.fn>).mockImplementation(async () => { order.push('lyrics'); return { ...song, has_lyrics: true } })
  await mount(); click(footer('다음')); await settle()
  const lyrics = () => element(parent!.tree, (item) => item.type === LyricsEditor)
  child = new HookHarness(() => LyricsEditor(lyrics().props as unknown as Parameters<typeof LyricsEditor>[0])); await child.flush()
  ;(element(child.tree, (item) => item.type === Textarea).props.onChange as (event: object) => void)({ target: { value: '가사' } }); await child.flush(); await vi.advanceTimersByTimeAsync(180); await child.flush()
  click(button(child.tree, '만들기')); await child.flush(); await parent!.flush()
  expect(order).toEqual(['settings', 'process', 'settings', 'lyrics', 'make'])
})
it('정렬만 실패하면 편집기로 갈 수 있고 분리 실패는 설정으로 돌아간다', async () => {
  job = snapshot({ id: 'new', status: 'running' }); current = { ...song, job: { job_id: 'new', kind: 'make', status: 'running' } }; await mount()
  const detail = alignmentIssues({ reason: 'failure', message: '정렬 실패', suggestions: [], failed_blocks: [1] })
  job = snapshot({ ...job, status: 'failed', detail, error: '정렬 실패' }); current = { ...song, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: job, last_alignment_result: 'failure' }
  parent!.rerender(); await parent!.flush(); expect(modal(parent!.tree).props.dismissible).toBe(true)
  click(footer('편집기로')); expect(onFinished).toHaveBeenCalledWith(true)
  parent!.unmount(); parent = undefined; job = snapshot({ id: 'other', status: 'running' }); current = { ...song, job: { job_id: 'other', kind: 'make', status: 'running' } }; await mount()
  job = { ...job, status: 'failed', error: '분리 실패' }; current = { ...song, last_job: job }; parent!.rerender(); await parent!.flush()
  expect(findElement(parent!.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes('분리 실패'))).toBeDefined(); expect(footer('다음')).toBeDefined()
})
it('정렬이 실패하면 같은 설정으로 다시 시도하거나 가사를 고치러 갈 수 있다', async () => {
  job = snapshot({ id: 'new', status: 'running' }); current = { ...song, has_lyrics: true, job: { job_id: 'new', kind: 'make', status: 'running' } }; await mount()
  const detail = alignmentIssues({ reason: 'failure', message: '정렬 실패', suggestions: [], failed_blocks: [1] })
  const fail = () => { job = snapshot({ ...job!, status: 'failed', detail, error: '정렬 실패' }); current = { ...song, has_lyrics: true, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: job, last_alignment_result: 'failure' }; parent!.rerender() }
  fail(); await parent!.flush()
  onMake.mockResolvedValueOnce(false)
  click(footer('다시 시도')); await parent!.flush(); await parent!.flush()
  expect(onMake).toHaveBeenCalledOnce(); expect(footer('다시 시도').props.disabled).toBe(false); expect(footer('가사 고치기')).toBeDefined()
  onMake.mockClear()
  click(footer('다시 시도')); click(footer('다시 시도')); await parent!.flush(); await parent!.flush()
  expect(onMake).toHaveBeenCalledOnce(); expect(onUpdate).not.toHaveBeenCalled(); expect(onFinished).not.toHaveBeenCalled()
  expect(findElement(footerTree(), (item) => item.props.children === '다시 시도')).toBeUndefined()
  job = snapshot({ id: 'retry', status: 'running' }); current = { ...current, job: { job_id: 'retry', kind: 'make', status: 'running' } }; parent!.rerender(); await parent!.flush()
  fail(); await parent!.flush()
  click(footer('가사 고치기')); await parent!.flush()
  expect(modal(parent!.tree).props.title).toBe('가사 넣기')
  expect(element(parent!.tree, (item) => item.type === LyricsEditor).props.visible).toBe(true)
  expect(onMake).toHaveBeenCalledOnce()
  click(footer('닫기')); await parent!.flush(); await parent!.flush()
  expect(onFinished).toHaveBeenCalledWith(true); expect(onClose).not.toHaveBeenCalled()
})
it.each([true, false])('첫 만들기(%s)든 다시 만들기든 푸터 왼쪽은 닫기이고, 시작 화면으로 가는 버튼은 두지 않는다', async (made) => {
  first = made; await mount()
  expect(modal(parent!.tree).props.dismissible).toBe(true)
  expect(findElement(footerTree(), (item) => item.props.children === '시작 화면으로')).toBeUndefined()
  click(footer('닫기')); await parent!.flush(); expect(onClose).toHaveBeenCalledOnce()
})
it('「보컬 분리」 다시 만들기는 가사 화면 없이 바로 만들고, 바꾼 것이 없으면 이유를 달고 끈다', async () => {
  first = false; current = { ...song, status: { separation: 'ready', notes: 'ready', alignment: 'none' } }
  await mount()
  const reason = '이미 이 설정으로 만들어져 있습니다.'
  expect(footer('만들기').props).toMatchObject({ disabled: true, reason })
  expect(findElement(footerTree(), (item) => item.props.children === '다음')).toBeUndefined()
  expect(findElement(parent!.tree, (item) => item.type === LyricsEditor)).toBeUndefined()
  ;(element(parent!.tree, (item) => item.type === Select && item.props.id === 'make-model').props.onValueChange as (value: string) => void)('other'); await parent!.flush()
  expect(onUpdate).not.toHaveBeenCalled()
  expect(footer('만들기').props).toMatchObject({ disabled: false, reason: null })
  click(footer('만들기')); await settle()
  expect(onUpdate).toHaveBeenCalledWith({ model_id: 'other', pitch_extractor: 'fcpe' }); expect(onMake).toHaveBeenCalledOnce()
  expect(onProcess).not.toHaveBeenCalled(); expect(api.saveLyricsEditor).not.toHaveBeenCalled()
  expect(findElement(parent!.tree, (item) => item.type === SongJobProgress)).toBeDefined()
})
it('「가사 정렬」 다시 만들기는 저장된 가사로 바로 열리고, 고치지 않으면 만들기가 꺼진다', async () => {
  first = false; remake = 'lyrics'; current = { ...song, has_lyrics: true, status: { separation: 'ready', notes: 'ready', alignment: 'ready' } }
  api = { ...api, getLyricsEditor: vi.fn(async () => ({ text: '저장된 가사', language: 'ko', ruby: false, format: 'lines', blocks: [{ ruby: [] }] })) } as unknown as Api
  await mount()
  for (const name of ['이전', '건너뛰기', '다음']) expect(findElement(footerTree(), (item) => item.props.children === name)).toBeUndefined()
  expect(findElement(parent!.tree, (item) => item.type === TastePanel)).toBeUndefined()
  const lyrics = () => element(parent!.tree, (item) => item.type === LyricsEditor)
  child = new HookHarness(() => LyricsEditor(lyrics().props as unknown as Parameters<typeof LyricsEditor>[0])); await child.flush()
  await vi.advanceTimersByTimeAsync(180); await child.flush(); await parent!.flush(); child.rerender(); await child.flush()
  expect(element(child.tree, (item) => item.type === Textarea).props.value).toBe('저장된 가사')
  expect(button(child.tree, '저장된 가사로 만들기').props.disabled).toBe(true)
  ;(element(child.tree, (item) => item.type === Textarea).props.onChange as (event: object) => void)({ target: { value: '바꾼 가사' } }); await child.flush(); await vi.advanceTimersByTimeAsync(180); await child.flush(); await parent!.flush(); child.rerender(); await child.flush()
  expect(button(child.tree, '만들기').props.disabled).toBe(false)
  expect(onUpdate).not.toHaveBeenCalled(); expect(onProcess).not.toHaveBeenCalled()
})
it.each([['saved', 'stale'], ['legacy', 'stale'], ['saved', 'settings'], ['legacy', 'settings']] as const)('수정하지 않은 %s 가사는 %s 변경 시 다시 저장하거나 루비를 확인하지 않는다', async (kind, reason) => {
  first = reason === 'settings'; remake = 'lyrics'; current = { ...song, has_lyrics: true, status: { separation: 'ready', notes: 'ready', alignment: reason === 'stale' ? 'stale' : 'ready' } }
  const ruby = kind === 'legacy'
  const saveLyricsEditor = vi.fn(async () => current)
  api = { ...api, getLyricsEditor: vi.fn(async () => ({ text: '星ほし\n호시', language: 'ja', ruby, format: ruby ? 'three_line' : 'lines', blocks: ruby ? [] : [{ ruby: [] }] })), parseLyrics: vi.fn(async () => ({ blocks: [{ number: 1, original: '星ほし', pronunciation: '호시', translation: null, ruby: ruby ? [{ kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: true, reading: 2 }] : [], syllables: 1, pronunciation_syllables: 1, error: null }], format: ruby ? 'three_line' : 'lines', ruby, removed_sections: 0, removed_notes: 0 })), saveLyricsEditor } as unknown as Api
  await mount()
  if (reason === 'settings') { ;(element(parent!.tree, (item) => item.type === Select && item.props.id === 'make-model').props.onValueChange as (value: string) => void)('other'); await parent!.flush(); click(footer('다음')); await settle() }
  const lyrics = () => element(parent!.tree, (item) => item.type === LyricsEditor)
  child = new HookHarness(() => LyricsEditor(lyrics().props as unknown as Parameters<typeof LyricsEditor>[0])); await child.flush()
  await vi.advanceTimersByTimeAsync(180); await child.flush(); await parent!.flush(); child.rerender(); await child.flush()
  const saved = button(child.tree, '저장된 가사로 만들기')
  if (ruby) expect(button(child.tree, '다음').props.disabled).toBe(false)
  expect(saved.props.disabled).toBe(false); click(saved); await child.flush(); await parent!.flush()
  expect(onUpdate).toHaveBeenCalledWith({ model_id: reason === 'settings' ? 'other' : 'htdemucs', pitch_extractor: 'fcpe' })
  expect(onMake).toHaveBeenCalledOnce(); expect(saveLyricsEditor).not.toHaveBeenCalled()
})
it('가사 없이 만들기 요청 중 닫기 버튼이 비활성이고, 요청 후 진행 화면에서는 닫기 버튼 없이 창의 X로 닫는다', async () => {
  let resolve!: (value: Song) => void
  let resolveMake!: (value: boolean) => void
  onMake.mockImplementationOnce(() => new Promise<boolean>((done) => { resolveMake = done }))
  await mount(); click(footer('다음')); await settle()
  onUpdate.mockImplementationOnce(() => new Promise<Song>((done) => { resolve = done }))
  click(footer('건너뛰기')); await parent!.flush()
  expect(footer('닫기').props.disabled).toBe(true); expect(modal(parent!.tree).props.dismissible).toBe(false)
  click(footer('닫기')); expect(onClose).not.toHaveBeenCalled()
  resolve(song); await parent!.flush(); await parent!.flush()
  expect(footer('닫기').props.disabled).toBe(true)
  resolveMake(true); await parent!.flush(); await parent!.flush()
  expect(modal(parent!.tree).props.footer).toBeUndefined(); expect(modal(parent!.tree).props.dismissible).toBe(true)
  closeModal(); await parent!.flush(); expect(onClose).toHaveBeenCalledOnce()
})
it('가사 저장과 만들기 요청 중에도 닫기 버튼이 비활성이다', async () => {
  let resolve!: (value: Song) => void
  ;(api.saveLyricsEditor as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise<Song>((done) => { resolve = done }))
  await mount(); click(footer('다음')); await settle()
  const lyrics = () => element(parent!.tree, (item) => item.type === LyricsEditor)
  child = new HookHarness(() => LyricsEditor(lyrics().props as unknown as Parameters<typeof LyricsEditor>[0])); await child.flush()
  ;(element(child.tree, (item) => item.type === Textarea).props.onChange as (event: object) => void)({ target: { value: '가사' } }); await child.flush(); await vi.advanceTimersByTimeAsync(180); await child.flush(); await parent!.flush(); child.rerender(); await child.flush()
  click(button(child.tree, '만들기')); await child.flush(); await parent!.flush()
  expect(footer('닫기').props.disabled).toBe(true); click(footer('닫기')); expect(onClose).not.toHaveBeenCalled()
  resolve({ ...song, has_lyrics: true }); await child.flush(); await parent!.flush()
  expect(modal(parent!.tree).props.dismissible).toBe(true)
})
it('모델 목록 오류를 보여 준다', async () => {
  modelsError = '모델 목록을 불러오지 못했습니다.'; await mount()
  expect(findElement(parent!.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes(modelsError))).toBeDefined()
})
it('이전 정렬 실패 기록만으로 현재 실패를 정렬 실패로 오인하지 않는다', async () => {
  job = snapshot({ id: 'new', status: 'running' }); current = { ...song, job: { job_id: 'new', kind: 'make', status: 'running' } }; await mount()
  job = { ...job, status: 'failed', error: '새 작업 실패', detail: null }; current = { ...song, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: job, last_alignment_result: 'failure' }
  parent!.rerender(); await parent!.flush()
  expect(footer('다음')).toBeDefined()
  expect(findElement(footerTree(), (item) => item.props.children === '편집기로')).toBeUndefined()
})
it('가사가 있고 분리·음표가 끝난 뒤 detail 없이 실패해도 정렬 단계 실패로 닫을 수 있다', async () => {
  job = snapshot({ id: 'new', status: 'running' }); current = { ...song, has_lyrics: true, job: { job_id: 'new', kind: 'make', status: 'running' } }; await mount()
  job = { ...job, status: 'failed', error: '정렬 모델을 불러오지 못했습니다.', detail: null }; current = { ...song, has_lyrics: true, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: job }
  parent!.rerender(); await parent!.flush()
  expect(modal(parent!.tree).props.dismissible).toBe(true); expect(footer('편집기로')).toBeDefined()
})
it('정렬 단계의 그래픽카드 오류는 가사를 고치라고 하지 않는다', async () => {
  job = snapshot({ id: 'new', status: 'running' }); current = { ...song, has_lyrics: true, job: { job_id: 'new', kind: 'make', status: 'running' } }; await mount()
  job = snapshot({ ...job, status: 'failed', error: '실패: 그래픽카드 오류로 처리하지 못했어요.', detail: { kind: 'gpu', cause: 'memory', code: 2, name: null, memory_bytes: null, driver: null, restart: false } })
  current = { ...song, has_lyrics: true, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: job }
  parent!.rerender(); await parent!.flush()
  expect(findElement(footerTree(), (item) => item.props.children === '가사 고치기')).toBeUndefined()
  expect(footer('다시 시도')).toBeDefined()
  click(footer('편집기로')); expect(onFinished).toHaveBeenCalledWith(false)
})
it('목록에서 실패한 첫 만들기로 돌아오면 오류와 설정 단계를 보여 준다', async () => {
  current = { ...song, last_job: snapshot({ id: 'failed', status: 'failed', error: '분리 실패' }) }
  await mount()
  expect(footer('다음')).toBeDefined()
  expect(findElement(parent!.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes('분리 실패'))).toBeDefined()
})
it('가사 단계는 모달 제목이 "가사 넣기"이고 이전으로 돌아가면 원래 제목으로 돌아온다', async () => {
  await mount()
  const title = () => modal(parent!.tree).props.title
  expect(title()).toBe('만들기')
  click(footer('다음')); await settle()
  expect(title()).toBe('가사 넣기')
  expect(footer('건너뛰기')).toBeDefined()
  expect(findElement(footerTree(), (item) => item.props.children === '가사 없이 만들기')).toBeUndefined()
  click(footer('이전')); await parent!.flush()
  expect(title()).toBe('만들기')
})
it('가사 단계의 이동 버튼은 모달 푸터에 두고, 루비 확인 단계에서는 설정으로 가는 이전을 숨긴다', async () => {
  await mount(); click(footer('다음')); await settle()
  const lyrics = () => element(parent!.tree, (item) => item.type === LyricsEditor)
  const slot = findElement(footerTree(), (item) => typeof item.props.ref === 'function')
  expect(slot).toBeDefined()
  expect(footer('이전')).toBeDefined()
  expect(footer('건너뛰기')).toBeDefined()
  expect(lyrics().props.submitLabel).toBe('만들기')
  ;(lyrics().props.onStepChange as (step: 'paste' | 'ruby') => void)('ruby'); await parent!.flush()
  expect(findElement(footerTree(), (item) => item.props.children === '이전')).toBeUndefined()
  expect(findElement(footerTree(), (item) => item.props.children === '건너뛰기')).toBeUndefined()
  ;(lyrics().props.onStepChange as (step: 'paste' | 'ruby') => void)('paste'); await parent!.flush()
  expect(footer('건너뛰기')).toBeDefined()
})
it('만들기가 도는 중에 닫기를 누르면 경고 토스트로 확인하고, 닫기를 고르면 작업은 두고 창만 닫는다', async () => {
  warn.mockClear()
  job = snapshot({ id: 'new', status: 'running' }); current = { ...song, job: { job_id: 'new', kind: 'make', status: 'running' } }; await mount()
  expect(modal(parent!.tree).props.dismissible).toBe(true)
  closeModal(); await parent!.flush(); await parent!.flush()
  expect(onClose).not.toHaveBeenCalled(); expect(warn).toHaveBeenCalledOnce()
  expect(warn.mock.calls[0][0]).toMatchObject({ label: '만들기' })
  ;(warn.mock.calls[0][0] as { onClose: () => void }).onClose(); await settle(); expect(onClose).toHaveBeenCalledOnce(); expect(onCancel).not.toHaveBeenCalled()
})

describe('떠나기 확인 체인에 등록한 만들기 창', () => {
  async function mountChained() {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    const left = vi.fn()
    const back = () => { void guards.confirm().then((decision) => { if (decision === true) left() }) }
    child = new HookHarness(() => RunningMakeGuard({ job: current.job?.kind === 'make' ? current.job.job_id : null, registerLeaveGuard: guards.register, onCancel })); await child.flush()
    await mount(); click(footer('다음')); await settle()
    const lyrics = () => element(parent!.tree, (item) => item.type === LyricsEditor)
    ;(lyrics().props.onDraftChange as (draft: LyricsDraftStatus) => void)({ edited: true, empty: false }); await parent!.flush()
    const confirmDialog = () => findElement(parent!.tree, (item) => item.type === Modal && item.props.title === '만들기 닫기')
    const answer = (label: string) => click(button(confirmDialog()!.props.footer as ReactNode, label))
    return { guards, left, back, lyrics, confirmDialog, answer }
  }
  const flush = async () => { for (let i = 0; i < 4; i += 1) { await parent!.flush(); await child?.flush() } }

  it('편집기에서 시작 화면으로 가면 체인이 가사 확인을 묻고, 버리고 이동하면 떠난다', async () => {
    const { left, back, confirmDialog, answer } = await mountChained()
    back(); await flush()
    expect(confirmDialog()?.props.open).toBe(true)
    answer('버리고 이동'); await flush()
    expect(left).toHaveBeenCalledOnce()
    expect(confirmDialog()?.props.open).toBe(false)
  })

  it('가사 확인을 취소하면 만들기 창에 머문다', async () => {
    const { left, back, confirmDialog, answer } = await mountChained()
    back(); await flush()
    answer('취소'); await flush()
    expect(left).not.toHaveBeenCalled()
    expect(confirmDialog()?.props.open).toBe(false)
    expect(modal(parent!.tree).props.open).not.toBe(false)
  })

  it('저장하지 않은 가사가 있으면 닫기는 체인을 거치지 않고 닫을지 묻고, 닫기를 고를 때만 창을 닫는다', async () => {
    const { left, confirmDialog, answer } = await mountChained()
    click(footer('닫기')); await flush()
    expect(JSON.stringify(confirmDialog()!.props.children)).toContain('닫을까요?')
    answer('취소'); await flush()
    expect(onClose).not.toHaveBeenCalled()
    click(footer('닫기')); await flush()
    answer('닫기'); await flush()
    expect(onClose).toHaveBeenCalledOnce()
    expect(left).not.toHaveBeenCalled()
  })

  it('가사를 제출하는 중이면 체인이 이유와 함께 막는다', async () => {
    const { guards, lyrics, confirmDialog } = await mountChained()
    ;(lyrics().props.onSubmittingChange as (value: boolean) => void)(true); await parent!.flush()
    await expect(guards.confirm()).resolves.toEqual({ blocked: expect.stringContaining('가사를 저장하는 중') })
    expect(confirmDialog()?.props.open ?? false).toBe(false)
  })

  async function runningWithLyrics(context: Awaited<ReturnType<typeof mountChained>>) {
    await (context.lyrics().props.onMake as () => Promise<unknown>)(); await flush()
    job = snapshot({ id: 'new', status: 'running' }); current = { ...song, job: { job_id: 'new', kind: 'make', status: 'running' } }
    parent!.rerender(); child!.rerender(); await flush()
  }
  const runningDialog = () => findElement(child!.tree, (item) => item.type === Modal && item.props.title === '만들기 진행 중')
  const answerRunning = (label: string) => click(button(runningDialog()!.props.footer as ReactNode, label))

  it('만들기가 도는 중에 편집기에서 시작 화면으로 가면 체인에서 진행 중 안내를 먼저 묻고(토스트 없이), 이동하면 그다음 가사 확인을 묻는다', async () => {
    warn.mockClear()
    const context = await mountChained()
    await runningWithLyrics(context)
    context.back(); await flush()
    expect(warn).not.toHaveBeenCalled()
    expect(runningDialog()?.props.open).toBe(true)
    expect(findElement(parent!.tree, (item) => item.type === Modal && item.props.title === '만들기 진행 중')).toBeUndefined()
    expect(context.confirmDialog()?.props.open ?? false).toBe(false)
    answerRunning('이동'); await flush()
    expect(findElement(child!.tree, (item) => item.type === Modal)?.props.open).toBe(false)
    expect(context.confirmDialog()?.props.open).toBe(true)
    context.answer('버리고 이동'); await flush()
    expect(context.left).toHaveBeenCalledOnce()
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('메뉴 경로(체인 직접 호출)에서도 진행 중 안내를 묻고, 계속 보기면 머문다', async () => {
    warn.mockClear()
    const context = await mountChained()
    await runningWithLyrics(context)
    const decision = context.guards.confirm(); await flush()
    expect(runningDialog()?.props.open).toBe(true)
    answerRunning('계속 보기'); await flush()
    await expect(decision).resolves.toBe(false)
    expect(context.confirmDialog()?.props.open ?? false).toBe(false)
    expect(onCancel).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })

  it('만들기 취소하고 이동은 모두 승인한 뒤에만 취소를 요청하고, 뒤 확인을 취소하면 요청하지 않는다', async () => {
    const context = await mountChained()
    await runningWithLyrics(context)
    let decision = context.guards.confirm(); await flush()
    answerRunning('만들기 취소하고 이동'); await flush()
    expect(onCancel).not.toHaveBeenCalled()
    context.answer('취소'); await flush()
    await expect(decision).resolves.toBe(false)
    expect(onCancel).not.toHaveBeenCalled()
    decision = context.guards.confirm(); await flush()
    answerRunning('만들기 취소하고 이동'); await flush()
    context.answer('버리고 이동'); await flush()
    await expect(decision).resolves.toBe(true)
    expect(onCancel).toHaveBeenCalledOnce()
  })

  it('창 닫기·종료(close)로 들어오면 만들기가 중단된다고 알리고 버튼을 닫기로 말하며, 취소 선택지는 두지 않는다', async () => {
    const context = await mountChained()
    await runningWithLyrics(context)
    const decision = context.guards.confirm(undefined, 'close'); await flush()
    expect(JSON.stringify(runningDialog()!.props.children)).toContain('만들기가 중단돼요')
    expect(findElement(runningDialog()!.props.footer as ReactNode, (item) => item.props.children === '만들기 취소하고 이동')).toBeUndefined()
    answerRunning('닫기'); await flush()
    expect(JSON.stringify(context.confirmDialog()!.props.children)).toContain('버리고 닫을까요?')
    context.answer('버리고 닫기'); await flush()
    await expect(decision).resolves.toBe(true)
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('저장 안 한 가사 여부를 체인에 알린다(창 닫기 가로채기용)', async () => {
    const context = await mountChained()
    expect(context.guards.unsaved()).toBe(true)
    ;(context.lyrics().props.onDraftChange as (draft: LyricsDraftStatus) => void)({ edited: false, empty: false }); await flush()
    expect(context.guards.unsaved()).toBe(false)
  })

  it('곡의 저장된 가사 유무만 바뀌어도 저장 안 한 가사 여부를 체인에 알린다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    const seen: boolean[] = []; guards.subscribe(() => seen.push(guards.unsaved()))
    current = { ...song, has_lyrics: true }
    await mount(); click(footer('다음')); await settle()
    ;(element(parent!.tree, (item) => item.type === LyricsEditor).props.onDraftChange as (draft: LyricsDraftStatus) => void)({ edited: true, empty: true }); await flush()
    expect(seen.at(-1)).toBe(true)
    current = { ...song, has_lyrics: false }; parent!.rerender(); await flush()
    expect(seen.at(-1)).toBe(false)
  })

  it('만들기가 도는 중에도 요청 처리 중(pending)이거나 만들기 창의 확인 창이 떠 있으면 진행 중 확인 없이 먼저 막는다', async () => {
    const context = await mountChained()
    await runningWithLyrics(context)
    const runningOpen = () => findElement(child!.tree, (item) => item.type === Modal)?.props.open
    pending = true; parent!.rerender(); await flush()
    const busy = context.guards.confirm(); await flush()
    expect(runningOpen()).toBe(false)
    await expect(busy).resolves.toEqual({ blocked: '요청을 처리하는 중이라 지금은 이동할 수 없어요. 잠시 후 다시 시도해 주세요.' })
    pending = false; parent!.rerender(); await flush()
    warn.mockClear(); closeModal(); await flush()
    expect(context.confirmDialog()?.props.open).not.toBe(true)
    ;(warn.mock.calls[0][0] as { onClose: () => void }).onClose(); await flush()
    expect(context.confirmDialog()?.props.open).toBe(true)
    expect(context.guards.busy()).toBe(true)
    const overlapping = context.guards.confirm(undefined, 'close'); await flush()
    expect(runningOpen()).toBe(false)
    await expect(overlapping).resolves.toEqual({ blocked: '' })
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('요청 처리 중(pending)이면 일반화한 문구로 막는다', async () => {
    const context = await mountChained()
    pending = true; parent!.rerender(); await flush()
    await expect(context.guards.confirm()).resolves.toEqual({ blocked: '요청을 처리하는 중이라 지금은 이동할 수 없어요. 잠시 후 다시 시도해 주세요.' })
  })

  it('.booth 저장 직전 저장 안 한 가사가 있으면 프로젝트 파일에 들어가지 않는다는 안내를 돌려준다', async () => {
    const context = await mountChained()
    await expect(context.guards.flush()).resolves.toEqual(['만들기 창에서 저장하지 않은 가사는 프로젝트 파일에 들어가지 않았어요.'])
    ;(context.lyrics().props.onDraftChange as (draft: LyricsDraftStatus) => void)({ edited: false, empty: false }); await flush()
    await expect(context.guards.flush()).resolves.toEqual([])
  })
})

describe('음원 처리(설정) 화면', () => {
  const separator = (id: string, size: number, changes: Partial<Model> = {}): Model => ({ ...model(id), purpose: 'vocal-separation', size, ...changes })
  const full = [separator('htdemucs', 84_025_461), separator('melband-roformer', 913_000_000), separator('melband-roformer-karaoke', 1_700_000_000), { ...model('rmvpe'), purpose: 'pitch-extraction', size: 181_000_000 }, model('whisper-large-v3')]
  const select = (id: string) => element(parent!.tree, (item) => item.type === Select && item.props.id === id)
  const text = (value: string) => findElement(parent!.tree, (item) => item.props.children === value)
  const notice = () => { const children = findElement(parent!.tree, (item) => item.type === 'p' && Array.isArray(item.props.children) && typeof item.props.children[0] === 'string' && item.props.children[0].startsWith('필요한 모델'))?.props.children; return Array.isArray(children) ? children[0] as string : undefined }

  it('스테퍼가 없고 설정 → 가사 단계로 넘어가는 흐름은 그대로다', async () => {
    await mount(full)
    expect(findElement(parent!.tree, (item) => item.type === Stepper)).toBeUndefined()
    click(footer('다음')); await settle()
    expect(findElement(parent!.tree, (item) => item.type === LyricsEditor)).toBeDefined()
    expect(findElement(parent!.tree, (item) => item.type === Stepper)).toBeUndefined()
    click(footer('이전')); await parent!.flush()
    expect(select('make-model')).toBeDefined()
  })

  it('보컬 분리 드롭다운 항목은 이름 + 용량 + 한 줄 설명이고 설명 카드·본문 설명은 없다', async () => {
    await mount([...full, separator('unknown', 1_000, { description: 'manifest 설명', installed: false })])
    expect(text('보컬 분리')).toBeDefined()
    const options = select('make-model').props.options as Array<Record<string, unknown>>
    expect(select('make-model').props.label).toBe('모델')
    expect(options.map((option) => Object.fromEntries(Object.entries(option).filter(([key]) => key !== 'action')))).toEqual([
      { value: 'htdemucs', label: 'htdemucs', trailing: '84MB', description: '보컬 전체를 빼는 기본 모델. 빠르고 가벼워 독창 위주 곡에 무난', disabled: false },
      { value: 'melband-roformer', label: 'melband-roformer', trailing: '913MB', description: '보컬 전체를 더 깨끗하게 빼는 모델. MR에 남는 보컬이 거슬리는 곡에 적합', disabled: false },
      { value: 'melband-roformer-karaoke', label: 'melband-roformer-karaoke', trailing: '1.7GB', description: '리드 보컬만 빼는 가라오케 모델. 코러스/화음이 많은 곡에 적합', disabled: false },
      { value: 'unknown', label: 'unknown (미설치)', trailing: '1KB', description: 'manifest 설명', disabled: true }
    ])
    expect(findElement(parent!.tree, (item) => item.type === 'details')).toBeUndefined()
    expect(findElement(parent!.tree, (item) => typeof item.props.children === 'string' && item.props.children.includes('가라오케 모드는 리드 보컬만'))).toBeUndefined()
  })

  it('가라오케 모델은 드롭다운의 일반 항목이다. 따로 켜는 체크박스·툴팁이 없고 골라도 드롭다운이 잠기지 않는다', async () => {
    await mount(full)
    expect(findElement(parent!.tree, (item) => item.type === Checkbox.Line)).toBeUndefined()
    expect(findElement(parent!.tree, (item) => item.type === Tooltip)).toBeUndefined()
    expect(findElement(parent!.tree, (item) => typeof item.props.children === 'string' && item.props.children.includes('가라오케 모드'))).toBeUndefined()
    ;(select('make-model').props.onValueChange as (value: string) => void)('melband-roformer-karaoke'); await parent!.flush()
    expect(select('make-model').props.value).toBe('melband-roformer-karaoke'); expect(select('make-model').props.disabled).toBe(false)
    expect(element(parent!.tree, (item) => item.type === TastePanel).props.selectedModel).toBe('melband-roformer-karaoke')
    ;(select('make-model').props.onValueChange as (value: string) => void)('melband-roformer'); await parent!.flush()
    expect(select('make-model').props.value).toBe('melband-roformer'); expect(select('make-model').props.disabled).toBe(false)
  })

  it('저장된 설정이 가라오케 모델이면 그대로 선택돼 보이고, 미설치면 그 항목에 + 설치가 붙고 필요한 모델 이름만 안내한다', async () => {
    current = { ...song, make_settings: { ...song.make_settings, model_id: 'melband-roformer-karaoke' } }
    await mount(full)
    expect(select('make-model').props.value).toBe('melband-roformer-karaoke'); expect(select('make-model').props.disabled).toBe(false)
    expect(notice()).toBeUndefined()
    parent!.unmount()
    await mount(full.map((item) => item.id === 'melband-roformer-karaoke' ? { ...item, installed: false } : item))
    expect(select('make-model').props.value).toBe('melband-roformer-karaoke'); expect(select('make-model').props.disabled).toBe(false)
    const karaokeOption = (select('make-model').props.options as SelectOption[]).find((item) => item.value === 'melband-roformer-karaoke')!
    expect(karaokeOption).toMatchObject({ label: 'melband-roformer-karaoke (미설치)', disabled: true, description: '리드 보컬만 빼는 가라오케 모델. 코러스/화음이 많은 곡에 적합' })
    expect(karaokeOption.action).toBeDefined()
    expect(notice()).toBe('필요한 모델: melband-roformer-karaoke')
    expect(footer('다음').props.disabled).toBe(true)
  })

  it('지원하지 않는 모델이 빠졌어도 필요한 모델 이름과 환경 설정을 안내한다', async () => {
    current = { ...song, make_settings: { ...song.make_settings, model_id: 'melband-roformer-karaoke' } }
    await mount(full.map((item) => item.id === 'melband-roformer-karaoke' ? { ...item, installed: false, supported: false } : item))
    expect(notice()).toBe('필요한 모델: melband-roformer-karaoke')
  })

  it('드롭다운 선택이 맛보기 모델과 만들기 요청에 반영된다', async () => {
    await mount(full)
    ;(select('make-model').props.onValueChange as (value: string) => void)('melband-roformer'); await parent!.flush()
    expect(select('make-model').props.value).toBe('melband-roformer')
    expect(element(parent!.tree, (item) => item.type === TastePanel).props.selectedModel).toBe('melband-roformer')
    click(footer('다음')); await settle(); click(footer('건너뛰기')); await parent!.flush(); await parent!.flush()
    expect(onUpdate).toHaveBeenCalledWith({ model_id: 'melband-roformer', pitch_extractor: 'fcpe' })
  })

  it('음높이 추출은 접지 않은 섹션 + 모델 드롭다운(FCPE/RMVPE)이고 고른 값이 만들기 요청에 반영된다', async () => {
    await mount(full)
    expect(text('음높이 추출')).toBeDefined()
    const pitch = select('make-extractor')
    expect(pitch.props.label).toBe('모델'); expect(pitch.props.value).toBe('fcpe')
    expect(pitch.props.options).toEqual([
      { value: 'fcpe', label: 'FCPE', trailing: '43MB', description: '기본 추출기. 가볍고 빠르지만 쉬는 구간의 잔향도 음으로 잡을 수 있음' },
      { value: 'rmvpe', label: 'RMVPE', trailing: '181MB', description: '쉬는 구간을 음으로 잘못 잡는 일이 적은 추출기. 아주 짙은 잔향에는 불리', disabled: false }
    ])
    ;(pitch.props.onValueChange as (value: string) => void)('rmvpe'); await parent!.flush()
    expect(select('make-extractor').props.value).toBe('rmvpe')
    click(footer('다음')); await settle(); click(footer('건너뛰기')); await parent!.flush(); await parent!.flush()
    expect(onUpdate).toHaveBeenCalledWith({ model_id: 'htdemucs', pitch_extractor: 'rmvpe' }); expect(onMake).toHaveBeenCalledOnce()
  })

  it('RMVPE를 받지 않았거나 목록에 없거나 목록을 받기 전이면 항목을 끄고 구분해 보인다', async () => {
    await mount([...full.filter((item) => item.id !== 'rmvpe'), { ...model('rmvpe'), purpose: 'pitch-extraction', size: 181_000_000, installed: false }])
    expect((select('make-extractor').props.options as Array<Record<string, unknown>>)[1]).toMatchObject({ label: 'RMVPE (미설치)', disabled: true })
    parent!.unmount(); await mount(full.filter((item) => item.id !== 'rmvpe'))
    expect((select('make-extractor').props.options as Array<Record<string, unknown>>)[1]).toMatchObject({ label: 'RMVPE (목록에 없음)', disabled: true })
    parent!.unmount(); parent = new HookHarness(() => MakeModal({ api, song: current, models: null, modelsError, modelPull: modelPull(), visible: true, first, remake, pending, error: null, snapshot: job, job: { snapshot: job, error: null, lastSequence: 0 }, onSaved: () => {}, onUpdate, onMake, onProcess, onCancel, onClose, onPrepare: () => {}, onFinished, registerLeaveGuard })); await parent.flush()
    expect((select('make-extractor').props.options as Array<Record<string, unknown>>)[1]).toMatchObject({ label: 'RMVPE (목록 확인 중)', disabled: true })
  })

  it('맛보기는 접지 않고 설정 단계에 바로 보인다', async () => {
    await mount(full)
    expect(element(parent!.tree, (item) => item.props.hidden === false && findElement(item.props.children as ReactNode, (inner) => inner.type === TastePanel) !== undefined)).toBeDefined()
  })

  it('모델을 바꾸거나 다음·만들기로 넘어가거나 모달이 숨겨지면 맛보기에 바로 알린다', async () => {
    let shown = true
    parent = new HookHarness(() => MakeModal({ api, song: current, models: full, modelsError, modelPull: modelPull(), visible: shown, first, remake, pending, error: null, snapshot: job, job: { snapshot: job, error: null, lastSequence: 0 }, onSaved: () => {}, onUpdate, onMake, onProcess, onCancel, onClose, onPrepare: () => {}, onFinished, registerLeaveGuard }))
    await parent.flush()
    const commands = { selectModel: vi.fn(), stop: vi.fn(), cancel: vi.fn() }
    ;(element(parent!.tree, (item) => item.type === TastePanel).props.ref as { current: unknown }).current = commands
    ;(select('make-model').props.onValueChange as (value: string) => void)('melband-roformer'); await parent!.flush()
    expect(commands.selectModel).toHaveBeenCalledWith('melband-roformer'); expect(commands.stop).not.toHaveBeenCalled()
    click(footer('다음')); await settle()
    expect(commands.stop).toHaveBeenCalledTimes(1); expect(commands.cancel).toHaveBeenCalledOnce()
    expect(commands.cancel.mock.invocationCallOrder[0]).toBeLessThan(onProcess.mock.invocationCallOrder[0])
    click(footer('건너뛰기')); await parent!.flush(); await parent!.flush()
    expect(onMake).toHaveBeenCalledOnce(); expect(commands.stop).toHaveBeenCalledTimes(2)
    parent!.unmount(); shown = true
    parent = new HookHarness(() => MakeModal({ api, song: current, models: full, modelsError, modelPull: modelPull(), visible: shown, first, remake, pending, error: null, snapshot: job, job: { snapshot: job, error: null, lastSequence: 0 }, onSaved: () => {}, onUpdate, onMake, onProcess, onCancel, onClose, onPrepare: () => {}, onFinished, registerLeaveGuard }))
    await parent.flush()
    const hidden = { selectModel: vi.fn(), stop: vi.fn() }
    ;(element(parent!.tree, (item) => item.type === TastePanel).props.ref as { current: unknown }).current = hidden
    shown = false; parent.rerender(); await parent.flush()
    expect(hidden.stop).toHaveBeenCalledOnce()
  })

  describe('드롭다운 안 + 설치', () => {
    type Option = { value: string; label: string; disabled?: boolean; status?: unknown; action?: { label: string; onAction: () => void } }
    const option = (selectId: string, value: string) => (select(selectId).props.options as Option[]).find((item) => item.value === value)!
    const alert = () => findElement(parent!.tree, (item) => item.props.role === 'alert' && typeof item.props.children === 'string')?.props.children
    const live = () => findElement(parent!.tree, (item) => item.props.role === 'status' && item.type === 'span')!.props.children
    const announced = async () => { await parent!.flush(); vi.advanceTimersByTime(100); await parent!.flush() }
    const pullJob = (id: string, changes: Parameters<typeof snapshot>[0], error: string | null = null) => {
      pulls.states.set(id, { snapshot: snapshot({ id, kind: 'pull', ...changes }), lastSequence: 1, error }); parent!.rerender()
    }
    const roformer = separator('melband-roformer', 913_000_000, { installed: false })
    const withRoformer = (changes: Partial<Model> = {}) => full.map((item) => item.id === 'melband-roformer' ? { ...roformer, ...changes } : item)

    it('받을 수 있는 미설치 모델만 + 설치 액션이 있고(선택은 불가), 설치된 모델·미지원 모델에는 없다', async () => {
      await mount([...withRoformer().filter((item) => item.id !== 'rmvpe'), separator('mac-only', 1_000, { installed: false, supported: false }), { ...model('rmvpe'), purpose: 'pitch-extraction', size: 181_000_000, installed: false }])
      expect(option('make-model', 'melband-roformer')).toMatchObject({ disabled: true, label: 'melband-roformer (미설치)', action: { label: '설치' } })
      expect(option('make-model', 'htdemucs').action).toBeUndefined()
      expect(option('make-model', 'mac-only')).toMatchObject({ disabled: true, label: 'mac-only (지원하지 않음)' })
      expect(option('make-model', 'mac-only').action).toBeUndefined()
      expect(option('make-extractor', 'rmvpe')).toMatchObject({ disabled: true, action: { label: '설치' } })
      expect(option('make-extractor', 'fcpe').action).toBeUndefined()
    })

    it('+를 누르면 받기를 시작하고 진행 중엔 진행률을, 끝나면 목록을 새로 고쳐 선택할 수 있게 한다(자동 선택 안 함)', async () => {
      let resolvePull!: (value: { job_id: string }) => void
      api = { ...api, pullModel: vi.fn(() => new Promise((done) => { resolvePull = done })) } as unknown as Api
      let models = withRoformer()
      parent = new HookHarness(() => MakeModal({ api, song: current, models, modelsError, modelPull: modelPull(), visible: true, first, remake, pending, error: null, snapshot: job, job: { snapshot: job, error: null, lastSequence: 0 }, onSaved: () => {}, onUpdate, onMake, onProcess, onCancel, onClose, onPrepare: () => {}, onFinished, registerLeaveGuard }))
      await parent.flush()
      option('make-model', 'melband-roformer').action!.onAction(); await parent.flush()
      expect(option('make-model', 'melband-roformer')).toMatchObject({ status: '준비 중' }); expect(option('make-model', 'melband-roformer').action).toBeUndefined()
      expect(api.pullModel).toHaveBeenCalledExactlyOnceWith('melband-roformer')
      resolvePull({ job_id: 'pull-1' }); await parent.flush(); await parent.flush()
      expect(pullJobs).toEqual({ 'melband-roformer': 'pull-1' })
      expect(live()).toBe('')
      await announced()
      expect(live()).toBe('melband-roformer 받는 중')
      pullJob('pull-1', { status: 'queued' }); await parent.flush()
      expect(option('make-model', 'melband-roformer').status).toBe('대기 중')
      pullJob('pull-1', { status: 'running', stage: 'download', progress: 0.37 }); await parent.flush()
      expect(option('make-model', 'melband-roformer').status).toBe('37%')
      expect(live()).toBe('melband-roformer 받는 중')
      let finishRefresh!: () => void
      refreshModels.mockImplementation(() => new Promise<RefreshResult>((done) => { finishRefresh = () => { models = withRoformer({ installed: true }); done('ok') } }))
      pullJob('pull-1', { status: 'done' }); await parent.flush()
      expect(refreshModels).toHaveBeenCalledOnce()
      expect(option('make-model', 'melband-roformer').status).toBe('확인 중')
      finishRefresh(); await parent.flush(); await parent.flush(); parent.rerender(); await announced()
      expect(option('make-model', 'melband-roformer')).toMatchObject({ disabled: false, label: 'melband-roformer' })
      expect(option('make-model', 'melband-roformer').status).toBeUndefined(); expect(option('make-model', 'melband-roformer').action).toBeUndefined()
      expect(live()).toBe('melband-roformer 설치를 마쳤어요')
      expect(select('make-model').props.value).toBe('htdemucs')
    })

    it('받기에 실패하면 안내하고 다시 +를 줄 수 있다(요청 거절·작업 실패·연결 오류)', async () => {
      api = { ...api, pullModel: vi.fn(async () => { throw new Error('x') }) } as unknown as Api
      await mount(withRoformer())
      option('make-model', 'melband-roformer').action!.onAction(); await parent!.flush(); await parent!.flush()
      expect(alert()).toBe('melband-roformer: 모델을 받을 수 없습니다.')
      expect(option('make-model', 'melband-roformer').action).toBeDefined()
      ;(api.pullModel as ReturnType<typeof vi.fn>).mockResolvedValue({ job_id: 'pull-2' })
      option('make-model', 'melband-roformer').action!.onAction(); await parent!.flush(); await parent!.flush()
      expect(alert()).toBeUndefined()
      pullJob('pull-2', { status: 'running', stage: 'download', progress: 0.1 }); await parent!.flush()
      pullJob('pull-2', { status: 'failed', error: '해시가 맞지 않습니다.' }); await parent!.flush()
      expect(alert()).toBe('melband-roformer: 해시가 맞지 않습니다.')
      expect(refreshModels).toHaveBeenCalled()
      expect(option('make-model', 'melband-roformer').action).toBeDefined()
      ;(api.pullModel as ReturnType<typeof vi.fn>).mockResolvedValue({ job_id: 'pull-3' })
      option('make-model', 'melband-roformer').action!.onAction(); await parent!.flush(); await parent!.flush()
      pullJob('pull-3', { status: 'running' }); await parent!.flush()
      pullJob('pull-3', { status: 'running' }, '작업 진행 상황에 다시 연결할 수 없습니다.'); await parent!.flush()
      expect(alert()).toBe('melband-roformer: 작업 진행 상황에 다시 연결할 수 없습니다.')
      expect(option('make-model', 'melband-roformer').action).toBeDefined()
    })

    it('진행 연결이 끊긴 뒤 다시 +를 눌러 같은 작업 id가 돌아와도 다시 지켜보고, 끝나면 목록을 새로 고친다', async () => {
      api = { ...api, pullModel: vi.fn(async () => ({ job_id: 'pull-7' })) } as unknown as Api
      let models = withRoformer()
      parent = new HookHarness(() => MakeModal({ api, song: current, models, modelsError, modelPull: modelPull(), visible: true, first, remake, pending, error: null, snapshot: job, job: { snapshot: job, error: null, lastSequence: 0 }, onSaved: () => {}, onUpdate, onMake, onProcess, onCancel, onClose, onPrepare: () => {}, onFinished, registerLeaveGuard }))
      await parent.flush()
      option('make-model', 'melband-roformer').action!.onAction(); await parent.flush(); await parent.flush()
      pullJob('pull-7', { status: 'running', stage: 'download', progress: 0.2 }); await parent.flush()
      pullJob('pull-7', { status: 'running', stage: 'download', progress: 0.2 }, '작업 진행 상황에 다시 연결할 수 없습니다.'); await parent.flush()
      expect(alert()).toBe('melband-roformer: 작업 진행 상황에 다시 연결할 수 없습니다.')
      const refreshes = refreshModels.mock.calls.length
      option('make-model', 'melband-roformer').action!.onAction(); await parent.flush(); await parent.flush()
      expect(api.pullModel).toHaveBeenCalledTimes(2)
      expect(pulls.restarted).toContain('pull-7')
      expect(alert()).toBeUndefined()
      expect(option('make-model', 'melband-roformer')).toMatchObject({ status: '준비 중' })
      pullJob('pull-7', { status: 'running', stage: 'download', progress: 0.6 }); await parent.flush()
      expect(option('make-model', 'melband-roformer').status).toBe('60%')
      refreshModels.mockImplementation(async (): Promise<RefreshResult> => { models = withRoformer({ installed: true }); return 'ok' })
      pullJob('pull-7', { status: 'done' }); await parent.flush()
      expect(refreshModels.mock.calls.length).toBe(refreshes + 1)
      await parent.flush(); parent.rerender(); await announced()
      expect(option('make-model', 'melband-roformer')).toMatchObject({ disabled: false, label: 'melband-roformer' })
      expect(live()).toBe('melband-roformer 설치를 마쳤어요')
      expect(alert()).toBeUndefined()
    })

    it('받기는 끝났는데 목록을 다시 읽지 못했거나 여전히 미설치면 설치를 마쳤다고 하지 않고 실패로 안내한다', async () => {
      api = { ...api, pullModel: vi.fn(async () => ({ job_id: 'pull-8' })) } as unknown as Api
      await mount(withRoformer())
      option('make-model', 'melband-roformer').action!.onAction(); await parent!.flush(); await parent!.flush()
      pullJob('pull-8', { status: 'running' }); await parent!.flush()
      pullJob('pull-8', { status: 'done' }); await announced(); await announced()
      expect(alert()).toBe('melband-roformer: 받기는 끝났지만 설치된 것으로 확인되지 않았습니다.')
      expect(live()).not.toBe('melband-roformer 설치를 마쳤어요')
      expect(option('make-model', 'melband-roformer').action).toBeDefined()
      ;(api.pullModel as ReturnType<typeof vi.fn>).mockResolvedValue({ job_id: 'pull-9' })
      refreshModels.mockResolvedValue('failed')
      option('make-model', 'melband-roformer').action!.onAction(); await parent!.flush(); await parent!.flush()
      expect(alert()).toBeUndefined()
      pullJob('pull-9', { status: 'running' }); await parent!.flush()
      pullJob('pull-9', { status: 'done' }); await announced(); await announced()
      expect(alert()).toBe('melband-roformer: 받기는 끝났지만 모델 목록을 다시 읽지 못해 설치를 확인하지 못했습니다.')
      expect(live()).not.toBe('melband-roformer 설치를 마쳤어요')
    })

    it('+를 같은 순간에 두 번 눌러도(다시 그리기 전) 받기 요청은 한 번이다', async () => {
      api = { ...api, pullModel: vi.fn(async () => ({ job_id: 'pull-d' })) } as unknown as Api
      await mount(withRoformer())
      const install = option('make-model', 'melband-roformer').action!.onAction
      install(); install(); await parent!.flush(); await parent!.flush()
      expect(api.pullModel).toHaveBeenCalledOnce()
    })

    it('목록 다시 읽기가 버려졌으면(stale, 처리 엔진 다시 연결) 실패로 안내하지 않는다', async () => {
      api = { ...api, pullModel: vi.fn(async () => ({ job_id: 'pull-s' })) } as unknown as Api
      refreshModels.mockResolvedValue('stale')
      await mount(withRoformer())
      option('make-model', 'melband-roformer').action!.onAction(); await parent!.flush(); await parent!.flush()
      pullJob('pull-s', { status: 'running' }); await parent!.flush()
      pullJob('pull-s', { status: 'done' }); await announced(); await announced()
      expect(refreshModels).toHaveBeenCalled()
      expect(alert()).toBeUndefined()
      expect(live()).not.toBe('melband-roformer 설치를 마쳤어요')
    })

    it('같은 낭독 문구를 다시 넣을 때도 한 번 비웠다가 넣어 다시 읽히게 한다', async () => {
      api = { ...api, pullModel: vi.fn(async () => ({ job_id: 'pull-a' })) } as unknown as Api
      await mount(withRoformer())
      const seen: unknown[] = []
      const record = async () => { await parent!.flush(); seen.push(live()); vi.advanceTimersByTime(100); await parent!.flush(); seen.push(live()) }
      option('make-model', 'melband-roformer').action!.onAction(); await record()
      pullJob('pull-a', { status: 'running' }); await parent!.flush()
      pullJob('pull-a', { status: 'cancelled' }); await parent!.flush()
      ;(api.pullModel as ReturnType<typeof vi.fn>).mockResolvedValue({ job_id: 'pull-b' })
      option('make-model', 'melband-roformer').action!.onAction(); await record()
      expect(seen).toEqual(['', 'melband-roformer 받는 중', '', 'melband-roformer 받는 중'])
    })

    it('알리기 전에 새 문구가 오면 앞 문구는 내보내지 않고 새 문구만 정해진 시간 뒤에 넣는다', async () => {
      api = { ...api, pullModel: vi.fn(async () => ({ job_id: 'pull-a' })) } as unknown as Api
      await mount(withRoformer())
      option('make-model', 'melband-roformer').action!.onAction(); await parent!.flush(); await parent!.flush()
      vi.advanceTimersByTime(50)
      pullJob('pull-a', { status: 'running' }); await parent!.flush()
      pullJob('pull-a', { status: 'cancelled' }); await parent!.flush()
      vi.advanceTimersByTime(60); await parent!.flush()
      expect(live()).toBe('')
      vi.advanceTimersByTime(60); await parent!.flush()
      expect(live()).toBe('melband-roformer 받기를 취소했어요')
    })

    it('창을 열 때 끝난 작업이 여럿이어도 목록은 한 번만 다시 읽고, 기록이 없는(404) 옛 작업은 알리지 않고 표에서 지운다', async () => {
      api = { ...api, pullModel: vi.fn() } as unknown as Api
      pullJobs = { 'melband-roformer': 'old-done', rmvpe: 'old-failed', 'melband-roformer-karaoke': 'old-gone' }
      pulls.states.set('old-done', { snapshot: snapshot({ id: 'old-done', kind: 'pull', status: 'done' }), lastSequence: 1, error: null })
      pulls.states.set('old-failed', { snapshot: snapshot({ id: 'old-failed', kind: 'pull', status: 'failed', error: '옛 실패' }), lastSequence: 1, error: null })
      pulls.states.set('old-gone', { snapshot: null, lastSequence: 0, error: '작업 기록을 찾을 수 없습니다.' })
      await mount(withRoformer().map((item) => item.id === 'rmvpe' || item.id === 'melband-roformer-karaoke' ? { ...item, installed: false } : item))
      await announced()
      expect(refreshModels).toHaveBeenCalledOnce()
      expect(forgotten).toEqual(['old-gone'])
      expect(pullJobs).toEqual({ 'melband-roformer': 'old-done', rmvpe: 'old-failed' })
      expect(alert()).toBeUndefined(); expect(live()).toBe('')
      expect(option('make-model', 'melband-roformer-karaoke').action).toBeDefined()
    })

    it('환경 설정에서 받는 중인 모델은 같은 작업으로 보이고 +를 주지 않는다. 열기 전에 끝난 실패는 다시 알리지 않는다', async () => {
      api = { ...api, pullModel: vi.fn() } as unknown as Api
      pullJobs = { 'melband-roformer': 'from-settings', rmvpe: 'old-failure' }
      pulls.states.set('from-settings', { snapshot: snapshot({ id: 'from-settings', kind: 'pull', status: 'running', stage: 'download', progress: 0.5 }), lastSequence: 1, error: null })
      pulls.states.set('old-failure', { snapshot: snapshot({ id: 'old-failure', kind: 'pull', status: 'failed', error: '옛 실패' }), lastSequence: 1, error: null })
      await mount([...withRoformer().filter((item) => item.id !== 'rmvpe'), { ...model('rmvpe'), purpose: 'pitch-extraction', size: 181_000_000, installed: false }])
      expect(option('make-model', 'melband-roformer')).toMatchObject({ status: '50%' }); expect(option('make-model', 'melband-roformer').action).toBeUndefined()
      expect(alert()).toBeUndefined()
      expect(option('make-extractor', 'rmvpe').action).toBeDefined()
      expect(api.pullModel).not.toHaveBeenCalled()
    })
  })

  it('푸터 구분선은 다른 모달처럼 border-slate-200이고 본문 아래 여백이 있다', async () => {
    await mount(full)
    const footerElement = footerTree() as Element
    expect(footerElement.props.className).toContain('border-t border-slate-200')
    expect(element(modal(parent!.tree).props.children as ReactNode, (item) => typeof item.props.className === 'string' && item.props.className.includes('px-5')).props.className).toContain('pb-5')
  })
})

describe('건너뛰기 뒤에도 실제 가사 편집기의 입력을 저장 안 한 가사로 본다', () => {
  const flush = async () => { for (let i = 0; i < 4; i += 1) await parent!.flush(); child?.rerender(); await child?.flush(); await parent!.flush() }
  const textarea = () => element(child!.tree, (item) => item.type === Textarea)
  async function openLyrics() {
    click(footer('다음')); await settle()
    child = new HookHarness(() => LyricsEditor(element(parent!.tree, (item) => item.type === LyricsEditor).props as unknown as Parameters<typeof LyricsEditor>[0]))
    await child.flush(); await vi.advanceTimersByTimeAsync(180); await flush()
  }
  async function type(value: string) {
    ;(textarea().props.onChange as (event: object) => void)({ target: { value } }); await child!.flush(); await vi.advanceTimersByTimeAsync(180); await flush()
  }
  async function skip() {
    click(footer('건너뛰기')); await flush()
    const dialog = element(parent!.tree, (item) => item.type === Modal && item.props.title === '가사 없이 만들기')
    click(button(dialog.props.footer as ReactNode, '가사 없이 만들기')); await flush()
  }

  it('저장된 가사가 있는 곡에서 입력 후 건너뛰어 가사가 지워지면 떠나기 확인과 .booth 저장 안내가 남는다', async () => {
    const guards = createLeaveGuards(); registerLeaveGuard = guards.register
    current = { ...song, has_lyrics: true, status: { separation: 'ready', notes: 'ready', alignment: 'ready' } }
    onSaved = (value) => { current = value; parent?.rerender() }
    api = { ...api, getLyricsEditor: vi.fn(async () => ({ text: '저장된 가사', language: 'ko', ruby: false, format: 'lines', blocks: [{ ruby: [] }] })), saveLyricsEditor: vi.fn(async () => ({ ...current, has_lyrics: false })) } as unknown as Api
    await mount(); await openLyrics()
    await type('바꾼 가사')
    expect(guards.unsaved()).toBe(true)
    await skip()
    expect(api.saveLyricsEditor).toHaveBeenCalledOnce(); expect(onMake).toHaveBeenCalledOnce(); expect(current.has_lyrics).toBe(false)
    expect(guards.unsaved()).toBe(true)
    await expect(guards.flush()).resolves.toEqual(['만들기 창에서 저장하지 않은 가사는 프로젝트 파일에 들어가지 않았어요.'])
    const decision = guards.confirm(); await flush()
    const confirmDialog = element(parent!.tree, (item) => item.type === Modal && item.props.title === '만들기 닫기')
    expect(confirmDialog.props.open).toBe(true)
    click(button(confirmDialog.props.footer as ReactNode, '취소')); await flush()
    await expect(decision).resolves.toBe(false)
  })

  it('건너뛴 뒤 늦은 단계에서 실패해 설정으로 돌아와 다시 가사를 고치면 만들기 버튼이 켜진다', async () => {
    await mount(); await openLyrics()
    await type('가사')
    expect(button(child!.tree, '만들기').props.disabled).toBe(false)
    await skip()
    expect(onMake).toHaveBeenCalledOnce(); expect(findElement(parent!.tree, (item) => item.type === SongJobProgress)).toBeDefined()
    job = snapshot({ id: 'new', status: 'failed', error: '렌더 실패' }); current = { ...current, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: job }
    parent!.rerender(); await flush()
    click(footer('다음')); await flush()
    await type('가사 고침')
    expect(button(child!.tree, '만들기').props.disabled).toBe(false)
  })
})
