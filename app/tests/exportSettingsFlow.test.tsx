import { afterEach, describe, expect, it, vi } from 'vitest'
import { Icon } from '@thewrong/ui/icon'
import type { ReactNode } from 'react'
import { applyLook } from '@/features/theme/theme'
import type { Api, Model, PlaybackData, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'
import { useInlineExportHarness } from './fixtures/exportFormHarness'
import { exportedDefaults, modelOf, songOf, songSource } from './fixtures'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))

const ffmpeg: Model = modelOf({ id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', details: null, license: '', size: 1, installed: true, supported: true })
const settings = exportedDefaults({ formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box_opacity: 60, lyrics: false })
const song: Song = songOf({ id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, unreadable: false, job: null, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: settings, last_job: null })
let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals(); audio.sources = []; audio.closed = 0; audio.resume = () => Promise.resolve() })
function element(tree: ReactNode, predicate: (item: Element) => boolean): Element { const item = findElement(tree, predicate); if (!item) throw new Error('요소가 없습니다.'); return item }
function button(tree: ReactNode, text: string): Element { return element(tree, (item) => item.props.children === text && typeof item.props.onClick === 'function') }

function format(tree: ReactNode, label: string): Element { return element(tree, (item) => item.props.name === label && typeof item.props.onChange === 'function') }
function iconAction(tree: ReactNode, label: string): Element | undefined { return findElement(tree, (item) => item.props.label === label && typeof item.props.onClick === 'function') }
async function settle(): Promise<void> { for (let i = 0; i < 6; i += 1) await harness!.flush() }

interface FakeSource { buffer: unknown; onended: (() => void) | null; started: number; stopped: number; connect(): void; disconnect(): void; start(): void; stop(): void }
const audio = { sources: [] as FakeSource[], closed: 0, resume: (): Promise<void> => Promise.resolve() }
class FakeAudioContext {
  destination = {}
  resume(): Promise<void> { return audio.resume() }
  async close(): Promise<void> { audio.closed += 1 }
  async decodeAudioData(): Promise<object> { return { duration: 20 } }
  createGain(): object { return { gain: { value: 1 }, connect() {}, disconnect() {} } }
  createBufferSource(): FakeSource {
    const source: FakeSource = { buffer: null, onended: null, started: 0, stopped: 0, connect() {}, disconnect() {}, start() { source.started += 1 }, stop() { source.stopped += 1 } }
    audio.sources.push(source)
    return source
  }
}
const clip = (): PlaybackData => ({ data: new ArrayBuffer(8), gain: 1, reduction: 0 })
function guidedForm(previewKey: Api['previewKey']): HookHarness {
  const guided = { ...song, export_defaults: { ...settings, guide: true } }
  return new HookHarness(() => useInlineExportHarness({ song: guided, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: () => {}, api: { previewKey } as unknown as Api, previewStart: 0, onBeforePreview: () => {} }))
}
function guideCheckbox(tree: ReactNode): Element {
  const label = element(tree, (item) => item.type === 'label' && Array.isArray(item.props.children) && (item.props.children as unknown[]).includes('멜로디 가이드'))
  return (label.props.children as Element[])[0]
}

