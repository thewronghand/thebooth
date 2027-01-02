import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api, JobSnapshot, Model, Song } from '@/lib/api'
import type { JobEventsState } from '@/lib/jobEvents'
import { alignmentIssues, modelOf, snapshot, songOf, songSource } from './fixtures'
import { findElement, HookHarness, type Element } from './hookHarness'

const shared = vi.hoisted(() => ({ session: {} as Record<string, unknown>, warn: vi.fn() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: [], pullJobs: {}, setPullJob: () => {}, forgetPullJob: () => {}, refresh: async () => 'ok' }) }))
vi.mock('@/hooks/useJobs', () => ({ useJobs: () => ({}), useJobRestart: () => () => {} }))
vi.mock('@/features/songs/useSongController', () => ({ useSongController: () => shared.session }))
vi.mock('@/components/runningCloseToast', () => ({ useRunningCloseToast: () => shared.warn }))
import { ReasonButton } from '@/components/ReasonButton'
import { EditorContainer } from '@/features/editor/EditorContainer'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { createLeaveGuards } from '@/features/editor/leaveGuards'
import { MakeFooter } from '@/features/editor/MakeFooter'
import { MakeModal } from '@/features/editor/MakeModal'
import { RunningMakeGuard } from '@/features/editor/RunningMakeGuard'
import { SoundStatus } from '@/features/editor/SoundStatus'
import { soundState } from '@/features/editor/soundState'
import { TastePanel } from '@/features/editor/TastePanel'
import { useAutoProxy } from '@/features/editor/useAutoProxy'
import { LyricsEditor, type LyricsDraftStatus } from '@/features/songs/LyricsEditor'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { isFirstMake } from '@/features/songs/songLogic'

type MakeProps = Parameters<typeof MakeModal>[0]
const NONE = { separation: 'none', notes: 'none', alignment: 'none' } as const
const READY = { separation: 'ready', notes: 'ready', alignment: 'none' } as const
const unmade: Song = songOf({ id: 'song', title: '곡', unreadable: false, status: NONE, has_lyrics: false, job: null, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null })
const model = (id: string, purpose: Model['purpose']): Model => modelOf({ id, arch: 'x', purpose, description: '', details: null, license: '', size: 1, installed: true, supported: true })
const MODELS = [model('htdemucs', 'vocal-separation'), model('whisper-large-v3', 'alignment')]
const prepare = (changes: Partial<JobSnapshot> = {}) => snapshot({ id: 'sound', kind: 'prepare', status: 'running', stage: 'separate', progress: null, ...changes })
const active = (kind: 'prepare' | 'make', base: Song = unmade): Song => ({ ...base, job: { job_id: 'sound', kind, status: 'running' } })
const events = (value: JobSnapshot | null): JobEventsState => ({ snapshot: value, error: null, lastSequence: 0 })

let modal: HookHarness | undefined
let parent: HookHarness | undefined
let content: HookHarness | undefined
let current: Song
let job: JobSnapshot | null
let props: Partial<MakeProps>
let calls: string[]
beforeEach(() => { current = unmade; job = null; props = {}; calls = []; shared.warn.mockReset() })
afterEach(() => { modal?.unmount(); content?.unmount(); parent?.unmount(); modal = content = parent = undefined })

