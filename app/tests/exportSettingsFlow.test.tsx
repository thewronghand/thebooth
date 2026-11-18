import { afterEach, describe, expect, it, vi } from 'vitest'
import { Checkbox } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { Api, ExportSettings, Model, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'
import { useExportFormHarness } from './fixtures/exportFormHarness'

vi.mock('react', async (importOriginal) => ({ ...await importOriginal<typeof import('react')>(), ...await import('./hookHarness') }))

const ffmpeg: Model = { id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', license: '', size: 1, installed: true, supported: true }
const settings: ExportSettings = { formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box_opacity: 60, lyrics: false }
const song: Song = { id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, unreadable: false, job: null, background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 }, make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: settings, last_job: null }
let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined })
function element(tree: ReactNode, predicate: (item: Element) => boolean): Element { const item = findElement(tree, predicate); if (!item) throw new Error('요소가 없습니다.'); return item }
function button(tree: ReactNode, text: string): Element { return element(tree, (item) => item.props.children === text && typeof item.props.onClick === 'function') }

describe('영상 내보내기 설정', () => {
  it('가사 없는 영상의 박스를 감추고 같은 키 MP3를 추가한다', async () => {
    const onExport = vi.fn()
    harness = new HookHarness(() => useExportFormHarness({ api: {} as Api, song, setSong: () => {}, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport }))
    await harness.flush()
    expect(findElement(harness.tree, (item) => item.props.id === 'export-resolution')).toBeDefined()
    expect(findElement(harness.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes('자막 박스'))).toBeUndefined()
    const label = element(harness.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes('같은 키로 MP3도 함께 만들기'))
    const checkbox = element(label.props.children as ReactNode, (item) => item.type === Checkbox.Line)
    ;(checkbox.props.onChange as (event: object) => void)({ target: { checked: true } }); await harness.flush()
    ;(button(harness.tree, '내보내기').props.onClick as () => void)()
    expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ formats: ['mp3', 'mp4'], lyrics: false }))
  })
  it('음성 설정에는 영상 전용 항목이 없다', async () => {
    const audioSong = { ...song, export_defaults: { ...settings, formats: ['mp3'] as ('mp3' | 'mp4')[] } }
    harness = new HookHarness(() => useExportFormHarness({ api: {} as Api, song: audioSong, setSong: () => {}, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: () => {} }))
    await harness.flush()
    expect(findElement(harness.tree, (item) => item.props.id === 'export-resolution')).toBeUndefined()
    expect(findElement(harness.tree, (item) => Array.isArray(item.props.children) && item.props.children.includes('같은 키로 MP3도 함께 만들기'))).toBeUndefined()
  })
})