describe('영상 내보내기 설정', () => {
  it('비주얼라이저 그림체는 창을 연 때가 아니라 「내보내기」를 누른 순간의 테마로 보낸다', async () => {
    const root = { dataset: {}, classList: { toggle: () => false } } as unknown as HTMLElement
    const onExport = vi.fn()
    harness = new HookHarness(() => useInlineExportHarness({ song, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport }))
    await harness.flush()
    for (const [theme, style] of [['rpg', 'rpg'], ['terminal', 'dots'], ['default', 'smooth']] as const) {
      applyLook({ theme, mode: 'light' }, root)
      ;(button(harness.tree, '내보내기').props.onClick as () => void)()
      expect(onExport).toHaveBeenLastCalledWith(expect.objectContaining({ visualizer_style: style }))
    }
    expect(onExport.mock.calls[0][0]).toMatchObject({ visualizer_style: 'rpg' })
  })
  it('곡에서 화면 테마를 정했으면 앱 테마 대신 그 테마로 보낸다', async () => {
    const onExport = vi.fn()
    const themed = { ...song, export_defaults: { ...settings, screen_theme: 'rpg' as const, screen_dots: false } }
    harness = new HookHarness(() => useInlineExportHarness({ song: themed, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport }))
    await harness.flush()
    ;(button(harness.tree, '내보내기').props.onClick as () => void)()
    expect(onExport).toHaveBeenLastCalledWith(expect.objectContaining({ visualizer_style: 'rpg', screen_theme: 'rpg', screen_dots: false }))
  })
  it('영상과 음성을 함께 고를 수 있다', async () => {
    const onExport = vi.fn()
    harness = new HookHarness(() => useInlineExportHarness({ song, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport }))
    await harness.flush()
    expect(format(harness.tree, '영상 (MP4)').props.checked).toBe(true)
    expect(format(harness.tree, '음성 (MP3)').props.checked).toBe(false)
    ;(format(harness.tree, '음성 (MP3)').props.onChange as (on: boolean) => void)(true); await harness.flush()
    ;(button(harness.tree, '내보내기').props.onClick as () => void)()
    expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ formats: ['mp3', 'mp4'], lyrics: false }))
  })
  it('음성만 고르면 영상 설정을 숨기지 않고 회색으로 잠근다', async () => {
    const audioSong = { ...song, export_defaults: { ...settings, formats: ['mp3'] as ('mp3' | 'mp4')[] } }
    harness = new HookHarness(() => useInlineExportHarness({ song: audioSong, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: () => {} }))
    await harness.flush()
    const video = () => element(harness!.tree, (item) => item.type === 'fieldset' && item.props['aria-label'] === '화면')
    expect(video().props.disabled).toBe(true)
    expect(findElement(harness.tree, (item) => item.props.id === 'export-resolution')).toBeUndefined()
    ;(format(harness.tree, '영상 (MP4)').props.onChange as (on: boolean) => void)(true); await harness.flush()
    expect(video().props.disabled).toBe(false)
  })
  it('형식을 모두 끄면 내보내기를 막고 형식을 고르라는 이유를 버튼에 단다', async () => {
    harness = new HookHarness(() => useInlineExportHarness({ song, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: () => {} }))
    await harness.flush()
    ;(format(harness.tree, '영상 (MP4)').props.onChange as (on: boolean) => void)(false); await harness.flush()
    expect(button(harness.tree, '내보내기').props).toMatchObject({ disabled: true, reason: '내보낼 형식을 선택해 주세요.' })
    expect(findElement(harness.tree, (item) => item.props.children === '내보낼 형식을 선택해 주세요.')).toBeUndefined()
  })
  it('MP4를 쓸 수 없으면 새로 고르지는 못하지만 이미 고른 MP4는 끌 수 있다', async () => {
    const audioSong = { ...song, export_defaults: { ...settings, formats: ['mp3'] as ('mp3' | 'mp4')[] } }
    harness = new HookHarness(() => useInlineExportHarness({ song: audioSong, models: [], busy: false, onPrepare: () => {}, onExport: () => {} }))
    await harness.flush()
    expect(format(harness.tree, '영상 (MP4)').props.disabled).toBe(true)
    harness.unmount()
    harness = new HookHarness(() => useInlineExportHarness({ song, models: [], busy: false, onPrepare: () => {}, onExport: () => {} }))
    await harness.flush()
    expect(format(harness.tree, '영상 (MP4)').props.disabled).toBe(false)
  })
  it('남녀 전환 선택지는 반음을 괄호로 붙이고, 키 추가는 + 아이콘을 단다', async () => {
    harness = new HookHarness(() => useInlineExportHarness({ song, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: () => {} }))
    await harness.flush()
    const select = element(harness.tree, (item) => item.props.id === 'export-gender')
    expect((select.props.options as { label: string }[]).map((option) => option.label)).toEqual(['전환 없음', '남→여 (+5)', '여→남 (-5)'])
    expect(iconAction(harness.tree, '키 추가')!.props.icon).toBe('plus')
  })
  it('파일 이름 입력칸은 뒤에 붙을 키 이름을 보여 주고, 고친 이름을 다듬어 보낸다', async () => {
    const onExport = vi.fn()
    const named = { ...song, export_defaults: { ...settings, variants: [{ key: 4, gender: 'm2f' as const }, { key: 0, gender: null }] } }
    harness = new HookHarness(() => useInlineExportHarness({ song: named, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport }))
    await harness.flush()
    const input = () => element(harness!.tree, (item) => item.props.id === 'export-file-name')
    expect(input().props.placeholder).toBe('곡')
    expect(input().props.suffix).toBeUndefined()
    expect(element(harness.tree, (item) => item.props.id === 'export-file-suffix').props.children).toBe('- 남→여 +5 키 +4 외 1개')
    expect(input().props['aria-describedby']).toBe('export-file-suffix')
    expect(element(harness.tree, (item) => item.type === 'label' && item.props.className === 'relative block' && item.props.htmlFor === 'export-file-name')).toBeDefined()
    expect(findElement(harness.tree, (item) => item.type === Icon && item.props.name === 'pencil')).toBeDefined()
    ;(input().props.onChange as (event: object) => void)({ target: { value: ' 연습용 ' } }); await harness.flush()
    ;(button(harness.tree, '내보내기').props.onClick as () => void)()
    expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ file_name: '연습용' }))
  })
  it('가이드 음량 미리듣기는 첫 번째 키·고른 소리·음량으로 20초를 만들고, 듣는 중 음량을 바꾸면 새 음량으로 다시 든다', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    const previewKey = vi.fn(async () => ({ data: new ArrayBuffer(8), gain: 1, reduction: 0 }))
    const onBeforePreview = vi.fn()
    const guided = { ...song, export_defaults: { ...settings, guide: true, tracks: ['mr', 'vocals'] as ('mr' | 'vocals')[], variants: [{ key: 2, gender: 'm2f' as const }, { key: 0, gender: null }] } }
    harness = new HookHarness(() => useInlineExportHarness({ song: guided, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: () => {}, api: { previewKey } as unknown as Api, previewStart: 42, onBeforePreview }))
    await harness.flush()
    ;(iconAction(harness.tree, '가이드 음량 미리듣기')!.props.onClick as () => void)(); await settle()
    expect(onBeforePreview).toHaveBeenCalledOnce()
    expect(previewKey).toHaveBeenCalledWith(song.id, { semitones: 2, gender: 'm2f', start: 42, duration: 20, tracks: ['mr', 'vocals'], guide: true, guide_db: -6 }, expect.any(AbortSignal))
    expect(iconAction(harness.tree, '미리듣기 멈춤')).toBeDefined()
    expect(audio.sources.map((source) => [source.started, source.stopped])).toEqual([[1, 0]])
    ;(element(harness.tree, (item) => item.props.id === 'guide-level').props.onValueChange as (value: number) => void)(-10); await settle()
    expect(previewKey).toHaveBeenCalledTimes(2)
    expect(previewKey).toHaveBeenLastCalledWith(song.id, expect.objectContaining({ guide_db: -10 }), expect.any(AbortSignal))
    expect(audio.sources.map((source) => [source.started, source.stopped])).toEqual([[1, 1], [1, 0]])
    ;(format(harness.tree, '보컬').props.onChange as (on: boolean) => void)(false); await settle()
    expect(previewKey).toHaveBeenLastCalledWith(song.id, expect.objectContaining({ tracks: ['mr'], guide_db: -10 }), expect.any(AbortSignal))
    ;(iconAction(harness.tree, '미리듣기 멈춤')!.props.onClick as () => void)(); await settle()
    expect(audio.sources[2].stopped).toBe(1)
    expect(iconAction(harness.tree, '가이드 음량 미리듣기')).toBeDefined()
    ;(element(harness.tree, (item) => item.props.id === 'guide-level').props.onValueChange as (value: number) => void)(-12); await settle()
    expect(previewKey).toHaveBeenCalledTimes(3)
    harness.unmount(); harness = undefined
    expect(audio.closed).toBe(1)
  })
  it('가이드 음량은 숫자로도 적을 수 있고 소수 한 자리·-30~6 dB만 받는다', async () => {
    harness = guidedForm(vi.fn())
    await harness.flush()
    const number = () => element(harness!.tree, (item) => item.props['aria-label'] === '가이드 음량 숫자').props
    const level = () => element(harness!.tree, (item) => item.props.id === 'guide-level').props.value
    expect(number()).toMatchObject({ value: -6, min: -30, max: 6, step: 0.5, decimalPlaces: 1, allowNegative: true, showStepButtons: true })
    ;(number().onValueChange as (value: string) => void)('-12.5'); await harness.flush()
    expect([number().value, level()]).toEqual([-12.5, -12.5])
    ;(number().onValueChange as (value: string) => void)('-0'); await harness.flush()
    expect(number().value).toBe('-0')
  })
  it('끝까지 들으면 다시 재생 아이콘으로 돌아온다', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    harness = guidedForm(vi.fn(async () => clip()))
    await harness.flush()
    ;(iconAction(harness.tree, '가이드 음량 미리듣기')!.props.onClick as () => void)(); await settle()
    audio.sources[0].onended?.(); await settle()
    expect(iconAction(harness.tree, '가이드 음량 미리듣기')).toBeDefined()
  })
  it('미리듣기를 만드는 중에 멈추면 늦게 도착한 소리를 틀지 않는다', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    let arrive: (value: PlaybackData) => void = () => {}
    harness = guidedForm(vi.fn(() => new Promise<PlaybackData>((done) => { arrive = done })))
    await harness.flush()
    ;(iconAction(harness.tree, '가이드 음량 미리듣기')!.props.onClick as () => void)(); await settle()
    ;(iconAction(harness.tree, '미리듣기 멈춤')!.props.onClick as () => void)(); await settle()
    arrive(clip()); await settle()
    expect(audio.sources).toEqual([])
    expect(iconAction(harness.tree, '가이드 음량 미리듣기')).toBeDefined()
  })
  it('재생 장치를 깨우는 사이에 멈추면 소리를 틀지 않는다', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    let wake: () => void = () => {}
    audio.resume = () => new Promise<void>((done) => { wake = done })
    harness = guidedForm(vi.fn(async () => clip()))
    await harness.flush()
    ;(iconAction(harness.tree, '가이드 음량 미리듣기')!.props.onClick as () => void)(); await settle()
    ;(iconAction(harness.tree, '미리듣기 멈춤')!.props.onClick as () => void)(); await settle()
    wake(); await settle()
    expect(audio.sources).toEqual([])
    expect(iconAction(harness.tree, '가이드 음량 미리듣기')).toBeDefined()
  })
  it('미리듣기 오류는 멜로디 가이드를 끄면 사라진다', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    harness = guidedForm(vi.fn(async () => { throw new Error('실패') }))
    await harness.flush()
    const alert = () => findElement(harness!.tree, (item) => item.props.role === 'alert' && item.props.children === '가이드 미리듣기를 만들지 못했습니다.')
    ;(iconAction(harness.tree, '가이드 음량 미리듣기')!.props.onClick as () => void)(); await settle()
    expect(alert()).toBeDefined()
    ;(guideCheckbox(harness.tree).props.onChange as (event: object) => void)({ target: { checked: false } }); await settle()
    expect(alert()).toBeUndefined()
  })
  it('보컬과 MR을 골라 보내고, 미리듣는 중에 둘 다 끄면 멈춘다', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    const onExport = vi.fn()
    const previewKey = vi.fn(async () => clip())
    const guided = { ...song, export_defaults: { ...settings, guide: true } }
    harness = new HookHarness(() => useInlineExportHarness({ song: guided, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport, api: { previewKey } as unknown as Api }))
    await harness.flush()
    const pick = async (name: string, on: boolean) => { (format(harness!.tree, name).props.onChange as (on: boolean) => void)(on); await settle() }
    expect([format(harness.tree, '보컬').props.checked, format(harness.tree, 'MR').props.checked]).toEqual([false, true])
    await pick('보컬', true)
    ;(button(harness.tree, '내보내기').props.onClick as () => void)()
    expect(onExport).toHaveBeenLastCalledWith(expect.objectContaining({ tracks: ['mr', 'vocals'] }))
    ;(iconAction(harness.tree, '가이드 음량 미리듣기')!.props.onClick as () => void)(); await settle()
    await pick('MR', false); await pick('보컬', false)
    expect(iconAction(harness.tree, '가이드 음량 미리듣기')!.props).toMatchObject({ disabled: true, reason: '보컬이나 MR을 먼저 선택해 주세요.' })
    expect(audio.sources.every((source) => source.stopped === 1)).toBe(true)
    expect(button(harness.tree, '내보내기').props).toMatchObject({ disabled: true, reason: '보컬이나 MR을 선택해 주세요.' })
  })
  it('소리를 모두 끄고 연습 파일만 골라도 MR로 미리듣고 내보낼 수 있다', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    const previewKey = vi.fn(async () => clip())
    const guided = { ...song, has_lyrics: true, status: { ...song.status, alignment: 'ready' as const }, export_defaults: { ...settings, guide: true } }
    harness = new HookHarness(() => useInlineExportHarness({ song: guided, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: () => {}, api: { previewKey } as unknown as Api }))
    await harness.flush()
    const pick = async (name: string, on: boolean) => { (format(harness!.tree, name).props.onChange as (on: boolean) => void)(on); await settle() }
    await pick('MR', false); await pick('폰용 연습 파일', true); await pick('영상 (MP4)', false)
    expect(button(harness.tree, '내보내기').props.disabled).toBe(false)
    expect(iconAction(harness.tree, '가이드 음량 미리듣기')!.props).toMatchObject({ disabled: false, reason: null })
    ;(iconAction(harness.tree, '가이드 음량 미리듣기')!.props.onClick as () => void)(); await settle()
    expect(previewKey).toHaveBeenLastCalledWith(song.id, expect.objectContaining({ tracks: ['mr'] }), expect.any(AbortSignal))
  })
  it('만들 파일이 바뀌어 들려줄 소리가 달라지면 미리듣기를 멈추고, 그대로면 계속 들려준다', async () => {
    vi.stubGlobal('AudioContext', FakeAudioContext)
    const guided = { ...song, has_lyrics: true, status: { ...song.status, alignment: 'ready' as const }, export_defaults: { ...settings, guide: true, formats: ['mp3', 'boothplay'] as ('mp3' | 'boothplay')[], tracks: ['vocals'] as 'vocals'[] } }
    harness = new HookHarness(() => useInlineExportHarness({ song: guided, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: () => {}, api: { previewKey: vi.fn(async () => clip()) } as unknown as Api }))
    await harness.flush()
    const pick = async (name: string, on: boolean) => { (format(harness!.tree, name).props.onChange as (on: boolean) => void)(on); await settle() }
    ;(iconAction(harness.tree, '가이드 음량 미리듣기')!.props.onClick as () => void)(); await settle()
    await pick('영상 (MP4)', true); await pick('영상 (MP4)', false)
    expect(audio.sources.map((source) => source.stopped)).toEqual([0])
    await pick('음성 (MP3)', false)
    expect(audio.sources.map((source) => source.stopped)).toEqual([1])
    expect(iconAction(harness.tree, '가이드 음량 미리듣기')).toBeDefined()
  })
  it('음표가 없으면 가이드 미리듣기를 누를 수 없다', async () => {
    const noNotes = { ...song, note_count: 0, export_defaults: { ...settings, guide: true } }
    harness = new HookHarness(() => useInlineExportHarness({ song: noNotes, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: () => {}, api: {} as Api }))
    await harness.flush()
    expect(iconAction(harness.tree, '가이드 음량 미리듣기')!.props.disabled).toBe(true)
  })
})
