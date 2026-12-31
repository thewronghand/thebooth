import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api, Song } from '@/lib/api'
import type { ReactNode } from 'react'
import { findElement, HookHarness, type Element } from './hookHarness'

const mixer = vi.hoisted(() => ({ pause: vi.fn(), beginScrub: vi.fn(), scrubTo: vi.fn(), endScrub: vi.fn(async () => {}), load: 'ready', reduction: 0, playKey: 0, controls: { vocals: { enabled: true }, mr: { enabled: true }, original: { enabled: false } } }))
const creating = vi.hoisted(() => ({ wait: Promise.resolve() as Promise<void> }))
const engines = vi.hoisted(() => [] as { source: { notes: unknown }; options: object; playing: boolean; currentTime: number; duration: number; onEnd: (() => void) | null; play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; seek: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; setSemitones: ReturnType<typeof vi.fn>; setVocals: ReturnType<typeof vi.fn>; setGuide: ReturnType<typeof vi.fn> }[])
vi.mock('@/components/useParked', () => ({ useParked: () => ({ keep: () => null, show: (content: ReactNode, hidden = false) => <div hidden={hidden}>{content}</div> }) }))
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('signalsmith-stretch', () => ({ default: {} }))
vi.mock('@/features/editor/useMixer', () => ({ useMixer: () => ({ clock: { current: { currentTime: 1 } }, mixer }) }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))
vi.mock('@/features/practice/engine/practiceEngine', async (original) => ({
  ...await original<typeof import('@/features/practice/engine/practiceEngine')>(),
  PracticeEngine: {
    create: async (_context: unknown, source: { notes: unknown }, options: object) => {
      await creating.wait
      const engine = {
        source, options, playing: false, currentTime: 0, duration: 60, onEnd: null,
        play: vi.fn(async (at: number) => { engine.playing = true; engine.currentTime = at }),
        pause: vi.fn(() => { engine.playing = false; return engine.currentTime }),
        seek: vi.fn((at: number) => { engine.currentTime = at }),
        close: vi.fn(async () => {}), setSemitones: vi.fn(), setVocals: vi.fn(), setGuide: vi.fn()
      }
      engines.push(engine)
      return engine
    }
  }
}))
import { EditorScreen } from '@/features/editor/EditorScreen'
import { PRACTICE_KEY } from '@/features/practice/practiceMemory'
import { Monitor } from '@/features/editor/Monitor'
import { ModeSwitch } from '@/features/practice/ModeSwitch'
import { PracticeScreen } from '@/features/practice/PracticeScreen'
import { recordingDesk } from '@/features/practice/recording/recordingDesk'
import { usePractice } from '@/features/practice/usePractice'

const song = { id: 'song', title: '곡', added_at: null, unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null, background: null, note_count: 2, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: { guide: true, variants: [{ key: 2, gender: null }] }, last_job: null } as unknown as Song
let harness: HookHarness | undefined
let stored: Map<string, string>
let keydown: Set<(event: object) => void>
const closed = vi.fn(async () => {})

beforeEach(() => {
  engines.length = 0; creating.wait = Promise.resolve(); keydown = new Set(); stored = new Map(); vi.clearAllMocks()
  const localStorage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) }, removeItem: (key: string) => { stored.delete(key) } }
  vi.stubGlobal('AudioContext', class { decodeAudioData = async () => ({}); close = closed })
  vi.stubGlobal('document', { activeElement: null, hidden: false, addEventListener: () => {}, removeEventListener: () => {} })
  vi.stubGlobal('window', { innerHeight: 760, innerWidth: 1200, localStorage, setTimeout, clearTimeout, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }), addEventListener: (type: string, listener: (event: object) => void) => { if (type === 'keydown') keydown.add(listener) }, removeEventListener: (_type: string, listener: (event: object) => void) => { keydown.delete(listener) } })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })
async function flush() { for (let i = 0; i < 6; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); await harness!.flush() } }