function need(tree: ReactNode, test: (item: Element) => boolean): Element { const found = findElement(tree, test); if (!found) throw new Error('요소가 없습니다.'); return found }
async function settle(): Promise<void> { for (let i = 0; i < 5; i += 1) await modal!.flush() }
async function openModal(): Promise<void> {
  const api = { saveLyricsEditor: vi.fn(async () => current) } as unknown as Api
  modal = new HookHarness(() => MakeModal({
    api, song: current, models: MODELS, modelPull: { jobs: {}, onJob: () => {}, onForget: () => {}, refresh: async () => 'ok' }, visible: true, first: true, remake: 'sound', pending: false, error: null,
    snapshot: job, job: events(job), onSaved: () => {}, onUpdate: async () => { calls.push('update'); return current }, onMake: async () => { calls.push('make'); return true }, onProcess: async () => { calls.push('process'); return true },
    onCancel: () => { calls.push('cancel') }, onClose: () => { calls.push('close') }, onPrepare: () => {}, onFinished: () => { calls.push('finished') }, ...props
  }))
  await settle()
}
async function change(song: Song, value: JobSnapshot | null): Promise<void> { current = song; job = value; modal!.rerender(); await settle() }
const frame = (): Element => need(modal!.tree, (item) => item.type === Modal && ['만들기', '다시 만들기', '가사 넣기'].includes(item.props.title as string))
const footer = (): ReactNode => { const shown = frame().props.footer as Element | undefined; return shown && MakeFooter(shown.props as unknown as Parameters<typeof MakeFooter>[0]) }
const named = (name: string) => findElement(footer(), (item) => item.props.children === name && typeof item.props.onClick === 'function')
async function click(name: string): Promise<void> { const found = named(name); if (!found) throw new Error(`버튼 없음: ${name}`); (found.props.onClick as () => void)(); await settle() }
const line = (): Element => need(modal!.tree, (item) => item.type === SoundStatus)
const lyrics = (): Element => need(modal!.tree, (item) => item.type === LyricsEditor)
async function draft(value: LyricsDraftStatus = { edited: true, empty: false }): Promise<void> { (lyrics().props.onDraftChange as (status: LyricsDraftStatus) => void)(value); await settle() }
const dialog = (title: string) => findElement(modal!.tree, (item) => item.type === Modal && item.props.title === title && item.props.open === true)
async function answer(title: string, label: string): Promise<void> { (need(dialog(title)!.props.footer as ReactNode, (item) => item.props.children === label).props.onClick as () => void)(); await settle() }

describe('처리 상태 줄', () => {
  const state = (song: Song, value: JobSnapshot | null) => soundState(song, events(value))
  it('도는 단계와 진행률을 보이고, 진행률이 없으면 단계만 보인다', () => {
    expect(state(active('prepare'), prepare())).toMatchObject({ phase: 'active', label: '보컬 분리 중', progress: null, cancelling: false })
    expect(state(active('prepare'), prepare({ progress: 0.4 }))).toMatchObject({ label: '보컬 분리 중', progress: 0.4 })
    expect(state(active('prepare'), prepare({ stage: 'pitch' }))).toMatchObject({ label: '음높이 추출 중' })
    expect(state(active('prepare'), prepare({ cancel_requested: true }))).toMatchObject({ label: '취소하는 중…', cancelling: true })
    expect(state(active('prepare'), snapshot({ id: 'other', kind: 'taste', stage: 'pitch' }))).toMatchObject({ label: '곡 처리 중' })
  })
  it('끝나면 완료, 실패하면 오류, 취소하면 취소됨이고, 아직 시작하지 않았으면 없다', () => {
    expect(state({ ...unmade, status: READY, sound_only: true, last_job: prepare({ status: 'done' }) }, null)).toEqual({ phase: 'done' })
    expect(state({ ...unmade, last_job: prepare({ status: 'failed', error: '분리 실패' }) }, null)).toEqual({ phase: 'failed', error: '분리 실패' })
    expect(state({ ...unmade, last_job: prepare({ status: 'cancelled' }) }, null)).toEqual({ phase: 'cancelled' })
    expect(state(unmade, null)).toBeNull()
  })
  it('「다시 시도」는 실패·취소에만 있고, 취소는 도는 동안에만 있다', () => {
    const render = (value: ReturnType<typeof state>) => SoundStatus({ state: value, busy: false, onCancel: () => {}, onRetry: () => {} })
    const has = (value: ReturnType<typeof state>, label: string) => findElement(render(value), (item) => item.props.children === label || item.props.ariaLabel === label) !== undefined
    for (const phase of [{ phase: 'failed' as const, error: null }, { phase: 'cancelled' as const }]) { expect(has(phase, '다시 시도')).toBe(true); expect(has(phase, '곡 처리 취소')).toBe(false) }
    const running = state(active('prepare'), prepare())
    expect(has(running, '곡 처리 취소')).toBe(true); expect(has(running, '다시 시도')).toBe(false)
    expect(has({ phase: 'done' }, '다시 시도')).toBe(false)
  })
})

