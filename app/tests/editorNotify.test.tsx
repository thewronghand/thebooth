import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { Api, Model, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))
const noJobs = vi.hoisted(() => ({}))
vi.mock('@/hooks/useJobs', () => ({ useJobs: () => noJobs, useJobRestart: () => () => {} }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))
vi.mock('@/components/runningCloseToast', () => ({ warnCloseWhileRunning: vi.fn(), useRunningCloseToast: () => vi.fn() }))
import { MakeFooter } from '@/features/editor/MakeFooter'
import { MakeModal } from '@/features/editor/MakeModal'
import type { TasteBridge } from '@/features/editor/editorProps'
import { EditorScreen } from '@/features/editor/EditorScreen'
import { LyricsEditor, type LyricsDraftStatus } from '@/features/songs/LyricsEditor'
import { createLeaveGuards } from '@/features/editor/leaveGuards'
import { modelOf, songOf, songSource } from './fixtures'

const model = (id: string): Model => (modelOf({ id, arch: 'x', purpose: id === 'htdemucs' ? 'vocal-separation' : 'alignment', description: '', details: null, license: '', size: 1, installed: true, supported: true }))
const song: Song = songOf({ id: 'song', title: '곡', unreadable: false, status: { separation: 'none', notes: 'none', alignment: 'none' }, has_lyrics: false, job: null, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null })
function element(tree: ReactNode, test: (item: Element) => boolean): Element { const value = findElement(tree, test); if (!value) throw new Error('요소가 없습니다.'); return value }
let parent: HookHarness | undefined
beforeEach(() => { vi.useFakeTimers(); vi.stubGlobal('window', { innerHeight: 760, innerWidth: 1200, setTimeout, clearTimeout, requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(fn, 16), cancelAnimationFrame: clearTimeout, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }), addEventListener: () => {}, removeEventListener: () => {} }) })
afterEach(() => { parent?.unmount(); parent = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

describe('만들기 창이 떠나기 체인에 알리는 것', () => {
  let visible = true
  let pending = false
  const guards = createLeaveGuards()
  const api = { getLyricsEditor: async () => ({ text: '', language: 'ko', ruby: false, format: 'lines', blocks: [] }), parseLyrics: async () => ({ blocks: [], format: 'lines', ruby: false, removed_sections: 0, removed_notes: 0 }) } as unknown as Api
  async function mount(): Promise<() => Element> {
    visible = true; pending = false
    const models = [model('htdemucs'), model('whisper-large-v3')]
    const pull = { jobs: {}, onJob: () => {}, onForget: () => {}, refresh: async () => 'ok' as const }
    parent = new HookHarness(() => MakeModal({ api, song, models, modelPull: pull, visible, first: true, remake: 'sound', pending, error: null, snapshot: null, job: { snapshot: null, error: null, lastSequence: 0 }, onSaved: () => {}, onUpdate: async () => song, onMake: async () => true, onProcess: async () => true, onCancel: () => {}, onClose: () => {}, onPrepare: () => {}, onFinished: () => {}, registerLeaveGuard: guards.register }))
    await parent.flush()
    const footer = (element(parent.tree, (item) => item.type === Modal && item.props.title === '만들기').props.footer as Element).props
    const next = element(MakeFooter(footer as unknown as Parameters<typeof MakeFooter>[0]), (item) => item.props.children === '다음')
    ;(next.props.onClick as () => void)(); for (let i = 0; i < 4; i += 1) await parent.flush()
    return () => element(parent!.tree, (item) => item.type === LyricsEditor)
  }
  const confirmDialog = () => findElement(parent!.tree, (item) => item.type === Modal && item.props.title === '만들기 닫기')

  it('저장 안 한 가사 여부가 바뀔 때만 체인 구독자에게 알린다', async () => {
    const lyrics = await mount()
    const listener = vi.fn()
    const unsubscribe = guards.subscribe(listener)
    const dirty = (value: boolean) => (lyrics().props.onDraftChange as (draft: LyricsDraftStatus) => void)({ edited: value, empty: false })
    dirty(true); await parent!.flush()
    expect(listener).toHaveBeenCalledTimes(1)
    expect(guards.unsaved()).toBe(true)
    dirty(true); await parent!.flush()
    expect(listener).toHaveBeenCalledTimes(1)
    dirty(false); await parent!.flush()
    expect(listener).toHaveBeenCalledTimes(2)
    expect(guards.unsaved()).toBe(false)
    unsubscribe()
  })

  it('가려진 채 연 확인 창은 가려진 채 요청이 시작되어도 닫는다', async () => {
    const lyrics = await mount()
    ;(lyrics().props.onDraftChange as (draft: LyricsDraftStatus) => void)({ edited: true, empty: false }); await parent!.flush()
    visible = false; parent!.rerender(); await parent!.flush()
    const decision = guards.confirm()
    for (let i = 0; i < 4; i += 1) await parent!.flush()
    expect(confirmDialog()?.props.open).toBe(true)
    pending = true; parent!.rerender(); await parent!.flush()
    expect(confirmDialog()?.props.open).toBe(false)
    await expect(decision).resolves.toBe(false)
  })

  it('가려진 채 연 확인 창은 다시 보여도 닫지 않고, 요청이 시작되면 닫는다', async () => {
    const lyrics = await mount()
    ;(lyrics().props.onDraftChange as (draft: LyricsDraftStatus) => void)({ edited: true, empty: false }); await parent!.flush()
    visible = false; parent!.rerender(); await parent!.flush()
    const decision = guards.confirm()
    for (let i = 0; i < 4; i += 1) await parent!.flush()
    expect(confirmDialog()?.props.open).toBe(true)
    visible = true; parent!.rerender(); await parent!.flush()
    expect(confirmDialog()?.props.open).toBe(true)
    pending = true; parent!.rerender(); await parent!.flush()
    await expect(decision).resolves.toBe(false)
  })
})

describe('편집기가 만들기 창에 건네는 재생 위치', () => {
  it('건넨 통로는 지금의 곡 길이를 읽고, 편집기가 내려가면 등록을 푼다', async () => {
    const ready: Song = { ...song, status: { separation: 'ready', notes: 'ready', alignment: 'none' } }
    const api = { getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }), getNotes: vi.fn().mockResolvedValue({ notes: [] }), getWaveformRange: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]], start: 0, end: 10 }), audioUrl: () => '' } as unknown as Api
    let bridge: TasteBridge | undefined
    const registerTasteBridge = (value: TasteBridge) => { bridge = value; return () => { bridge = undefined } }
    parent = new HookHarness(() => EditorScreen({ api, song: ready, busy: false, visible: true, initialIndex: null, reloadKey: null, jobProgress: null, onBack: () => {}, onSaved: () => {}, onChanged: () => {}, onMake: async () => true, registerTasteBridge }))
    for (let i = 0; i < 4; i += 1) await parent.flush()
    expect(bridge?.duration).toBe(10)
    expect(bridge?.position).toBe(0)
    parent.unmount(); parent = undefined
    expect(bridge).toBeUndefined()
  })
})