describe('편집과 연습 전환', () => {
  let shown: Song
  let pauseForPreview: (() => void) | undefined
  let onLeave: (() => void) | undefined
  const api = { getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }), getNotes: vi.fn(async () => ({ notes: [], auto: [], edited: false })), audioUrl: () => '' } as unknown as Api
  const onSaved = vi.fn()
  async function mount() {
    harness = new HookHarness(() => EditorScreen({ api, song: shown, busy: false, visible: true, initialIndex: null, reloadKey: null, jobProgress: null, onBack: () => {}, onSaved, onChanged: () => {}, onMake: async () => true, registerTasteBridge: (bridge: { pause: () => void }) => { pauseForPreview = bridge.pause; return () => {} }, registerLeaveGuard: (guard: { onLeave: () => void }) => { onLeave = guard.onLeave; return Object.assign(() => {}, { changed: () => {} }) } } as unknown as Parameters<typeof EditorScreen>[0]))
    await flush()
  }
  const find = (predicate: (item: Element) => boolean) => findElement(harness!.tree, predicate)
  const practice = () => find((item) => item.type === PracticeScreen)
  const editor = () => find((item) => item.type === 'div' && typeof item.props.className === 'string' && item.props.className.startsWith('fixed inset-0'))!
  const modeSwitch = () => (practice()?.props.modeSwitch as Element | undefined) ?? find((item) => item.type === ModeSwitch)!
  const change = async (mode: string) => { (modeSwitch().props.onChange as (mode: string) => void)(mode); await flush() }
  beforeEach(() => { shown = song })

  it('연습으로 가면 편집기 소리를 멈추고 편집기는 지우지 않고 숨긴다', async () => {
    await mount()
    expect(practice()).toBeUndefined(); expect(editor().props.hidden).toBe(false)
    mixer.pause.mockClear()
    await change('practice')
    expect(mixer.pause).toHaveBeenCalled(); expect(practice()).toBeDefined(); expect(editor().props.hidden).toBe(true)
    await change('edit')
    expect(practice()).toBeUndefined(); expect(editor().props.hidden).toBe(false)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('편집 미리보기에서만 영역을 눌러 고르고, 연습 화면에는 고르기 버튼을 넘기지 않는다', async () => {
    await mount()
    expect(find((item) => item.type === Monitor)!.props.onPick).toBeTypeOf('function')
    await change('practice')
    const render = practice()!.props.renderMonitor as (shown: object) => ReactNode
    expect(findElement(render({ semitones: 0, audio: { current: null }, playing: false, position: 0 }), (item) => item.type === Monitor)!.props).toMatchObject({ fill: true, onPick: undefined })
  })

  it('편집기에서 화살표 키로 탐색하던 중에 연습으로 가도 편집기 소리가 다시 나지 않는다', async () => {
    await mount()
    for (const listener of [...keydown]) listener({ key: 'ArrowRight', target: null, preventDefault: () => {} })
    expect(mixer.beginScrub).toHaveBeenCalledOnce()
    await change('practice')
    expect(mixer.endScrub).toHaveBeenCalledOnce()
    expect(mixer.pause.mock.invocationCallOrder.at(-1)).toBeGreaterThan(mixer.endScrub.mock.invocationCallOrder[0])
  })

  it('다른 창에서 미리듣기를 하거나 떠나서 멈출 때 연습 소리도 멈춘다', async () => {
    await mount(); await change('practice')
    const stop = vi.fn();
    (practice()!.props.pauseRef as { current: (() => void) | null }).current = stop
    pauseForPreview!(); expect(stop).toHaveBeenCalledTimes(1)
    onLeave!(); expect(stop).toHaveBeenCalledTimes(2)
  })

  it('연습 중 다시 만들기가 시작되면 편집 화면으로 돌아오고, 끝나도 저절로 넘어가지 않는다', async () => {
    await mount(); await change('practice')
    shown = { ...song, job: { kind: 'make' } } as unknown as Song
    harness!.rerender(); await flush()
    expect(practice()).toBeUndefined(); expect(modeSwitch().props.lock).toContain('만드는 중')
    shown = song
    harness!.rerender(); await flush()
    expect(practice()).toBeUndefined(); expect(editor().props.hidden).toBe(false); expect(modeSwitch().props).toMatchObject({ mode: 'edit', lock: null })
  })
})

