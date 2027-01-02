import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api, JobSnapshot, Model, Song } from '@/lib/api'
import type { PullPhase } from '@/features/onboarding/pullPhase'
import { modelOf, snapshot, songOf } from './fixtures'
import { findElement, HookHarness, type Element } from './hookHarness'

const shared = vi.hoisted(() => ({ session: {} as Record<string, unknown>, models: [] as unknown[], phase: { kind: 'running', progress: 0.62 } as { kind: string }, resume: vi.fn() }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: shared.models, pullJobs: {}, setPullJob: () => {}, forgetPullJob: () => {}, refresh: async () => 'ok' }) }))
vi.mock('@/hooks/useJobs', () => ({ useJobs: () => ({}), useJobRestart: () => () => {} }))
vi.mock('@/features/songs/useSongController', () => ({ useSongController: () => shared.session }))
vi.mock('@/components/runningCloseToast', () => ({ useRunningCloseToast: () => vi.fn() }))
vi.mock('@/features/onboarding/useModelPulls', () => ({
  useFfmpegPull: () => ({ waiting: false, installed: null }),
  useAlignerPull: () => ({ waitable: ['waiting', 'running', 'done'].includes(shared.phase.kind), phase: shared.phase, resume: shared.resume })
}))
import { EditorContainer } from '@/features/editor/EditorContainer'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { MakeFooter } from '@/features/editor/MakeFooter'
import { MakeModal } from '@/features/editor/MakeModal'
import { SoundStatus } from '@/features/editor/SoundStatus'
import type { EditorWork } from '@/features/editor/unsavedWork'
import { useAlignStart } from '@/features/editor/useAlignStart'
import type { AlignWait } from '@/features/editor/useAlignWait'
import { alignWaits } from '@/features/onboarding/alignWaits'
import { AlignWaitLine } from '@/features/onboarding/AlignWaitLine'
import { LyricsEditor } from '@/features/songs/LyricsEditor'
import { SongJobProgress } from '@/features/songs/SongJobProgress'

const READY = { separation: 'ready', notes: 'ready', alignment: 'none' } as const
const NEEDED = '필요한 모델을 환경 설정에서 받아 주세요.'
const separator = modelOf({ purpose: 'vocal-separation' })
const whisper = (installed: boolean): Model => modelOf({ id: 'whisper-large-v3', arch: 'whisper', purpose: 'alignment', installed })
const prepared = snapshot({ id: 'sound', kind: 'prepare', status: 'done' })
const unmade = songOf()
const preparing = snapshot({ id: 'prepare', kind: 'prepare', status: 'running' })
const processed = songOf({ status: READY, sound_only: true, last_job: prepared })
const made = songOf({ status: { ...READY, alignment: 'ready' }, has_lyrics: true, last_job: snapshot({ id: 'old', status: 'done' }) })
const idleWork = (edits: object = {}) => ({ edits: { dirty: false, pending: false, ...edits }, screen: { opacity: { typing: false }, pending: false, saving: false }, titles: { typing: false, pending: false }, inputs: { drafted: false } }) as unknown as EditorWork

let song: Song
let job: JobSnapshot | null
let started: string[]
let refuse: boolean
let onUpdate: () => Promise<void>
let visible: boolean
let work: EditorWork
let views: HookHarness[]
let container: HookHarness; let content: HookHarness; let starter: HookHarness; let modal: HookHarness | undefined

beforeEach(() => { alignWaits.clear(); started = []; refuse = false; onUpdate = async () => {}; visible = true; work = idleWork(); job = null; views = []; modal = undefined; shared.resume.mockReset(); phase({ kind: 'running', progress: 0.62 }) })
afterEach(() => { leave(); alignWaits.clear() })

