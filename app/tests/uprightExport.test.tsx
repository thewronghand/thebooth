import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { SegmentedControl } from '@thewrong/ui'
import { LockTip } from '@/components/LockTip'
import { Monitor } from '@/features/editor/Monitor'
import { ExportForm } from '@/features/songs/ExportForm'
import { ExportModal } from '@/features/songs/ExportModal'
import { ExportPreview, previewScene } from '@/features/songs/ExportPreview'
import { exportScreen, videoSummary } from '@/features/songs/exportScreen'
import { initialExport } from '@/features/songs/songLogic'
import type { Api, ExportSettings, Model, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'
import { useInlineExportForm } from './fixtures/exportFormHarness'
import { exportDefaults, modelOf, songOf, songSource } from './fixtures'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))

const ffmpeg: Model = modelOf({ id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', details: null, license: '', size: 1, installed: true, supported: true })
const song: Song = songOf({
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false, note_count: 3,
  status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null,
  background: { filename: 'background.png', original_name: '사진.png' },
  source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 }),
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' }, has_lyrics_extra: false, last_job: null,
  export_defaults: exportDefaults({ formats: ['mp4'], resolution: '1920x1080', background: 'image', square_view: 'radar', output_dir: '/tmp', output_dir_picked: true })
})
const api = {} as Api
let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })
function element(tree: ReactNode, predicate: (item: Element) => boolean): Element { const item = findElement(tree, predicate); if (!item) throw new Error('요소가 없습니다.'); return item }

describe('내보낼 영상의 방향', () => {
  function form(formats: ExportSettings['formats'], orientation?: 'landscape' | 'portrait', onExport = vi.fn()) {
    harness = new HookHarness(() => useInlineExportForm({ song, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport, value: { ...initialExport(song.export_defaults), formats }, onChange: () => {}, orientation, api, scene: 7 }))
    return harness
  }
  const choice = () => element(harness!.tree, (item) => item.type === SegmentedControl && item.props['aria-label'] === '영상 방향')

  it('MP4를 고르지 않으면 잠그고 이유를 달며, 미리보기는 잠긴 채 남기고 가로로 보낸다', async () => {
    const onExport = vi.fn()
    await form(['mp3'], 'portrait', onExport).flush()
    expect(choice().props).toMatchObject({ disabled: true, value: 'landscape' })
    expect(element(harness!.tree, (item) => item.type === LockTip && findElement(item.props.children as ReactNode, (child) => child.type === SegmentedControl) !== undefined).props.reason).toBe('영상 (MP4)를 고르면 정할 수 있습니다.')
    expect(element(harness!.tree, (item) => item.type === ExportPreview).props.orientation).toBe('landscape')
    expect(element(harness!.tree, (item) => item.type === 'fieldset' && item.props['aria-label'] === '화면').props.disabled).toBe(true)
    ;(element(harness!.tree, (item) => item.props.children === '내보내기').props.onClick as () => void)()
    expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ orientation: 'landscape' }))
  })
  it('화면은 쓰지만 영상을 만들지 않으면 방향만 흐리게 한다', async () => {
    const dim = async (formats: ExportSettings['formats']) => { await form(formats).flush(); const { className } = choice().props; harness!.unmount(); return className }
    expect([await dim(['boothplay']), await dim(['mp3']), await dim(['mp4'])]).toEqual(['opacity-50', undefined, undefined])
  })
  it('세로를 고르면 세로 크기와 화면을 요약하고, 그 방향으로 미리 보고 내보낸다', async () => {
    const onExport = vi.fn()
    await form(['mp4', 'mp3'], 'portrait', onExport).flush()
    expect(choice().props).toMatchObject({ disabled: false, value: 'portrait' })
    expect(findElement(harness!.tree, (item) => item.props.children === '1080×1920')).toBeDefined()
    expect(element(harness!.tree, (item) => item.type === ExportPreview).props).toMatchObject({ orientation: 'portrait', position: 7 })
    ;(element(harness!.tree, (item) => item.props.children === '내보내기').props.onClick as () => void)()
    expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ orientation: 'portrait', resolution: '1920x1080' }))
  })
  it('창은 늘 가로로 열리고, 고른 방향은 곡 설정에 섞이지 않는다', async () => {
    vi.stubGlobal('window', { thebooth: { getFolderSettings: async () => ({}) } })
    harness = new HookHarness(() => ExportModal({ song, models: [ffmpeg], busy: false, visible: true, error: null, job: { snapshot: null, lastSequence: 0, error: null }, snapshot: null, variants: [], onClose: () => {}, onPrepare: () => {}, onCancel: () => {}, onExport: async () => true, playhead: { position: 0, duration: 90 } }))
    await harness.flush()
    const shown = () => element(harness!.tree, (item) => item.type === ExportForm).props
    expect(shown()).toMatchObject({ orientation: 'landscape', scene: 30 })
    ;(shown().onOrientation as (way: string) => void)('portrait'); await harness.flush()
    expect(shown().orientation).toBe('portrait')
    expect(shown().value).not.toHaveProperty('orientation')
  })
})

