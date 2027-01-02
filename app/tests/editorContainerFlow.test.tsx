import { afterEach, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import type { AlignmentIssues, Api, Song } from '@/lib/api'
import { findElement, HookHarness } from './hookHarness'

const shared = vi.hoisted(() => ({ session: {} as Record<string, unknown>, ffmpeg: { waiting: false, installed: null as { id: string; at: string } | null } }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: [], pullJobs: {}, setPullJob: () => {}, forgetPullJob: () => {}, refresh: async () => 'ok' }) }))
vi.mock('@/hooks/useJobs', () => ({ useJobs: () => ({}), useJobRestart: () => () => {} }))
vi.mock('@/features/songs/useSongController', () => ({ useSongController: () => shared.session }))
vi.mock('@/features/onboarding/useModelPulls', () => ({ useFfmpegPull: () => shared.ffmpeg, useAlignerPull: () => ({ waitable: false, phase: { kind: 'done' }, resume: () => {} }) }))
import { EditorContainer } from '@/features/editor/EditorContainer'
import { MakeModal } from '@/features/editor/MakeModal'
import { RunningMakeGuard } from '@/features/editor/RunningMakeGuard'
import { createLeaveGuards } from '@/features/editor/leaveGuards'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { AlignmentHelpModal } from '@/features/songs/AlignmentHelp'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { alignmentIssues, snapshot, songOf, songSource } from './fixtures'
import { Modal } from '@thewrong/ui'

const song: Song = songOf({ id: 'song', title: '곡', unreadable: false, status: { separation: 'ready', notes: 'none', alignment: 'none' }, has_lyrics: false, job: { job_id: 'j1', kind: 'make', status: 'running' }, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null })
let parent: HookHarness | undefined; let content: HookHarness | undefined
afterEach(() => { content?.unmount(); parent?.unmount(); content = undefined; parent = undefined })
it('첫 만들기 도중 목록에서 다시 열면 분리가 끝났어도 만들기 창을 첫 만들기로 다시 띄운다', async () => {
  const firstMakes = new Set([song.id])
  shared.session = { song, pending: false, jobId: 'j1', jobKind: 'make', job: { snapshot: null, error: null, lastSequence: 0 }, snapshot: null, error: null, variants: [], setSong: () => {}, refresh: async () => song, update: async () => song, start: async () => true, cancel: async () => {}, startProxy: async () => true }
  parent = new HookHarness(() => EditorContainer({ api: {} as Api, id: song.id, visible: true, firstMakes, onBack: () => {}, onPrepare: () => {} }))
  await parent.flush()
  content = new HookHarness(() => { const child = findElement(parent!.tree, (item) => typeof item.type === 'function' && item.props.song === song)!; return (child.type as (props: Record<string, unknown>) => ReactNode)(child.props) }); await content.flush()
  const modal = findElement(content.tree, (item) => item.type === MakeModal)!
  expect(modal.props.first).toBe(true)
  ;(modal.props.onFinished as (attention: boolean) => void)(true); await content.flush()
  expect(findElement(content.tree, (item) => item.type === MakeModal)).toBeUndefined()
  expect(findElement(content.tree, (item) => item.type === EditorScreen)?.props.focusLyricsToken).toBe(1)
  expect(firstMakes.has(song.id)).toBe(true)
  content.unmount(); content = undefined
  expect(firstMakes.has(song.id)).toBe(false)
})

