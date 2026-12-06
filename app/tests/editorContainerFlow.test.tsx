import { afterEach, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import type { Api, Song } from '@/lib/api'
import { findElement, HookHarness } from './hookHarness'

const shared = vi.hoisted(() => ({ session: {} as Record<string, unknown> }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: [], pullJobs: {}, setPullJob: () => {}, forgetPullJob: () => {}, refresh: async () => 'ok' }) }))
vi.mock('@/hooks/useJobs', () => ({ useJobs: () => ({}), useJobRestart: () => () => {} }))
vi.mock('@/features/songs/useSongController', () => ({ useSongController: () => shared.session }))
import { EditorContainer } from '@/features/editor/EditorContainer'
import { MakeModal } from '@/features/editor/MakeModal'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { snapshot } from './fixtures'
import { Modal } from '@thewrong/ui'

const song: Song = { id: 'song', title: '곡', added_at: null, unreadable: false, status: { separation: 'ready', notes: 'none', alignment: 'none' }, has_lyrics: false, job: { job_id: 'j1', kind: 'make', status: 'running' }, background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null }
let parent: HookHarness | undefined; let content: HookHarness | undefined
afterEach(() => { content?.unmount(); parent?.unmount(); content = undefined; parent = undefined })
it('첫 만들기 도중 목록에서 다시 열면 분리가 끝났어도 모달을 계속 강제한다', async () => {
  const finished = vi.fn()
  shared.session = { song, pending: false, jobId: 'j1', jobKind: 'make', job: { snapshot: null, error: null, lastSequence: 0 }, snapshot: null, error: null, variants: [], setSong: () => {}, refresh: async () => song, update: async () => song, start: async () => true, cancel: async () => {}, startProxy: async () => true }
  parent = new HookHarness(() => EditorContainer({ api: {} as Api, id: song.id, visible: true, firstMakePending: true, onFirstMakeDone: finished, onBack: () => {}, onPrepare: () => {} }))
  await parent.flush()
  content = new HookHarness(() => { const child = findElement(parent!.tree, (item) => typeof item.type === 'function' && item.props.song === song)!; return (child.type as (props: Record<string, unknown>) => ReactNode)(child.props) }); await content.flush()
  const modal = findElement(content.tree, (item) => item.type === MakeModal)!
  expect(modal.props.mandatory).toBe(true)
  ;(modal.props.onFinished as (attention: boolean) => void)(true); await content.flush()
  expect(finished).toHaveBeenCalledOnce()
  expect(findElement(content.tree, (item) => item.type === MakeModal)).toBeUndefined()
  expect(findElement(content.tree, (item) => item.type === EditorScreen)?.props.focusLyricsToken).toBe(1)
})

it('다시 만들기 실패로 분리와 음표가 없어지면 열린 모달을 닫을 수 없게 바꾼다', async () => {
  let current: Song = { ...song, job: null, status: { separation: 'ready', notes: 'ready', alignment: 'none' } }
  shared.session = { song: current, pending: false, jobId: null, jobKind: null, job: { snapshot: null, error: null, lastSequence: 0 }, snapshot: null, error: null, variants: [], setSong: () => {}, refresh: async () => current, update: async () => current, start: async () => true, cancel: async () => {}, startProxy: async () => true }
  parent = new HookHarness(() => EditorContainer({ api: {} as Api, id: current.id, visible: true, onBack: () => {}, onPrepare: () => {} })); await parent.flush()
  content = new HookHarness(() => { const child = findElement(parent!.tree, (item) => typeof item.type === 'function' && item.props.song === current)!; return (child.type as (props: Record<string, unknown>) => ReactNode)(child.props) }); await content.flush()
  ;(findElement(content.tree, (item) => item.type === EditorScreen)!.props.onOpenMake as () => void)(); await content.flush()
  expect(findElement(content.tree, (item) => item.type === MakeModal)?.props.mandatory).toBe(false)
  current = { ...current, status: { separation: 'none', notes: 'none', alignment: 'none' }, last_job: snapshot({ id: 'failed', status: 'failed', error: '분리 실패' }) }
  shared.session.song = current; parent.rerender(); await parent.flush(); content.rerender(); await content.flush()
  const make = findElement(content.tree, (item) => item.type === MakeModal)!
  expect(make.props.mandatory).toBe(true)
  const modalHarness = new HookHarness(() => MakeModal(make.props as unknown as Parameters<typeof MakeModal>[0])); await modalHarness.flush()
  try {
    const dialog = findElement(modalHarness.tree, (item) => item.type === Modal && item.props.title === '만들기')!
    expect(dialog.props.dismissible).toBe(false)
    ;(dialog.props.onClose as () => void)(); await content.flush()
    expect(findElement(content.tree, (item) => item.type === MakeModal)).toBeDefined()
  } finally { modalHarness.unmount() }
})

it.each(['success', 'partial', 'alignment-failed', 'separation-failed'] as const)('목록에 있는 동안 첫 만들기가 끝난 뒤 %s 상태로 다시 연다', async (outcome) => {
  const detail = { kind: 'alignment' as const, reason: 'failure', message: '정렬 실패', suggestions: [], failed_blocks: [1], suspects: [], log_path: null }
  const last = snapshot({ id: 'finished', kind: 'make', status: outcome.endsWith('failed') ? 'failed' : 'done', detail: outcome === 'alignment-failed' ? detail : null, error: outcome === 'separation-failed' ? '분리 실패' : null })
  const current: Song = { ...song, job: null, has_lyrics: outcome === 'partial' || outcome === 'alignment-failed', status: outcome === 'separation-failed' ? { separation: 'none', notes: 'none', alignment: 'none' } : { separation: 'ready', notes: 'ready', alignment: outcome === 'alignment-failed' ? 'none' : 'ready' }, last_job: last, alignment_issues: outcome === 'partial' ? { ...detail, reason: 'partial' } : null }
  const finished = vi.fn()
  shared.session = { song: current, pending: false, jobId: null, jobKind: null, job: { snapshot: last, error: null, lastSequence: 0 }, snapshot: last, error: null, variants: [], setSong: () => {}, refresh: async () => current, update: async () => current, start: async () => true, cancel: async () => {}, startProxy: async () => true }
  parent = new HookHarness(() => EditorContainer({ api: {} as Api, id: current.id, visible: true, firstMakePending: true, onFirstMakeDone: finished, onBack: () => {}, onPrepare: () => {} })); await parent.flush()
  content = new HookHarness(() => { const child = findElement(parent!.tree, (item) => typeof item.type === 'function' && item.props.song === current)!; return (child.type as (props: Record<string, unknown>) => ReactNode)(child.props) }); await content.flush()
  const modal = findElement(content.tree, (item) => item.type === MakeModal)
  const editor = findElement(content.tree, (item) => item.type === EditorScreen)!
  if (outcome === 'separation-failed') { expect(modal?.props.mandatory).toBe(true); expect(finished).not.toHaveBeenCalled() }
  else {
    expect(modal).toBeUndefined(); expect(finished).toHaveBeenCalledOnce()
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
  ;(screen.props.onTasteBridge as (bridge: object) => void)({ position: 42.5, duration: 200, pause })
  ;(screen.props.onOpenMake as () => void)(); await content.flush()
  const modal = findElement(content.tree, (item) => item.type === MakeModal)!
  expect(modal.props.playhead).toEqual({ position: 42.5, duration: 200 })
  ;(modal.props.onBeforeTaste as () => void)()
  expect(pause).toHaveBeenCalledOnce()
})