describe('첫 만들기', () => {
  it('「다음」은 설정을 저장하고 처리를 시작한 뒤 가사 화면으로 가며, 「이전」으로 돌아가도 상태 줄이 남는다', async () => {
    await openModal(); await click('다음')
    expect(calls).toEqual(['update', 'process']); expect(frame().props.title).toBe('가사 넣기')
    await change(active('prepare'), prepare())
    expect(line().props.state).toMatchObject({ label: '보컬 분리 중' })
    await click('이전')
    expect(frame().props.title).toBe('만들기'); expect(line().props.state).toMatchObject({ label: '보컬 분리 중' })
  })
  it('처리를 시작하지 못하면 모델 화면에 남는다', async () => {
    props = { onProcess: async () => false, error: '작업을 시작하지 못했습니다.' }
    await openModal(); await click('다음')
    expect(frame().props.title).toBe('만들기'); expect(findElement(modal!.tree, (item) => item.type === LyricsEditor)).toBeUndefined()
    expect(named('다음')?.props.disabled).toBe(false)
  })
  it('이미 끝난 결과가 있으면 「다음」이 다시 돌리지 않는다', async () => {
    current = { ...unmade, status: READY, sound_only: true, last_job: prepare({ status: 'done' }) }
    await openModal(); await click('이전')
    const commands = { selectModel: vi.fn(), stop: vi.fn(), cancel: vi.fn() }
    ;(need(modal!.tree, (item) => item.type === TastePanel).props.ref as { current: unknown }).current = commands
    await click('다음')
    expect(commands.cancel).not.toHaveBeenCalled()
    expect(calls).toEqual(['update']); expect(frame().props.title).toBe('가사 넣기')
  })
  it('처리가 끝난 뒤에도 건너뛰어 편집기로 갈 수 있다', async () => {
    current = { ...unmade, status: READY, sound_only: true, last_job: prepare({ status: 'done' }) }
    await openModal()
    expect(named('건너뛰기')?.props.disabled).toBe(false); expect(lyrics().props.submitBlocked).toBeNull()
    await click('건너뛰기')
    expect(calls).toEqual(['update', 'make'])
  })
  it('처리가 도는 동안 맛보기 만들기를 끄고 이유를 준다', async () => {
    current = active('prepare'); job = prepare(); await openModal()
    const panel = () => need(modal!.tree, (item) => item.type === TastePanel)
    expect(panel().props.generateLock).toBe('곡을 처리하는 동안에는 맛보기를 만들 수 없어요.')
    await change({ ...unmade, status: READY, sound_only: true, last_job: prepare({ status: 'done' }) }, prepare({ status: 'done' }))
    expect(panel().props.generateLock).toBeNull()
  })
  it('처리 중이거나 끝난 곡을 다시 열면 가사 화면에서 시작한다', async () => {
    current = active('prepare'); job = prepare(); await openModal()
    expect(frame().props.title).toBe('가사 넣기'); modal!.unmount(); modal = undefined
    current = { ...unmade, status: READY, sound_only: true, last_job: prepare({ status: 'done' }) }; job = null; await openModal()
    expect(frame().props.title).toBe('가사 넣기'); modal!.unmount(); modal = undefined
    current = { ...current, last_job: null }; await openModal()
    expect(frame().props.title).toBe('가사 넣기'); expect(isFirstMake(current)).toBe(true)
  })
  it('실패하거나 취소해도 입력한 가사와 화면이 남고, 「다시 시도」로 처리만 다시 시작한다', async () => {
    current = active('prepare'); job = prepare(); await openModal(); await draft()
    await change({ ...unmade, last_job: prepare({ status: 'failed', error: '분리 실패' }) }, prepare({ status: 'failed', error: '분리 실패' }))
    expect(frame().props.title).toBe('가사 넣기'); expect(line().props.state).toEqual({ phase: 'failed', error: '분리 실패' })
    expect(lyrics().props.submitBlocked).toBeNull()
    ;(line().props.onRetry as () => void)(); await settle()
    expect(calls).toEqual(['update', 'process']); expect(frame().props.title).toBe('가사 넣기')
  })
})