describe('내보내기 미리보기', () => {
  it('창을 연 순간의 장면을 쓰고, 처음이면 곡의 3분의 1을 쓴다', () => {
    expect([previewScene(12.5, 90), previewScene(0, 90), previewScene(0, 0)]).toEqual([12.5, 30, 0])
  })
  it('재생하지 않고, 저장된 가사 시각과 고른 첫 키로 그 방향의 화면을 보인다', async () => {
    const form: ExportSettings = { ...initialExport(song.export_defaults), variants: [{ key: -2, gender: 'm2f' }, { key: 4, gender: null }], lyrics: false }
    harness = new HookHarness(() => ExportPreview({ api, song, form, orientation: 'portrait', position: 12.5 }))
    await harness.flush()
    const { key, props } = element(harness.tree, (item) => item.type === Monitor) as Element & { key: string }
    expect(key).toBe('portrait')
    expect(props).toMatchObject({ playing: false, position: 12.5, draft: [], semitones: 3, reloadKey: null, fill: true, still: true, settings: { layout: 'panel', boxTone: 'light', sixthView: 'spectrum', lyrics: false } })
    expect((props.audio as { current: { currentTime: number } }).current.currentTime).toBe(12.5)
  })
  it('가로는 저장된 가로 화면, 세로는 저장된 세로 화면이다', () => {
    const form: ExportSettings = { ...initialExport(song.export_defaults), layout: 'collage', portrait: { layout: 'duo', box_tone: 'dark', lyric_scale: 80 } }
    expect(exportScreen(song, form, 'landscape')).toMatchObject({ layout: 'collage', squareView: 'radar', lyrics: true })
    expect(exportScreen(song, form, 'portrait')).toMatchObject({ layout: 'duo', boxTone: 'dark', lyricScale: 80, lyrics: true })
    const { theme, details } = videoSummary(song, form, 'portrait')
    expect(theme).toMatch(/Dark$/)
    expect(details).toEqual(expect.arrayContaining([{ label: '레이아웃', value: '그림 두 칸' }, { label: '가사', value: '80%' }]))
  })
  it('사진이나 영상을 넣은 세로 칸은 요약에서 비주얼라이저로 세지 않는다', () => {
    const filled: Song = { ...song, slot_media: { square: { filename: 'slot-square-1.png', original_name: '바다.png', kind: 'image' } } }
    const form = initialExport(song.export_defaults)
    const drawn = (current: Song) => videoSummary(current, form, 'portrait').details.find(({ label }) => label === '비주얼라이저')?.value
    expect(drawn(song)).toContain('Radar')
    expect(drawn(filled)).not.toContain('Radar')
  })
})