function phase(next: PullPhase): void { shared.phase = next; shared.models = [separator, whisper(next.kind === 'done')] }
function leave(): void { modal?.unmount(); modal = undefined; for (const view of views.splice(0).reverse()) view.unmount() }
function put(next: Song, snapshotNow: JobSnapshot | null = job): void { song = next; job = snapshotNow }
const session = () => ({
  song, current: () => song, pending: false, jobId: job?.id ?? null, jobKind: job?.kind ?? null, job: { snapshot: job, error: null, lastSequence: 0 }, snapshot: job, error: null, variants: [],
  setSong: (next: Song) => { song = next }, refresh: async () => song, update: async () => { await onUpdate(); return song }, cancel: async () => {}, startProxy: async () => true,
  start: async (kind: 'make' | 'prepare') => {
    started.push(kind)
    if (refuse) return false
    put({ ...song, job: { job_id: kind, kind, status: 'running' } }, snapshot({ id: kind, kind, status: 'running' }))
    shared.session = session(); container.rerender(); await container.flush(); content.rerender()
    return true
  }
})
const api = { getLyricsEditor: async () => ({ text: '', language: 'ko' }), saveLyricsEditor: async () => { put({ ...song, has_lyrics: false }); return song } } as unknown as Api
const screen = () => findElement(content.tree, (item) => item.type === EditorScreen)!
const modalProps = () => findElement(content.tree, (item) => item.type === MakeModal)?.props as unknown as Parameters<typeof MakeModal>[0] | undefined
async function settle(): Promise<void> {
  for (let turn = 0; turn < 6; turn += 1) {
    shared.session = session()
    for (const view of views) { view.rerender(); await view.flush() }
    if (!modalProps()) { modal?.unmount(); modal = undefined } else { modal ??= new HookHarness(() => MakeModal(modalProps()!)); modal.rerender(); await modal.flush() }
  }
}
async function open(next: Song = song, snapshotNow: JobSnapshot | null = null): Promise<void> {
  put(next, snapshotNow); shared.session = session()
  container = new HookHarness(() => EditorContainer({ api, id: song.id, visible, onBack: () => {}, onPrepare: () => {} }))
  content = new HookHarness(() => { const child = findElement(container.tree, (item) => typeof item.type === 'function' && 'session' in item.props)!; return (child.type as (props: unknown) => ReactNode)(child.props) })
  starter = new HookHarness(() => { const props = screen().props; useAlignStart(work, { alignWait: props.alignWait as AlignWait, visible: props.visible as boolean, busy: props.busy as boolean, occupied: Boolean(props.makeOpen || props.exportOpen) }); return null })
  views = [container, content, starter]
  await settle()
}
const inModal = (test: (item: Element) => boolean) => findElement(modal?.tree, test)
const frame = () => inModal((item) => item.type === Modal && ['만들기', '다시 만들기', '가사 넣기'].includes(item.props.title as string))
const footer = () => { const shown = frame()?.props.footer as Element | undefined; return shown && shown.type === MakeFooter ? MakeFooter(shown.props as unknown as Parameters<typeof MakeFooter>[0]) : undefined }
const alert = () => inModal((item) => item.props.role === 'alert')?.props.children
async function submitLyrics(): Promise<boolean> {
  const lyrics = inModal((item) => item.type === LyricsEditor)!.props as unknown as Parameters<typeof LyricsEditor>[0]
  const allowed = await lyrics.beforeSave!(); await settle()
  if (!allowed) return false
  lyrics.onSaved({ ...song, has_lyrics: true, status: { ...song.status, alignment: 'none' } }); await settle()
  await lyrics.onMake(); await settle()
  return true
}
async function press(name: string): Promise<void> { (findElement(footer(), (item) => item.props.children === name)!.props.onClick as () => void)(); await settle() }
async function openMake(target?: string): Promise<void> { (screen().props.onOpenMake as (value?: string) => void)(target); await settle() }
async function closeMake(): Promise<void> { modalProps()!.onClose(); await settle() }
async function finishSound(status: 'done' | 'failed' | 'cancelled' = 'done'): Promise<void> {
  const last = snapshot({ id: 'prepare', kind: 'prepare', status })
  put({ ...song, job: null, last_job: last, ...(status === 'done' ? { status: { ...READY }, sound_only: true } : {}) }, last); await settle()
}
const held = () => (screen().props.alignWait as AlignWait).held
async function pull(next: PullPhase): Promise<void> { phase(next); await settle() }
async function hold(): Promise<void> { await open(processed); expect(await submitLyrics()).toBe(true); expect(held()).toBe(true); expect(modalProps()).toBeUndefined() }