it('다시 만들기 실패로 분리와 음표가 없어지면 열린 창을 첫 만들기로 바꾸되 닫을 수 있고, 내려가면 다시 열 때 만들기 창을 띄우도록 적어 둔다', async () => {
  let current: Song = { ...song, job: null, status: { separation: 'ready', notes: 'ready', alignment: 'none' } }
  shared.session = { song: current, pending: false, jobId: null, jobKind: null, job: { snapshot: null, error: null, lastSequence: 0 }, snapshot: null, error: null, variants: [], setSong: () => {}, refresh: async () => current, update: async () => current, start: async () => true, cancel: async () => {}, startProxy: async () => true }
  const firstMakes = new Set<string>()
  parent = new HookHarness(() => EditorContainer({ api: {} as Api, id: current.id, visible: true, firstMakes, onBack: () => {}, onPrepare: () => {} })); await parent.flush()
  content = new HookHarness(() => { const child = findElement(parent!.tree, (item) => typeof item.type === 'function' && item.props.song === current)!; return (child.type as (props: Record<string, unknown>) => ReactNode)(child.props) }); await content.flush()
  ;(findElement(content.tree, (item) => item.type === EditorScreen)!.props.onOpenMake as () => void)(); await content.flush()
  expect(findElement(content.tree, (item) => item.type === MakeModal)?.props.first).toBe(false)
  current = { ...current, status: { separation: 'none', notes: 'none', alignment: 'none' }, last_job: snapshot({ id: 'failed', status: 'failed', error: '분리 실패' }) }
  shared.session.song = current; parent.rerender(); await parent.flush(); content.rerender(); await content.flush()
  const make = findElement(content.tree, (item) => item.type === MakeModal)!
  expect(make.props.first).toBe(true)
  const modalHarness = new HookHarness(() => MakeModal(make.props as unknown as Parameters<typeof MakeModal>[0])); await modalHarness.flush()
  try {
    const dialog = findElement(modalHarness.tree, (item) => item.type === Modal && item.props.title === '만들기')!
    expect(dialog.props.dismissible).toBe(true)
    ;(dialog.props.onClose as () => void)(); await modalHarness.flush(); await content.flush()
    expect(findElement(content.tree, (item) => item.type === MakeModal)).toBeUndefined()
    expect(findElement(content.tree, (item) => item.type === EditorScreen)).toBeDefined()
  } finally { modalHarness.unmount() }
  content.unmount(); content = undefined
  expect(firstMakes.has(current.id)).toBe(true)
})

it.each(['success', 'partial', 'alignment-failed', 'separation-failed'] as const)('목록에 있는 동안 첫 만들기가 끝난 뒤 %s 상태로 다시 연다', async (outcome) => {
  const detail = alignmentIssues({ reason: 'failure', message: '정렬 실패', suggestions: [], failed_blocks: [1] })
  const last = snapshot({ id: 'finished', kind: 'make', status: outcome.endsWith('failed') ? 'failed' : 'done', detail: outcome === 'alignment-failed' ? detail : null, error: outcome === 'separation-failed' ? '분리 실패' : null })
  const current: Song = { ...song, job: null, has_lyrics: outcome === 'partial' || outcome === 'alignment-failed', status: outcome === 'separation-failed' ? { separation: 'none', notes: 'none', alignment: 'none' } : { separation: 'ready', notes: 'ready', alignment: outcome === 'alignment-failed' ? 'none' : 'ready' }, last_job: last, alignment_issues: outcome === 'partial' ? alignmentIssues({ ...detail, reason: 'partial' }) : null }
  const firstMakes = new Set([current.id])
  shared.session = { song: current, pending: false, jobId: null, jobKind: null, job: { snapshot: last, error: null, lastSequence: 0 }, snapshot: last, error: null, variants: [], setSong: () => {}, refresh: async () => current, update: async () => current, start: async () => true, cancel: async () => {}, startProxy: async () => true }
  parent = new HookHarness(() => EditorContainer({ api: {} as Api, id: current.id, visible: true, firstMakes, onBack: () => {}, onPrepare: () => {} })); await parent.flush()
  content = new HookHarness(() => { const child = findElement(parent!.tree, (item) => typeof item.type === 'function' && item.props.song === current)!; return (child.type as (props: Record<string, unknown>) => ReactNode)(child.props) }); await content.flush()
  const modal = findElement(content.tree, (item) => item.type === MakeModal)
  const editor = findElement(content.tree, (item) => item.type === EditorScreen)!
  content.unmount(); content = undefined
  if (outcome === 'separation-failed') { expect(modal?.props.first).toBe(true); expect(firstMakes.has(current.id)).toBe(true) }
  else {
    expect(modal).toBeUndefined(); expect(firstMakes.has(current.id)).toBe(false)
    expect(editor.props.focusLyricsToken).toBe(outcome === 'success' ? 0 : 1)
    if (outcome === 'alignment-failed') expect(editor.props.alignmentFailure).toEqual(detail)
  }
})