describe('연습 재생', () => {
  let practice: ReturnType<typeof usePractice>
  const api = { mixerTrack: vi.fn(async () => ({ data: new ArrayBuffer(1), gain: 1 })), getNotes: vi.fn(async () => ({ notes: [[0, 1, 60]] })), updateSong: vi.fn() } as unknown as Api & Record<'mixerTrack' | 'getNotes' | 'updateSong', ReturnType<typeof vi.fn>>
  async function mount() { harness = new HookHarness(() => { practice = usePractice(api, song); return null }); await flush() }

  it('키 0 트랙만 받고, 키·보컬·가이드는 기기에만 기억한다', async () => {
    await mount()
    expect(practice.load).toBe('ready'); expect(engines[0].options).toEqual({ semitones: 2, vocals: false, guide: true })
    practice.shiftKey(1); await flush(); practice.toggleVocals(); await flush(); practice.toggleGuide(); await flush()
    expect(engines[0].setSemitones).toHaveBeenLastCalledWith(3); expect(engines[0].setVocals).toHaveBeenCalledWith(true); expect(engines[0].setGuide).toHaveBeenCalledWith(false)
    expect(JSON.parse(stored.get(PRACTICE_KEY)!)).toEqual({ song: { semitones: 3, vocals: true, guide: false } })
    expect(api.updateSong).not.toHaveBeenCalled()
    expect(api.mixerTrack.mock.calls.map((call) => [call[1], call[4]])).toEqual([['mr', undefined], ['vocals', undefined]])
    const signal = api.getNotes.mock.calls[0][1] as AbortSignal
    expect(signal.aborted).toBe(false)
    harness!.unmount(); expect(signal.aborted).toBe(true); await mount()
    expect(practice.options).toEqual({ semitones: 3, vocals: true, guide: false })
  })

  it('편집에서 음정을 저장하고 돌아오면 새 음표를 받아 쓴다', async () => {
    await mount()
    expect(engines[0].source.notes).toEqual([[0, 1, 60]])
    harness!.unmount()
    api.getNotes.mockResolvedValueOnce({ notes: [[0, 1, 64]] }); await mount()
    expect(engines[1].source.notes).toEqual([[0, 1, 64]])
  })

  it('탐색하면 재생 중이었을 때만 이어서 재생한다', async () => {
    await mount()
    practice.beginSeek(); practice.moveSeek(10); practice.endSeek(12); await flush()
    expect(engines[0].play).not.toHaveBeenCalled(); expect(practice.position).toBe(12)
    practice.toggle(); await flush(); expect(practice.playing).toBe(true)
    practice.beginSeek(); await flush(); expect(practice.playing).toBe(false)
    practice.endSeek(30); await flush()
    expect(engines[0].play).toHaveBeenLastCalledWith(30); expect(practice.playing).toBe(true)
  })

  it('탐색하는 사이 밖에서 멈추면 손을 떼도 다시 재생하지 않는다', async () => {
    await mount(); practice.toggle(); await flush()
    practice.beginSeek(); await flush(); practice.pause(); practice.endSeek(30); await flush()
    expect(engines[0].play).toHaveBeenCalledOnce(); expect(practice.playing).toBe(false); expect(practice.position).toBe(30)
  })

  it('곡이 끝나면 멈춘 상태로 끝 시각을 보이고 다시 재생할 수 있다', async () => {
    await mount(); practice.toggle(); await flush()
    engines[0].playing = false; engines[0].currentTime = 60; engines[0].onEnd!(); await flush()
    expect(practice.playing).toBe(false); expect(practice.position).toBe(60)
    practice.toggle(); await flush()
    expect(engines[0].play).toHaveBeenCalledTimes(2); expect(practice.playing).toBe(true)
  })

  it('준비하는 사이 떠나면 늦게 만들어진 엔진을 닫는다', async () => {
    let finish!: () => void
    creating.wait = new Promise((resolve) => { finish = resolve })
    await mount(); harness!.unmount()
    expect(engines).toHaveLength(0)
    finish(); await new Promise((resolve) => setTimeout(resolve, 0))
    expect(engines).toHaveLength(1); expect(engines[0].close).toHaveBeenCalledOnce()
  })

  it('연습 화면은 밖에서 멈출 수 있게 연결하고 떠나면 끊는다', async () => {
    const pauseRef: { current: (() => void) | null } = { current: null }
    harness = new HookHarness(() => PracticeScreen({ api, song, keysEnabled: false, modeSwitch: null, rootRef: { current: null }, pauseRef, onBack: () => {}, renderMonitor: () => null }))
    await flush()
    engines[0].pause.mockClear(); pauseRef.current!()
    expect(engines[0].pause).toHaveBeenCalledOnce()
    harness.unmount(); expect(pauseRef.current).toBeNull()
  })

  it('부르는 화면만 엔진 재시작과 오류 안내를 막고, 녹음을 마친 결과 화면은 막지 않는다', async () => {
    vi.stubGlobal('window', { ...window, thebooth: { startRecording: async () => 'one', appendRecording: async () => {}, discardRecording: async () => {} } })
    harness = new HookHarness(() => PracticeScreen({ api, song, keysEnabled: true, modeSwitch: null, rootRef: { current: null }, pauseRef: { current: null }, onBack: () => {}, renderMonitor: () => null }))
    const hearing = () => (harness!.tree as Element).props['data-hearing']
    try {
      await flush(); expect(hearing()).toBe('')
      recordingDesk.recorderFor('song', () => {}).add({ at: 0, pcm: new Int16Array(8192 * 3) }, 0, (from, until) => [{ from, until, position: 0, semitones: 0, vocals: false }])
      await recordingDesk.keep('song'); harness.rerender(); await flush()
      expect(recordingDesk.keptFor('song')).not.toBeNull(); expect(hearing()).toBeUndefined()
    } finally { recordingDesk.discard('song') }
  })

  it('꺼진 버튼은 소리 준비 상태와 키 한계를 이유로 알리고, 쓸 수 있으면 이유를 비운다', async () => {
    let finish!: () => void
    creating.wait = new Promise((resolve) => { finish = resolve })
    stored.set(PRACTICE_KEY, JSON.stringify({ song: { semitones: 12, vocals: false, guide: false } }))
    harness = new HookHarness(() => PracticeScreen({ api, song, keysEnabled: false, modeSwitch: null, rootRef: { current: null }, pauseRef: { current: null }, onBack: () => {}, renderMonitor: () => null }))
    await flush()
    const button = (label: string) => findElement(harness!.tree, (item) => item.props.label === label)!.props
    const waiting = { disabled: true, reason: '소리를 준비하는 중입니다.' }
    for (const label of ['재생', '처음부터', '키 낮추기', '키 높이기', '가이드', '원곡 보컬', '마이크', '마이크 설정']) expect(button(label), label).toMatchObject(waiting)
    finish(); await flush()
    for (const label of ['재생', '처음부터', '키 낮추기', '가이드', '원곡 보컬', '마이크', '마이크 설정']) expect(button(label), label).toMatchObject({ disabled: false, reason: null })
    expect(button('키 높이기')).toMatchObject({ disabled: true, reason: '더 높일 수 없습니다.' })
  })

  it('화면을 떠나면 엔진을 닫는다', async () => {
    await mount(); harness!.unmount()
    expect(engines[0].close).toHaveBeenCalledOnce()
  })

  it('소리를 받지 못하면 오류를 보이고 다시 시도할 수 있다', async () => {
    api.mixerTrack.mockRejectedValueOnce(new Error('끊김'))
    await mount()
    expect(practice.load).toBe('error'); expect(practice.error).toBe('연습할 소리를 준비하지 못했습니다.'); expect(closed).toHaveBeenCalled()
    practice.retry(); await flush()
    expect(practice.load).toBe('ready'); expect(practice.error).toBeNull()
  })
})