it.each([{ kind: 'waiting' }, { kind: 'running', progress: 0.5 }] as const)('소리가 준비된 곡에서 가사 모델이 $kind이면 「만들기」가 편집기로 보내고, 다 받으면 만들기를 한 번만 시작한다', async (next) => {
  phase(next)
  await hold()
  expect(started).toEqual([])
  await pull({ kind: 'done' })
  expect(started).toEqual(['make']); expect(held()).toBe(false); expect(modalProps()).toBeUndefined()
  put({ ...song, job: null, sound_only: false, last_job: snapshot({ id: 'make', status: 'cancelled' }) }); await settle()
  expect(started).toEqual(['make'])
})

it('소리를 처리하는 중이면 창에서 진행을 보이다가, 준비되면 편집기로 보내고 다 받으면 시작한다', async () => {
  await open({ ...unmade, job: { job_id: 'prepare', kind: 'prepare', status: 'running' }, last_job: preparing }, preparing)
  await submitLyrics()
  expect(modalProps()).toBeDefined(); expect(footer()).toBeUndefined()
  expect(inModal((item) => item.type === SongJobProgress)).toBeDefined()
  expect(inModal((item) => item.type === AlignWaitLine)?.props.phase).toEqual({ kind: 'running', progress: 0.62 })
  await pull({ kind: 'done' })
  expect(started).not.toContain('make')
  await finishSound()
  expect(modalProps()).toBeUndefined(); expect(started.filter((kind) => kind === 'make')).toHaveLength(1)
})

it.each(['failed', 'cancelled'] as const)('기다리던 소리 처리가 %s로 끝나면 기다림을 끝내고 가사 화면으로 돌아온다', async (status) => {
  await open({ ...unmade, job: { job_id: 'prepare', kind: 'prepare', status: 'running' }, last_job: preparing })
  await submitLyrics(); await finishSound(status)
  expect(held()).toBe(false); expect(frame()?.props.title).toBe('가사 넣기'); expect(inModal((item) => item.type === SoundStatus)?.props.state).toMatchObject({ phase: status })
  await closeMake(); await pull({ kind: 'done' })
  expect(started).not.toContain('make')
})

it('소리 처리가 멈춰 있으면 「만들기」가 처리부터 다시 시작하고, 시작하지 못하면 기다리지 않는다', async () => {
  await open({ ...unmade, last_job: snapshot({ kind: 'prepare', status: 'failed' }) })
  refuse = true; await submitLyrics()
  expect(started).toEqual(['prepare']); expect(held()).toBe(false); expect(frame()?.props.title).toBe('가사 넣기')
  refuse = false; await submitLyrics()
  expect(started).toEqual(['prepare', 'prepare']); expect(held()).toBe(true); expect(inModal((item) => item.type === SongJobProgress)).toBeDefined()
})

describe('받기가 끝나지 않으면', () => {
  it('실패해도 기다림이 남고, 이어 받아 끝나면 시작한다', async () => {
    await hold()
    await pull({ kind: 'failed', message: '끊김' })
    expect(held()).toBe(true); expect(started).toEqual([])
    ;(screen().props.alignWait as AlignWait).resume(); expect(shared.resume).toHaveBeenCalledOnce()
    await pull({ kind: 'running', progress: 0.7 }); await pull({ kind: 'done' })
    expect(started).toEqual(['make'])
  })
  it('사용자가 취소하면 기다림이 끝나고, 나중에 받아도 저절로 시작하지 않는다', async () => {
    await hold(); alignWaits.clear(); await pull({ kind: 'idle' })
    expect(held()).toBe(false)
    await pull({ kind: 'done' }); expect(started).toEqual([])
  })
})