it('다시 만들기를 열 때 편집기 재생 위치·곡 길이를 맛보기에 넘기고 맛보기 시작 때 편집기 믹서를 멈춘다', async () => {
  const current: Song = { ...song, job: null, status: { separation: 'ready', notes: 'ready', alignment: 'none' } }
  shared.session = { song: current, pending: false, jobId: null, jobKind: null, job: { snapshot: null, error: null, lastSequence: 0 }, snapshot: null, error: null, variants: [], setSong: () => {}, refresh: async () => current, update: async () => current, start: async () => true, cancel: async () => {}, startProxy: async () => true }
  parent = new HookHarness(() => EditorContainer({ api: {} as Api, id: current.id, visible: true, onBack: () => {}, onPrepare: () => {} })); await parent.flush()
  content = new HookHarness(() => { const child = findElement(parent!.tree, (item) => typeof item.type === 'function' && item.props.song === current)!; return (child.type as (props: Record<string, unknown>) => ReactNode)(child.props) }); await content.flush()
  const pause = vi.fn()
  const screen = findElement(content.tree, (item) => item.type === EditorScreen)!
  ;(screen.props.registerTasteBridge as (bridge: object) => () => void)({ position: 42.5, duration: 200, pause })
  ;(screen.props.onOpenMake as () => void)(); await content.flush()
  const modal = findElement(content.tree, (item) => item.type === MakeModal)!
  expect(modal.props.playhead).toEqual({ position: 42.5, duration: 200 })
  ;(modal.props.onBeforeTaste as () => void)()
  expect(pause).toHaveBeenCalledOnce()
})

function session(current: Song, last: ReturnType<typeof snapshot> | null) {
  return { song: current, current: () => current, pending: false, jobId: last?.id ?? null, jobKind: last ? 'make' : null, job: { snapshot: last, error: null, lastSequence: 0 }, snapshot: last, error: null, variants: [], setSong: () => {}, refresh: async () => current, update: async () => current, start: async () => true, cancel: async () => {}, startProxy: async () => true }
}
async function mountContent(current: () => Song, firstMakes?: Set<string>, extra: Partial<Parameters<typeof EditorContainer>[0]> = {}) {
  parent = new HookHarness(() => EditorContainer({ api: {} as Api, id: current().id, visible: true, firstMakes, onBack: () => {}, onPrepare: () => {}, ...extra })); await parent.flush()
  content = new HookHarness(() => { const child = findElement(parent!.tree, (item) => typeof item.type === 'function' && item.props.song === current())!; return (child.type as (props: Record<string, unknown>) => ReactNode)(child.props) }); await content.flush()
}
async function update(): Promise<void> { parent!.rerender(); await parent!.flush(); content!.rerender(); await content!.flush() }