describe('처리 중에 창을 닫기', () => {
  const toast = () => shared.warn.mock.calls.at(-1)![0] as { label: string; onClose: () => void; onCancelJob: () => void }
  const close = async () => { (frame().props.onClose as () => void)(); await settle() }
  beforeEach(async () => { current = active('prepare'); job = prepare(); await openModal() })
  it('토스트로 먼저 묻고, 닫기를 고르면 처리는 계속 둔다', async () => {
    await close(); expect(toast().label).toBe('곡 처리'); expect(calls).toEqual([])
    toast().onClose(); await settle(); expect(calls).toEqual(['close'])
  })
  it('토스트가 뜬 뒤에 친 가사도 확인하고, 취소하면 처리도 창도 그대로 둔다', async () => {
    await close(); await draft()
    toast().onCancelJob(); toast().onClose(); await settle()
    expect(dialog('만들기 닫기')).toBeDefined(); expect(calls).toEqual([])
    await answer('만들기 닫기', '취소'); expect(calls).toEqual([])
    await close(); toast().onCancelJob(); toast().onClose(); await settle()
    await answer('만들기 닫기', '닫기'); expect(calls).toEqual(['cancel', 'close'])
  })
})

it('함정 c: 확인 창이 떠 있을 때 처리가 끝나도 확인 창이 남는다', async () => {
  current = active('prepare'); job = prepare(); await openModal(); await draft()
  await click('건너뛰기'); expect(dialog('가사 없이 만들기')).toBeDefined()
  const done = prepare({ status: 'done' })
  await change(active('prepare', { ...unmade, status: { ...READY, notes: 'none' } }), prepare({ stage: 'pitch' }))
  expect(dialog('가사 없이 만들기')).toBeDefined()
  await change({ ...unmade, status: READY, last_job: done }, done)
  expect(dialog('가사 없이 만들기')).toBeDefined()
  await answer('가사 없이 만들기', '가사 없이 만들기'); expect(calls).toEqual(['update', 'make'])
})

it('함정 d: 5초마다 새 곡 정보가 와도 가사 편집기에 가는 값은 그대로다', async () => {
  current = active('prepare'); job = prepare(); await openModal(); await draft()
  const before = lyrics().props
  await change({ ...active('prepare') }, prepare({ progress: 0.7 }))
  for (const key of ['visible', 'busy', 'onDraftChange', 'submitBlocked', 'api']) expect(lyrics().props[key], key).toBe(before[key])
  expect((lyrics().props.song as Song).id).toBe((before.song as Song).id)
})

describe('함정 f: 처리 실패는 정렬 실패가 아니다', () => {
  it('만들기 창은 정렬 실패 버튼을 보이지 않는다', async () => {
    current = active('prepare', { ...unmade, has_lyrics: true }); job = prepare(); await openModal()
    const failed = prepare({ status: 'failed', error: '분리 실패' })
    await change({ ...unmade, has_lyrics: true, status: READY, last_job: failed }, failed)
    for (const name of ['가사 고치기', '편집기로']) expect(named(name)).toBeUndefined()
    expect(frame().props.title).toBe('가사 넣기')
  })
  it('처리가 실패한 직후 만들기를 눌러 아직 옛 처리 결과가 보여도 정렬 실패로 보지 않는다', async () => {
    const failed = prepare({ status: 'failed', error: '분리 실패' })
    current = { ...unmade, has_lyrics: true, status: READY, last_job: failed }; job = failed; await openModal()
    await (lyrics().props.onMake as () => Promise<void>)(); await settle()
    expect(findElement(modal!.tree, (item) => item.type === SongJobProgress)).toBeDefined()
    expect(named('가사 고치기')).toBeUndefined()
  })
  it('편집기에도 정렬 실패를 넘기지 않는다', async () => {
    const failed = prepare({ status: 'failed', detail: alignmentIssues({ reason: 'failure', message: '정렬 실패', suggestions: [], failed_blocks: [1] }) })
    await openContainer({ ...unmade, last_job: failed }, failed)
    expect(screen().props.alignmentFailure).toBeNull()
  })
})

