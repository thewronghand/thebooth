import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Api, Song } from '@/lib/api'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: null }) }))
vi.mock('@/features/editor/useMixer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/editor/useMixer')>()
  return { ...actual, useMixer: (...args: Parameters<typeof actual.useMixer>) => {
    const result = actual.useMixer(...args)
    return { ...result, mixer: { ...result.mixer, playKey: -4 } }
  } }
})

import { EditorScreen } from '@/features/editor/EditorScreen'
import { Monitor } from '@/features/editor/Monitor'
import { exportDefaults, songOf, songSource } from './fixtures'

const song: Song = songOf({
  id: '20261113-abcdef', title: '곡', unreadable: false, job: null, background: null, has_lyrics: true,
  status: { separation: 'ready', notes: 'ready', alignment: 'ready' },
  source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 }),
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' },
  has_lyrics_extra: false, export_defaults: exportDefaults({ pitch_bars: true }), last_job: null
})
let harness: HookHarness | undefined

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { innerHeight: 760, innerWidth: 1200, setTimeout, clearTimeout, requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(fn, 16), cancelAnimationFrame: clearTimeout, matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }), addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals(); vi.useRealTimers() })

it('모니터에 지금 재생하는 키를 넘긴다', async () => {
  const api = { getEditorTiming: vi.fn().mockResolvedValue({ blocks: [] }), getNotes: vi.fn().mockResolvedValue({ notes: [], auto: [], edited: false }), getWaveform: vi.fn().mockResolvedValue({ duration: 10, points: 2, values: [[0, 0], [0, 0]] }), audioUrl: () => '' } as unknown as Api
  harness = new HookHarness(() => EditorScreen({ api, song, busy: false, visible: true, initialIndex: 0, reloadKey: null, jobProgress: null, onBack: () => {}, onSaved: () => {}, onChanged: () => {}, onMake: async () => true }))
  await harness.flush()
  expect(findElement(harness.tree, (item) => item.type === Monitor)?.props.semitones).toBe(-4)
})