it.each<[string, AlignmentIssues | null, number]>([
  ['가사 확인이 필요 없으면', null, 0],
  ['정렬 못 한 블록이 남으면 가사로 안내하며', alignmentIssues({ kind: 'alignment' as const, reason: 'partial', message: '', suggestions: [], failed_blocks: [2], suspects: [], log_path: null }), 1]
])('첫 만들기가 done으로 끝나고 곡 상세가 그 결과를 받으면 %s 만들기 창을 닫고 첫 만들기를 끝낸다', async (_, issues, focus) => {
  let current: Song = { ...song, job: null, status: { separation: 'none', notes: 'none', alignment: 'none' } }
  const firstMakes = new Set<string>()
  shared.session = session(current, null)
  await mountContent(() => current, firstMakes)
  const modal = () => findElement(content!.tree, (item) => item.type === MakeModal)
  expect(modal()?.props.first).toBe(true)
  await (modal()!.props.onMake as () => Promise<boolean>)()
  const done = snapshot({ id: 'made', kind: 'make', status: 'done' })
  current = { ...current, job: { job_id: 'made', kind: 'make', status: 'running' } }
  shared.session = session(current, done); await update()
  expect(modal()).toBeDefined()
  current = { ...current, job: null, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, last_job: done, alignment_issues: issues }
  shared.session = session(current, done); await update()
  expect(modal()).toBeUndefined()
  expect(findElement(content!.tree, (item) => item.type === EditorScreen)?.props.focusLyricsToken).toBe(focus)
  content!.unmount(); content = undefined
  expect(firstMakes.has(current.id)).toBe(false)
})

it('만들기 창을 열 때 이미 끝나 있던 만들기 작업은 새 완료로 보지 않는다(편집기에서 다시 만든 뒤 여는 경우 포함)', async () => {
  const done = snapshot({ id: 'before', kind: 'make', status: 'done' })
  let current: Song = { ...song, job: null, status: { separation: 'ready', notes: 'ready', alignment: 'ready' } }
  shared.session = session(current, null)
  await mountContent(() => current)
  current = { ...current, last_job: done }
  shared.session = session(current, done); await update()
  ;(findElement(content!.tree, (item) => item.type === EditorScreen)!.props.onOpenMake as () => void)(); await content!.flush()
  expect(findElement(content!.tree, (item) => item.type === MakeModal)).toBeDefined()
})

it('만들기가 done인데 곡 상세가 분리·음표가 없다고 와도 창을 닫고, 같은 작업으로는 한 번만 끝낸다', async () => {
  const done = snapshot({ id: 'made', kind: 'make', status: 'done' })
  const issues = alignmentIssues({ reason: 'partial', message: '', suggestions: [], failed_blocks: [2] })
  let current: Song = { ...song, job: null, status: { separation: 'none', notes: 'none', alignment: 'none' } }
  shared.session = session(current, null)
  await mountContent(() => current)
  current = songOf({ ...current, last_job: done, alignment_issues: issues })
  shared.session = session(current, done); await update(); await update()
  expect(findElement(content!.tree, (item) => item.type === MakeModal)).toBeUndefined()
  expect(findElement(content!.tree, (item) => item.type === EditorScreen)?.props.focusLyricsToken).toBe(1)
})

it('아직 만들지 않은 곡을 열면 만들기 창이 첫 만들기로 뜨지만 닫을 수 있고, 닫으면 편집기가 남으며 편집기의 만들기로 다시 연다', async () => {
  const current: Song = { ...song, job: null, status: { separation: 'none', notes: 'none', alignment: 'none' } }
  shared.session = session(current, null)
  await mountContent(() => current)
  const modal = () => findElement(content!.tree, (item) => item.type === MakeModal)
  const editor = () => findElement(content!.tree, (item) => item.type === EditorScreen)!
  expect(modal()?.props.first).toBe(true)
  expect(editor().props.makeOpen).toBe(true)
  ;(modal()!.props.onClose as () => void)(); await content!.flush()
  expect(modal()).toBeUndefined()
  expect(editor().props.makeOpen).toBe(false)
  ;(editor().props.onOpenMake as () => void)(); await content!.flush()
  expect(modal()?.props.first).toBe(true)
})

