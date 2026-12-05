import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Modal, Select, Textarea } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { Api, JobSnapshot, Model, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'
import { snapshot } from './fixtures'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const warn = vi.hoisted(() => vi.fn())
vi.mock('@/components/runningCloseToast', () => ({ warnCloseWhileRunning: warn, useRunningCloseToast: () => warn }))
import { MakeModal } from '@/features/editor/MakeModal'
import { LyricsEditor } from '@/features/songs/LyricsEditor'
import { SongJobProgress } from '@/features/songs/SongJobProgress'

const model = (id: string): Model => ({ id, arch: 'x', purpose: id === 'htdemucs' ? 'vocal-separation' : 'alignment', description: '', license: '', size: 1, installed: true, supported: true })
const song: Song = { id: 'song', title: '곡', added_at: null, unreadable: false, status: { separation: 'none', notes: 'none', alignment: 'none' }, has_lyrics: false, job: null, background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null }
let current: Song; let job: JobSnapshot | null; let mandatory: boolean; let parent: HookHarness | undefined; let child: HookHarness | undefined
let onFinished: ReturnType<typeof vi.fn>; let onBack: ReturnType<typeof vi.fn>; let onClose: ReturnType<typeof vi.fn>; let onUpdate: ReturnType<typeof vi.fn>; let onMake: ReturnType<typeof vi.fn>; let api: Api
let modelsError: string | null
function element(tree: ReactNode, test: (item: Element) => boolean): Element { const value = findElement(tree, test); if (!value) throw new Error('요소가 없습니다.'); return value }
function modal(tree: ReactNode): Element { return element(tree, (item) => item.type === Modal && (item.props.title === '만들기' || item.props.title === '다시 만들기')) }
function button(tree: ReactNode, name: string): Element { return element(tree, (item) => item.props.children === name && typeof item.props.onClick === 'function') }
function footer(name: string): Element { return button(modal(parent!.tree).props.footer as ReactNode, name) }
function click(item: Element): void { (item.props.onClick as () => void)() }
async function mount() {
  parent = new HookHarness(() => MakeModal({ api, song: current, models: [model('htdemucs'), { ...model('other'), purpose: 'vocal-separation' }, model('whisper-large-v3')], modelsError, visible: true, mandatory, pending: false, error: null, snapshot: job, job: { snapshot: job, error: null, lastSequence: 0 }, onSaved: () => {}, onUpdate, onMake, onCancel: () => {}, onClose, onBack, onPrepare: () => {}, onFinished }))
  await parent.flush()
}
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal('window', { setTimeout, clearTimeout })
  current = song; job = null; mandatory = true; modelsError = null; onFinished = vi.fn(); onBack = vi.fn(); onClose = vi.fn()
  onUpdate = vi.fn(async () => song); onMake = vi.fn(async () => true)
  api = { getLyricsEditor: async () => ({ text: '', language: 'ko', ruby: false, format: 'lines', blocks: [] }), parseLyrics: async (text: string) => ({ blocks: text ? [{ number: 1, original: text, pronunciation: '', translation: null, ruby: [], syllables: 1, pronunciation_syllables: 0, error: null }] : [], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }), saveLyricsEditor: vi.fn(async () => ({ ...song, has_lyrics: true })) } as unknown as Api
})
afterEach(() => { child?.unmount(); parent?.unmount(); child = undefined; parent = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

it('첫 만들기는 닫을 수 없고 가사 없이 시작하면 완료까지 진행을 유지한다', async () => {
  await mount(); expect(modal(parent!.tree).props.dismissible).toBe(false)
  ;(modal(parent!.tree).props.onClose as () => void)(); expect(onClose).not.toHaveBeenCalled()
  click(footer('다음')); await parent!.flush(); click(footer('가사 없이 만들기')); await parent!.flush(); await parent!.flush()
  expect(onUpdate).toHaveBeenCalledWith({ model_id: 'htdemucs', pitch_extractor: 'fcpe' }); expect(onMake).toHaveBeenCalledOnce()
  expect(findElement(parent!.tree, (item) => item.type === SongJobProgress)).toBeDefined()
  job = snapshot({ id: 'new', status: 'done' }); current = { ...song, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: job }
  parent!.rerender(); await parent!.flush(); expect(onFinished).toHaveBeenCalledWith(false)
})
it('가사가 있으면 설정 저장 후 가사를 저장하고 만들기를 요청한다', async () => {
  const order: string[] = []; onUpdate.mockImplementation(async () => { order.push('settings'); return song }); onMake.mockImplementation(async () => { order.push('make'); return true })
  ;(api.saveLyricsEditor as ReturnType<typeof vi.fn>).mockImplementation(async () => { order.push('lyrics'); return { ...song, has_lyrics: true } })
  await mount(); click(footer('다음')); await parent!.flush()
  const lyrics = () => element(parent!.tree, (item) => item.type === LyricsEditor)
  child = new HookHarness(() => LyricsEditor(lyrics().props as unknown as Parameters<typeof LyricsEditor>[0])); await child.flush()
  ;(element(child.tree, (item) => item.type === Textarea).props.onChange as (event: object) => void)({ target: { value: '가사' } }); await child.flush(); await vi.advanceTimersByTimeAsync(180); await child.flush()
  click(button(child.tree, '만들기')); await child.flush(); await parent!.flush()
  expect(order).toEqual(['settings', 'lyrics', 'make'])
})
it('정렬만 실패하면 편집기로 갈 수 있고 분리 실패는 설정으로 돌아간다', async () => {
  job = snapshot({ id: 'new', status: 'running' }); current = { ...song, job: { job_id: 'new', kind: 'make', status: 'running' } }; await mount()
  const detail = { kind: 'alignment' as const, reason: 'failure', message: '정렬 실패', suggestions: [], failed_blocks: [1], suspects: [], log_path: null }
  job = { ...job, status: 'failed', detail, error: '정렬 실패' }; current = { ...song, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: job, last_alignment_result: 'failure' }
  parent!.rerender(); await parent!.flush(); expect(modal(parent!.tree).props.dismissible).toBe(true)
  click(footer('편집기로')); expect(onFinished).toHaveBeenCalledWith(true)
  parent!.unmount(); parent = undefined; job = snapshot({ id: 'other', status: 'running' }); current = { ...song, job: { job_id: 'other', kind: 'make', status: 'running' } }; await mount()
  job = { ...job, status: 'failed', error: '분리 실패' }; current = { ...song, last_job: job }; parent!.rerender(); await parent!.flush()
  expect(findElement(parent!.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes('분리 실패'))).toBeDefined(); expect(footer('다음')).toBeDefined()
})
it('다시 만들기는 닫을 수 있고 첫 만들기에는 목록으로 나갈 수 있다', async () => {
  mandatory = false; await mount(); expect(modal(parent!.tree).props.dismissible).toBe(true); click(footer('닫기')); await parent!.flush(); expect(onClose).toHaveBeenCalledOnce()
  parent!.unmount(); mandatory = true; await mount(); click(footer('시작 화면으로')); await parent!.flush(); expect(onBack).toHaveBeenCalledOnce()
})
it('이미 만들어진 설정은 안내하고 변경할 때만 가사 없이 만들 수 있다', async () => {
  mandatory = false; current = { ...song, status: { separation: 'ready', notes: 'ready', alignment: 'none' } }
  await mount()
  expect(findElement(parent!.tree, (item) => item.props.children === '이미 이 설정으로 만들어져 있습니다.')).toBeDefined()
  click(footer('다음')); await parent!.flush(); expect(footer('가사 없이 만들기').props.disabled).toBe(true)
  click(footer('이전')); await parent!.flush()
  ;(element(parent!.tree, (item) => item.type === Select && item.props.id === 'make-model').props.onChange as (value: string) => void)('other'); await parent!.flush()
  click(footer('다음')); await parent!.flush(); expect(footer('가사 없이 만들기').props.disabled).toBe(false)
  click(footer('가사 없이 만들기')); await parent!.flush(); await parent!.flush()
  expect(onUpdate).toHaveBeenCalledWith({ model_id: 'other', pitch_extractor: 'fcpe' }); expect(onMake).toHaveBeenCalledOnce()
})
it('다시 만들기에서 저장된 가사를 복원하고 수정하지 않은 만들기는 끈다', async () => {
  mandatory = false; current = { ...song, has_lyrics: true, status: { separation: 'ready', notes: 'ready', alignment: 'ready' } }
  api = { ...api, getLyricsEditor: vi.fn(async () => ({ text: '저장된 가사', language: 'ko', ruby: false, format: 'lines', blocks: [{ ruby: [] }] })) } as unknown as Api
  await mount(); click(footer('다음')); await parent!.flush()
  const lyrics = () => element(parent!.tree, (item) => item.type === LyricsEditor)
  child = new HookHarness(() => LyricsEditor(lyrics().props as unknown as Parameters<typeof LyricsEditor>[0])); await child.flush()
  await vi.advanceTimersByTimeAsync(180); await child.flush(); await parent!.flush(); child.rerender(); await child.flush()
  expect(element(child.tree, (item) => item.type === Textarea).props.value).toBe('저장된 가사')
  expect(button(child.tree, '저장된 가사로 만들기').props.disabled).toBe(true)
  ;(element(child.tree, (item) => item.type === Textarea).props.onChange as (event: object) => void)({ target: { value: '바꾼 가사' } }); await child.flush(); await vi.advanceTimersByTimeAsync(180); await child.flush(); await parent!.flush(); child.rerender(); await child.flush()
  expect(button(child.tree, '만들기').props.disabled).toBe(false)
})
it.each([['saved', 'stale'], ['legacy', 'stale'], ['saved', 'settings'], ['legacy', 'settings']] as const)('수정하지 않은 %s 가사는 %s 변경 시 다시 저장하거나 루비를 확인하지 않는다', async (kind, reason) => {
  mandatory = false; current = { ...song, has_lyrics: true, status: { separation: 'ready', notes: 'ready', alignment: reason === 'stale' ? 'stale' : 'ready' } }
  const ruby = kind === 'legacy'
  const saveLyricsEditor = vi.fn(async () => current)
  api = { ...api, getLyricsEditor: vi.fn(async () => ({ text: '星ほし\n호시', language: 'ja', ruby, format: ruby ? 'three_line' : 'lines', blocks: ruby ? [] : [{ ruby: [] }] })), parseLyrics: vi.fn(async () => ({ blocks: [{ number: 1, original: '星ほし', pronunciation: '호시', translation: null, ruby: ruby ? [{ kanji_start: 0, kanji_end: 1, start: 1, end: 3, candidates: [0, 1, 2], selected: 2, uncertain: true, reading: 2 }] : [], syllables: 1, pronunciation_syllables: 1, error: null }], format: ruby ? 'three_line' : 'lines', ruby, removed_sections: 0, removed_notes: 0 })), saveLyricsEditor } as unknown as Api
  await mount()
  if (reason === 'settings') { ;(element(parent!.tree, (item) => item.type === Select && item.props.id === 'make-model').props.onChange as (value: string) => void)('other'); await parent!.flush() }
  click(footer('다음')); await parent!.flush()
  const lyrics = () => element(parent!.tree, (item) => item.type === LyricsEditor)
  child = new HookHarness(() => LyricsEditor(lyrics().props as unknown as Parameters<typeof LyricsEditor>[0])); await child.flush()
  await vi.advanceTimersByTimeAsync(180); await child.flush(); await parent!.flush(); child.rerender(); await child.flush()
  const saved = button(child.tree, '저장된 가사로 만들기')
  if (ruby) expect(button(child.tree, '다음 · 루비 확인').props.disabled).toBe(false)
  expect(saved.props.disabled).toBe(false); click(saved); await child.flush(); await parent!.flush()
  expect(onUpdate).toHaveBeenCalledWith({ model_id: reason === 'settings' ? 'other' : 'htdemucs', pitch_extractor: 'fcpe' })
  expect(onMake).toHaveBeenCalledOnce(); expect(saveLyricsEditor).not.toHaveBeenCalled()
})
it('가사 없이 만들기 요청 중 목록 버튼이 비활성이고 요청 후 다시 켜진다', async () => {
  let resolve!: (value: Song) => void
  let resolveMake!: (value: boolean) => void
  onUpdate.mockImplementationOnce(() => new Promise<Song>((done) => { resolve = done }))
  onMake.mockImplementationOnce(() => new Promise<boolean>((done) => { resolveMake = done }))
  await mount(); click(footer('다음')); await parent!.flush(); click(footer('가사 없이 만들기')); await parent!.flush()
  expect(footer('시작 화면으로').props.disabled).toBe(true)
  click(footer('시작 화면으로')); expect(onBack).not.toHaveBeenCalled()
  resolve(song); await parent!.flush(); await parent!.flush()
  expect(footer('시작 화면으로').props.disabled).toBe(true)
  resolveMake(true); await parent!.flush(); await parent!.flush()
  expect(footer('시작 화면으로').props.disabled).toBe(false)
  click(footer('시작 화면으로')); await parent!.flush(); expect(onBack).toHaveBeenCalledOnce()
})
it('가사 저장과 만들기 요청 중에도 목록 버튼이 비활성이다', async () => {
  let resolve!: (value: Song) => void
  ;(api.saveLyricsEditor as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise<Song>((done) => { resolve = done }))
  await mount(); click(footer('다음')); await parent!.flush()
  const lyrics = () => element(parent!.tree, (item) => item.type === LyricsEditor)
  child = new HookHarness(() => LyricsEditor(lyrics().props as unknown as Parameters<typeof LyricsEditor>[0])); await child.flush()
  ;(element(child.tree, (item) => item.type === Textarea).props.onChange as (event: object) => void)({ target: { value: '가사' } }); await child.flush(); await vi.advanceTimersByTimeAsync(180); await child.flush(); await parent!.flush(); child.rerender(); await child.flush()
  click(button(child.tree, '만들기')); await child.flush(); await parent!.flush()
  expect(footer('시작 화면으로').props.disabled).toBe(true); click(footer('시작 화면으로')); expect(onBack).not.toHaveBeenCalled()
  resolve({ ...song, has_lyrics: true }); await child.flush(); await parent!.flush()
  expect(footer('시작 화면으로').props.disabled).toBe(false)
})
it('모델 목록 오류를 보여 준다', async () => {
  modelsError = '모델 목록을 불러오지 못했습니다.'; await mount()
  expect(findElement(parent!.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes(modelsError))).toBeDefined()
})
it('이전 정렬 실패 기록만으로 현재 실패를 정렬 실패로 오인하지 않는다', async () => {
  job = snapshot({ id: 'new', status: 'running' }); current = { ...song, job: { job_id: 'new', kind: 'make', status: 'running' } }; await mount()
  job = { ...job, status: 'failed', error: '새 작업 실패', detail: null }; current = { ...song, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: job, last_alignment_result: 'failure' }
  parent!.rerender(); await parent!.flush()
  expect(footer('다음')).toBeDefined(); expect(modal(parent!.tree).props.dismissible).toBe(false)
})
it('가사가 있고 분리·음표가 끝난 뒤 detail 없이 실패해도 정렬 단계 실패로 닫을 수 있다', async () => {
  job = snapshot({ id: 'new', status: 'running' }); current = { ...song, has_lyrics: true, job: { job_id: 'new', kind: 'make', status: 'running' } }; await mount()
  job = { ...job, status: 'failed', error: '정렬 모델을 불러오지 못했습니다.', detail: null }; current = { ...song, has_lyrics: true, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: job }
  parent!.rerender(); await parent!.flush()
  expect(modal(parent!.tree).props.dismissible).toBe(true); expect(footer('편집기로')).toBeDefined()
})
it('목록에서 실패한 첫 만들기로 돌아오면 오류와 설정 단계를 보여 준다', async () => {
  current = { ...song, last_job: snapshot({ id: 'failed', status: 'failed', error: '분리 실패' }) }
  await mount()
  expect(footer('다음')).toBeDefined()
  expect(findElement(parent!.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes('분리 실패'))).toBeDefined()
})
it('가사 단계의 이동 버튼은 모달 푸터에 두고, 루비 확인 단계에서는 설정으로 가는 이전을 숨긴다', async () => {
  await mount(); click(footer('다음')); await parent!.flush()
  const lyrics = () => element(parent!.tree, (item) => item.type === LyricsEditor)
  const slot = findElement(modal(parent!.tree).props.footer as ReactNode, (item) => typeof item.props.ref === 'function')
  expect(slot).toBeDefined()
  expect(footer('이전')).toBeDefined()
  ;(lyrics().props.onStepChange as (step: 'paste' | 'ruby') => void)('ruby'); await parent!.flush()
  expect(findElement(modal(parent!.tree).props.footer as ReactNode, (item) => item.props.children === '이전')).toBeUndefined()
})
it('만들기가 도는 중에 목록으로·닫기를 누르면 경고 토스트로 확인한다', async () => {
  warn.mockClear()
  job = snapshot({ id: 'new', status: 'running' }); current = { ...song, job: { job_id: 'new', kind: 'make', status: 'running' } }; await mount()
  click(footer('시작 화면으로')); await parent!.flush(); await parent!.flush()
  expect(onBack).not.toHaveBeenCalled(); expect(warn).toHaveBeenCalledOnce()
  expect(warn.mock.calls[0][0]).toMatchObject({ label: '만들기' })
  ;(warn.mock.calls[0][0] as { onClose: () => void }).onClose(); expect(onBack).toHaveBeenCalledOnce()
})
