import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Api, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

const mixer = vi.hoisted(() => ({ pause: vi.fn(), endScrub: vi.fn(async () => {}), load: 'ready', reduction: 0, playKey: 0, controls: { vocals: { enabled: true }, mr: { enabled: true }, original: { enabled: false } } }))
const engines = vi.hoisted(() => [] as { options: object; playing: boolean; currentTime: number; duration: number; onEnd: (() => void) | null; play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; seek: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>; setSemitones: ReturnType<typeof vi.fn>; setVocals: ReturnType<typeof vi.fn>; setGuide: ReturnType<typeof vi.fn> }[])
vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('signalsmith-stretch', () => ({ default: {} }))
vi.mock('@/features/editor/useMixer', () => ({ useMixer: () => ({ clock: { current: null }, mixer }) }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))
vi.mock('@/features/practice/engine/practiceEngine', async (original) => ({
  ...await original<typeof import('@/features/practice/engine/practiceEngine')>(),
  PracticeEngine: {
    create: async (_context: unknown, _source: unknown, options: object) => {
      const engine = {
        options, playing: false, currentTime: 0, duration: 60, onEnd: null,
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
import { ModeSwitch } from '@/features/practice/ModeSwitch'
import { PracticeScreen } from '@/features/practice/PracticeScreen'
import { usePractice } from '@/features/practice/usePractice'

const song = { id: 'song', title: '곡', added_at: null, unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null, background: null, note_count: 2, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: { guide: true, variants: [{ key: 2, gender: null }] }, last_job: null } as unknown as Song
let harness: HookHarness | undefined
let stored: Map<string, string>
const closed = vi.fn(async () => {})

beforeEach(() => {
  engines.length = 0; stored = new Map(); vi.clearAllMocks()
  const localStorage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value) }, removeItem: (key: string) => { stored.delete(key) } }
  vi.stubGlobal('AudioContext', class { decodeAudioData = async () => ({}); close = closed })
  vi.stubGlobal('document', { activeElement: null, hidden: false, addEventListener: () => {}, removeEventListener: () => {} })
  vi.stubGlobal('window', { innerHeight: 760, innerWidth: 1200, localStorage, setTimeout, clearTimeout, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {}, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }), addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })
async function flush() { for (let i = 0; i < 6; i += 1) { await new Promise((resolve) => setTimeout(resolve, 0)); await harness!.flush() } }

describe('편집과 연습 전환', () => {
  let shown: Song
  let pauseForPreview: (() => void) | undefined
  let onLeave: (() => void) | undefined
  const api = { getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }), audioUrl: () => '' } as unknown as Api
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

  it('탐색하면 재생 중이었을 때만 이어서 재생한다', async () => {
    await mount()
    practice.beginSeek(); practice.moveSeek(10); practice.endSeek(12); await flush()
    expect(engines[0].play).not.toHaveBeenCalled(); expect(practice.position).toBe(12)
    practice.toggle(); await flush(); expect(practice.playing).toBe(true)
    practice.beginSeek(); await flush(); expect(practice.playing).toBe(false)
    practice.endSeek(30); await flush()
    expect(engines[0].play).toHaveBeenLastCalledWith(30); expect(practice.playing).toBe(true)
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