it('만들기가 도는 중에 만들기 창을 닫으면 편집기 위쪽에 진행 상황을 넘긴다', async () => {
  const running = snapshot({ id: 'j1', kind: 'make', status: 'running' })
  const current: Song = { ...song, status: { separation: 'none', notes: 'none', alignment: 'none' } }
  shared.session = session(current, running)
  await mountContent(() => current)
  ;(findElement(content!.tree, (item) => item.type === MakeModal)!.props.onClose as () => void)(); await content!.flush()
  expect(findElement(content!.tree, (item) => item.type === MakeModal)).toBeUndefined()
  const progress = findElement(content!.tree, (item) => item.type === EditorScreen)!.props.jobProgress as ReactElement<{ fallback: unknown }>
  expect(progress.type).toBe(SongJobProgress)
  expect(progress.props.fallback).toBe(running)
})

it('만들기가 도는 중이면 만들기 창을 닫아도 떠나기 확인 체인이 진행 중 안내를 맨 먼저 묻고 취소는 그 작업 id로 보내며, 작업이 끝나면(곡 상세보다 작업 스트림이 먼저 알려도) 묻지 않는다', async () => {
  const running = snapshot({ id: 'j1', kind: 'make', status: 'running' })
  let current: Song = { ...song, status: { separation: 'none', notes: 'none', alignment: 'none' } }
  const cancel = vi.fn(async () => {})
  const guards = createLeaveGuards()
  shared.session = { ...session(current, running), cancel }
  await mountContent(() => current, undefined, { registerLeaveGuard: guards.register })
  const children = () => (content!.tree as ReactElement<{ children: ReactElement[] }>).props.children
  expect(children()[0].type).toBe(RunningMakeGuard)
  ;(findElement(content!.tree, (item) => item.type === MakeModal)!.props.onClose as () => void)(); await content!.flush()
  expect(findElement(content!.tree, (item) => item.type === MakeModal)).toBeUndefined()
  const guard = () => findElement(content!.tree, (item) => item.type === RunningMakeGuard)!
  expect(guard().props).toMatchObject({ job: 'j1', registerLeaveGuard: guards.register })
  const guardHarness = new HookHarness(() => RunningMakeGuard(guard().props as unknown as Parameters<typeof RunningMakeGuard>[0]))
  const flush = async () => { for (let i = 0; i < 3; i += 1) { await content!.flush(); await guardHarness.flush() } }
  try {
    await flush()
    const dialog = () => findElement(guardHarness.tree, (item) => item.type === Modal)!
    const answer = (label: string) => (findElement(dialog().props.footer as ReactNode, (item) => item.props.children === label)!.props.onClick as () => void)()
    let decision = guards.confirm(undefined, 'close'); await flush()
    expect(dialog().props.open).toBe(true)
    expect(JSON.stringify(dialog().props.children)).toContain('만들기가 중단돼요')
    answer('계속 보기'); await flush()
    await expect(decision).resolves.toBe(false)
    decision = guards.confirm(); await flush()
    expect(dialog().props.title).toBe('만들기 진행 중')
    answer('만들기 취소하고 이동'); await flush()
    await expect(decision).resolves.toBe(true)
    expect(cancel).toHaveBeenCalledExactlyOnceWith('j1')
    shared.session = { ...session(current, snapshot({ id: 'j1', kind: 'make', status: 'done' })), cancel }; await update(); guardHarness.rerender(); await flush()
    expect(guard().props.job).toBeNull()
    current = { ...current, job: null }
    shared.session = { ...session(current, null), cancel }; await update(); guardHarness.rerender(); await flush()
    expect(guard().props.job).toBeNull()
    await expect(guards.confirm()).resolves.toBe(true)
    expect(dialog().props.open).toBe(false)
  } finally { guardHarness.unmount() }
})