async function openContainer(song: Song, value: JobSnapshot | null, firstMakes?: Set<string>): Promise<void> {
  hold(song, value)
  parent = new HookHarness(() => EditorContainer({ api: {} as Api, id: song.id, visible: true, firstMakes, onBack: () => {}, onPrepare: () => {} })); await parent.flush()
  content = new HookHarness(() => { const child = findElement(parent!.tree, (item) => typeof item.type === 'function' && item.props.song === current)!; return (child.type as (value: Record<string, unknown>) => ReactNode)(child.props) }); await content.flush()
}
function hold(song: Song, value: JobSnapshot | null): void {
  current = song
  shared.session = { song, pending: false, jobId: value?.id ?? null, jobKind: value?.kind ?? null, job: events(value), snapshot: value, error: null, variants: [], setSong: () => {}, refresh: async () => song, update: async () => song, start: async (kind: string) => { calls.push(kind); return true }, cancel: async () => {}, startProxy: async () => true }
}
async function pass(song: Song, value: JobSnapshot | null): Promise<void> { hold(song, value); parent!.rerender(); await parent!.flush(); content!.rerender(); await content!.flush() }
const make = () => findElement(content!.tree, (item) => item.type === MakeModal)
const screen = () => need(content!.tree, (item) => item.type === EditorScreen)

it('함정 a: 처리가 끝나거나 실패해도 만들기 창은 첫 만들기로 열려 있다', async () => {
  for (const status of ['done', 'failed', 'cancelled'] as const) {
    await openContainer(unmade, null)
    await (make()!.props.onProcess as () => Promise<boolean>)(); expect(calls.at(-1)).toBe('prepare')
    await pass(active('prepare'), prepare())
    const ended = prepare({ status })
    await pass({ ...unmade, status: status === 'done' ? READY : NONE, sound_only: true, last_job: ended }, ended)
    expect(make()?.props.first, status).toBe(true)
    ;(make()!.props.onClose as () => void)(); await content!.flush()
    ;(screen().props.onOpenMake as () => void)(); await content!.flush()
    expect(make()?.props.first, status).toBe(true)
    content!.unmount(); parent!.unmount()
  }
  content = parent = undefined
})

it.each(['열 때 이미 돌던', '열고 나서 시작한'])('함정 b: %s 처리가 같은 id로 만들기가 되어 끝나면 창을 닫는다', async (when) => {
  if (when === '열 때 이미 돌던') await openContainer(active('prepare'), prepare())
  else { await openContainer(unmade, null); await pass(active('prepare'), prepare()) }
  await pass(active('make'), prepare({ kind: 'make', stage: 'align' }))
  expect(make()).toBeDefined()
  const done = prepare({ kind: 'make', status: 'done' })
  await pass({ ...unmade, status: READY, last_job: done }, done)
  expect(make()).toBeUndefined()
})

it('함정 b: 만들기 창도 같은 id가 만들기로 끝난 실패를 놓치지 않는다', async () => {
  current = active('prepare', { ...unmade, has_lyrics: true }); job = prepare()
  props = { onMake: async () => { current = active('make', { ...unmade, has_lyrics: true, status: READY }); job = prepare({ kind: 'make', stage: 'align' }); return true } }
  await openModal()
  await (lyrics().props.onMake as () => Promise<void>)(); modal!.rerender(); await settle()
  expect(findElement(modal!.tree, (item) => item.type === SongJobProgress)).toBeDefined()
  const failed = prepare({ kind: 'make', status: 'failed', error: '정렬 실패', detail: alignmentIssues({ reason: 'failure', message: '정렬 실패', suggestions: [], failed_blocks: [1] }) })
  await change({ ...unmade, has_lyrics: true, status: READY, last_job: failed }, failed)
  expect(named('가사 고치기')).toBeDefined()
})