describe('기다리는 동안 바꾸면', () => {
  it('가사를 지우면 기다림이 끝난다', async () => {
    await hold(); put({ ...song, has_lyrics: false }); await settle()
    expect(held()).toBe(false)
    put({ ...song, has_lyrics: true }); await pull({ kind: 'done' }); expect(started).toEqual([])
  })
  it('만들기 창이 열려 있으면 시작하지 않고, 가사를 고쳐 다시 눌러도 한 번만 시작한다', async () => {
    await hold(); await openMake(); await submitLyrics()
    expect(held()).toBe(true)
    await openMake(); await pull({ kind: 'done' }); expect(started).toEqual([])
    await closeMake(); expect(started).toEqual(['make'])
  })
  it('다 받은 뒤 창에서 직접 만들면 저절로 또 시작하지 않는다', async () => {
    await hold(); await openMake(); await pull({ kind: 'done' }); await submitLyrics()
    expect(started).toEqual(['make']); expect(held()).toBe(false)
    await closeMake(); put({ ...song, job: null }); await settle(); expect(started).toEqual(['make'])
  })
  it('편집기의 가사 편집에서 「저장하고 정렬」해도 오류 없이 기다린다', async () => {
    await open({ ...made, status: { ...READY } })
    expect(await (screen().props.onMake as () => Promise<unknown>)()).toBe('held'); await settle()
    expect(held()).toBe(true); expect(started).toEqual([])
    await pull({ kind: 'done' }); expect(started).toEqual(['make'])
  })
  it.each([['성공', prepared], ['실패', snapshot({ id: 'sound', kind: 'prepare', status: 'failed' })]])('분리 모델을 바꿔 「다음」을 눌러도 기다림이 남고, 새 소리 처리가 끝난 뒤 시작한다(지난 처리: %s)', async (_, last) => {
    await open({ ...processed, last_job: last }); await submitLyrics(); await openMake()
    onUpdate = async () => {
      put({ ...song, status: { separation: 'stale', notes: 'stale', alignment: 'none' } }); shared.session = session()
      container.rerender(); await container.flush(); content.rerender(); await content.flush()
      expect(held()).toBe(true)
    }
    if (frame()?.props.title === '가사 넣기') await press('이전')
    await press('다음')
    expect(started).toEqual(['prepare']); expect(held()).toBe(true)
    await finishSound(); await closeMake(); await pull({ kind: 'done' }); expect(started).toEqual(['prepare', 'make'])
  })
  it.each(['failed', 'cancelled'] as const)('바꾼 모델의 소리 처리가 %s로 끝나면 기다림을 끝낸다', async (status) => {
    await hold(); await openMake()
    onUpdate = async () => { put({ ...song, status: { separation: 'stale', notes: 'stale', alignment: 'none' } }) }
    if (frame()?.props.title === '가사 넣기') await press('이전')
    await press('다음'); await finishSound(status); expect(held()).toBe(false)
  })
  it.each([['저장하지 않은 편집', { dirty: true }], ['저장 중', { pending: true }]])('%s이 있으면 기다리다가 풀리면 시작한다', async (_, edits) => {
    await hold(); work = idleWork(edits); await pull({ kind: 'done' }); expect(started).toEqual([])
    work = idleWork(); await settle(); expect(started).toEqual(['make'])
  })
  it('내보내는 중이면 끝난 뒤 시작한다', async () => {
    await hold(); put({ ...song, job: { job_id: 'e', kind: 'export', status: 'running' } }); await pull({ kind: 'done' }); expect(started).toEqual([])
    put({ ...song, job: null }); await settle(); expect(started).toEqual(['make'])
  })
  it('시작하지 못해도 되풀이하지 않는다', async () => {
    await hold(); refuse = true; await pull({ kind: 'done' }); await settle()
    expect(started).toEqual(['make']); expect(held()).toBe(false)
  })
})