it.each([
  ['첫 만들기는 만들기 창을 닫아 둔 채 끝나도 완료로 처리해 가사로 안내하고', true, 1],
  ['다시 만들기는 만들기 창을 닫아 둔 채 끝나면 지금처럼 그대로 두고', false, 0]
] as const)('%s 만들기 창은 다시 띄우지 않는다', async (_, first, focus) => {
  const issues = alignmentIssues({ reason: 'partial', message: '', suggestions: [], failed_blocks: [2] })
  let current: Song = { ...song, job: null, status: first ? { separation: 'none', notes: 'none', alignment: 'none' } : { separation: 'ready', notes: 'ready', alignment: 'ready' } }
  shared.session = session(current, null)
  await mountContent(() => current)
  const modal = () => findElement(content!.tree, (item) => item.type === MakeModal)
  const editor = () => findElement(content!.tree, (item) => item.type === EditorScreen)!
  if (!first) { (editor().props.onOpenMake as () => void)(); await content!.flush() }
  ;(modal()!.props.onClose as () => void)(); await content!.flush()
  expect(modal()).toBeUndefined()
  current = { ...current, job: { job_id: 'made', kind: 'make', status: 'running' } }
  shared.session = session(current, snapshot({ id: 'made', kind: 'make', status: 'running' })); await update()
  const done = snapshot({ id: 'made', kind: 'make', status: 'done' })
  current = songOf({ ...current, job: null, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, last_job: done, alignment_issues: issues })
  shared.session = session(current, done); await update()
  expect(editor().props.focusLyricsToken).toBe(focus)
  expect(modal()).toBeUndefined()
})

it('정렬 실패 도움말이 열려 있으면 편집기에 알려 단축키를 막고, 닫으면 푼다', async () => {
  const failure = alignmentIssues({ reason: 'short', message: '', suggestions: [], failed_blocks: [2] })
  const last = snapshot({ id: 'failed', kind: 'make', status: 'failed', detail: failure })
  const current: Song = { ...song, job: null, has_lyrics: true, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, last_job: last, last_alignment_result: 'failure' }
  shared.session = session(current, last); await mountContent(() => current)
  const editor = () => findElement(content!.tree, (item) => item.type === EditorScreen)!
  const help = () => findElement(content!.tree, (item) => item.type === AlignmentHelpModal)!
  expect(editor().props.helpOpen).toBe(false)
  ;(editor().props.onAlignmentHelp as (issue: typeof failure) => void)(failure); await content!.flush()
  expect(editor().props.helpOpen).toBe(true); expect(help().props.failure).toBe(failure)
  ;(help().props.onClose as () => void)(); await content!.flush()
  expect(editor().props.helpOpen).toBe(false)
})

it('만들기가 끝난 곡을 내보내는 동안 편집기에 같은 타이밍 값을 넘긴다', async () => {
  const made = snapshot({ id: 'made', kind: 'make', status: 'done' })
  let current: Song = { ...song, job: null, has_lyrics: true, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, last_job: made }
  shared.session = session(current, made); await mountContent(() => current)
  const reloadKey = () => findElement(content!.tree, (item) => item.type === EditorScreen)!.props.reloadKey
  const before = reloadKey()
  expect(before).not.toBeNull()
  const exporting = snapshot({ id: 'out', kind: 'export', status: 'running' })
  current = { ...current, job: { job_id: 'out', kind: 'export', status: 'running' }, last_job: exporting }
  shared.session = session(current, exporting); await update()
  expect(reloadKey()).toBe(before)
})

it('편집기는 ffmpeg를 받는 중인지와 끝난 받기를 화면에 그대로 넘긴다', async () => {
  const current: Song = { ...song, job: null, status: { separation: 'ready', notes: 'ready', alignment: 'ready' } }
  shared.session = session(current, null)
  const passed = () => findElement(content!.tree, (item) => item.type === EditorScreen)?.props.ffmpeg
  shared.ffmpeg = { waiting: true, installed: null }
  await mountContent(() => current)
  expect(passed()).toEqual({ waiting: true, installed: null })
  shared.ffmpeg = { waiting: false, installed: { id: 'pull', at: '2027-01-02T10:00:00Z' } }; await update()
  expect(passed()).toEqual(shared.ffmpeg)
})