it('함정 e: 처리가 끝나도 만들기 창이 열려 있으면 미리보기 영상을 시작하지 않고, 닫으면 시작한다', async () => {
  const onStartProxy = vi.fn(async () => true)
  const done = prepare({ status: 'done' })
  let song: Song = active('prepare', { ...unmade, source: songSource({ video: true }) }); let makeOpen = true
  const hook = new HookHarness(() => { useAutoProxy(song, { visible: true, busy: song.job !== null, makeOpen, onStartProxy }); return null }); await hook.flush()
  song = { ...song, job: null, status: READY, sound_only: true, last_job: done }; hook.rerender(); await hook.flush()
  expect(onStartProxy).not.toHaveBeenCalled()
  makeOpen = false; hook.rerender(); await hook.flush()
  expect(onStartProxy).toHaveBeenCalledOnce()
  hook.unmount()
  await openContainer(song, done); expect(make()).toBeDefined(); expect(screen().props.makeOpen).toBe(true)
})

it('처리 중에 떠나면 곡 처리라고 묻는다', async () => {
  await openContainer(active('prepare'), prepare())
  const guard = need(content!.tree, (item) => item.type === RunningMakeGuard)
  expect(guard.props).toMatchObject({ job: 'sound', label: '곡 처리' })
  const guards = createLeaveGuards()
  const shown = new HookHarness(() => RunningMakeGuard({ job: 'sound', label: '곡 처리', registerLeaveGuard: guards.register, onCancel: () => {} })); await shown.flush()
  void guards.confirm(); await shown.flush(); await shown.flush()
  expect(need(shown.tree, (item) => item.type === Modal).props).toMatchObject({ open: true, title: '곡 처리 진행 중' })
  shown.unmount()
})

describe('다시 만들기', () => {
  const made: Song = { ...unmade, has_lyrics: true, status: { ...READY, alignment: 'ready' }, last_job: snapshot({ id: 'old', kind: 'make', status: 'done' }) }
  it('고른 항목으로 창을 연다', async () => {
    await openContainer(made, null)
    for (const target of ['lyrics', 'sound']) {
      ;(screen().props.onOpenMake as (value: string) => void)(target); await content!.flush()
      expect(make()?.props).toMatchObject({ first: false, remake: target })
      ;(make()!.props.onClose as () => void)(); await content!.flush()
    }
  })
  it('「보컬 분리」는 가사가 있으면 가사 모델도 있어야 만들 수 있다', async () => {
    current = { ...made, status: { ...made.status, separation: 'stale' } }; props = { first: false, models: [MODELS[0]] }
    await openModal(); expect(named('만들기')?.props.disabled).toBe(true)
    current = { ...current, has_lyrics: false }; modal!.rerender(); await settle(); expect(named('만들기')?.props.disabled).toBe(false)
    expect(named('만들기')?.type).toBe(ReasonButton)
  })
  it('「가사 정렬」은 만들기 전에는 아무것도 보내지 않고, 만들면 정렬까지만 요청하며, 취소되면 가사 화면으로 돌아온다', async () => {
    current = made; props = { first: false, remake: 'lyrics' }
    await openModal(); await draft(); expect(calls).toEqual([])
    expect(findElement(modal!.tree, (item) => item.type === SoundStatus)).toBeUndefined()
    await (lyrics().props.onMake as () => Promise<void>)(); await settle(); expect(calls).toEqual(['make'])
    await change({ ...made, job: { job_id: 'new', kind: 'make', status: 'running' } }, snapshot({ id: 'new', kind: 'make', status: 'running' }))
    const cancelled = snapshot({ id: 'new', kind: 'make', status: 'cancelled' })
    await change({ ...made, last_job: cancelled }, cancelled)
    expect(frame().props.title).toBe('가사 넣기')
  })
})