describe('편집기를 나가면', () => {
  it('멈추고, 그 곡을 다시 열면 만들기 창 없이 이어진다', async () => {
    await hold(); const kept = song
    leave(); phase({ kind: 'done' }); expect(started).toEqual([])
    await open(songOf({ ...processed, id: 'other', has_lyrics: true })); expect(held()).toBe(false)
    if (modalProps()) await closeMake()
    expect(started).toEqual([])
    leave(); phase({ kind: 'running', progress: 0.9 })
    await open(kept); expect(held()).toBe(true); expect(modalProps()).toBeUndefined()
    await pull({ kind: 'done' }); expect(started).toEqual(['make'])
  })
  it('소리 처리 중에 다시 열면 창에서 진행을 이어 보이고, 처리가 사라졌으면 가사 화면을 보이되 기다림은 남긴다', async () => {
    const busy: Song = { ...unmade, has_lyrics: true, job: { job_id: 'prepare', kind: 'prepare', status: 'running' }, last_job: preparing }
    alignWaits.hold(song.id); await open(busy)
    expect(footer()).toBeUndefined(); expect(inModal((item) => item.type === SongJobProgress)).toBeDefined()
    leave(); await open({ ...busy, job: null })
    expect(held()).toBe(true); expect(inModal((item) => item.type === SongJobProgress)).toBeUndefined()
    await closeMake(); await pull({ kind: 'done' }); expect(started).toEqual(['make'])
  })
  it('화면이 가려져 있으면 시작하지 않는다', async () => {
    await hold(); visible = false; await pull({ kind: 'done' }); expect(started).toEqual([])
    visible = true; await settle(); expect(started).toEqual(['make'])
  })
})

describe('받고 있지 않으면', () => {
  beforeEach(() => phase({ kind: 'idle' }))
  it('가사 화면은 지금처럼 환경 설정을 안내한다', async () => {
    await open(processed); expect(await submitLyrics()).toBe(false)
    expect(JSON.stringify(alert())).toContain(NEEDED); expect(held()).toBe(false); expect(started).toEqual([])
  })
  it('「다시 만들기」의 보컬 분리는 지금처럼 만들 수 없다', async () => {
    await open({ ...made, status: { separation: 'stale', notes: 'stale', alignment: 'stale' } }); await openMake('sound')
    expect(findElement(footer(), (item) => item.props.children === '만들기')?.props.disabled).toBe(true)
  })
})

it('「다시 만들기」의 보컬 분리도 소리를 먼저 처리하고, 실패하면 이유를 보인다', async () => {
  await open({ ...made, status: { separation: 'stale', notes: 'stale', alignment: 'stale' } }); await openMake('sound'); await press('만들기')
  expect(started).toEqual(['prepare']); expect(held()).toBe(true); expect(footer()).toBeUndefined()
  await finishSound('failed')
  expect(frame()?.props.title).toBe('다시 만들기'); expect(inModal((item) => item.type === SoundStatus)?.props.state).toMatchObject({ phase: 'failed' })
  await press('만들기'); await finishSound()
  expect(modalProps()).toBeUndefined(); expect(held()).toBe(true)
  await pull({ kind: 'done' }); expect(started).toEqual(['prepare', 'prepare', 'make'])
})

describe('기다림 줄', () => {
  const line = (next: PullPhase, unsaved = false, onResume = () => {}) => AlignWaitLine({ phase: next, unsaved, onResume })
  const text = (node: ReactNode) => JSON.stringify(node)
  it('받는 중에는 진행을, 실패·멈춤에는 이유와 「이어 받기」를, 다 받은 뒤에는 기다리는 이유를 보인다', () => {
    const progress = { kind: 'running', progress: 0.62 } as const
    expect(text(line(progress))).toContain(' 받는 중'); expect(findElement(line(progress), (item) => item.props.phase === progress)).toBeDefined()
    for (const [next, message] of [[{ kind: 'failed', message: '끊김' }, '가사 맞추기 모델: 끊김'], [{ kind: 'idle' }, '가사 맞추기 모델 받기가 멈췄습니다.']] as const) {
      const resume = vi.fn(); const shown = line(next, false, resume)
      expect(findElement(shown, (item) => item.props.role === 'alert')?.props.children).toBe(message)
      ;(findElement(shown, (item) => item.props.children === '이어 받기')!.props.onClick as () => void)(); expect(resume).toHaveBeenCalledOnce()
    }
    expect(text(line({ kind: 'done' }, true))).toContain('저장하지 않은 편집')
  })
})
