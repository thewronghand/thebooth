import { Checkbox, Radio } from '@thewrong/ui'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApi, type Api, type ExportSettings, type Model, type Song } from '@/lib/api'
import { isSourceFile, SOURCE_EXTENSIONS } from '@/features/songs/songSetup'
import { exportProblem, selectedBackground } from '@/features/songs/songLogic'
import { findElement, HookHarness } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))
import { ExportForm } from '@/features/songs/ExportForm'

const ffmpeg: Model = { id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', license: '', size: 1, installed: true, supported: true }
const defaults: ExportSettings = { formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box: null, box_opacity: 60 }
const base: Song = {
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null,
  background: null, source: { filename: 'source.mp4', original_name: 'source.mp4', sha256: 'a'.repeat(64), size: 1, video: true },
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' },
  has_lyrics_extra: false, export_defaults: defaults, last_job: null
}

afterEach(() => { vi.unstubAllGlobals() })

function byText(node: ReactNode, text: string) {
  return findElement(node, (element) => element.props.children === text)
}
function radio(node: ReactNode, value: string) {
  return findElement(node, (element) => element.type === Radio.Item && element.props.name === 'video-background' && element.props.value === value)
}
function exportButton(node: ReactNode) {
  return findElement(node, (element) => element.props.children === '내보내기' && typeof element.props.onClick === 'function')
}
function box(node: ReactNode) {
  const label = findElement(node, (element) => element.type === 'label' && Array.isArray(element.props.children) && element.props.children.includes('자막 박스'))
  return findElement(label?.props.children as ReactNode, (element) => element.type === Checkbox.Line)
}

describe('영상 원본 내보내기', () => {
  it('선택한 배경에 맞춰 자동 박스, 이미지 검증과 요청을 갱신한다', async () => {
    let current = base
    let request: ExportSettings | undefined
    vi.stubGlobal('window', { thebooth: { getSongBackground: async () => null } })
    const harness = new HookHarness(() => ExportForm({ api: {} as Api, song: current, setSong: (song) => { current = song }, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: (form) => { request = form } }))
    await harness.flush()
    expect(radio(harness.tree, 'source')?.props.checked).toBe(true)
    expect(radio(harness.tree, 'image')?.props.checked).toBe(false)
    expect(radio(harness.tree, 'solid')?.props.checked).toBe(false)
    expect(byText(harness.tree, '원본 영상에 가사·자막이 들어 있으면 겹쳐 보입니다.')).toBeDefined()
    expect(box(harness.tree)?.props.checked).toBe(true)
    ;(exportButton(harness.tree)?.props.onClick as () => void)()
    expect(request?.background).toBeUndefined()
    ;(radio(harness.tree, 'solid')?.props.onChange as () => void)()
    await harness.flush()
    expect(box(harness.tree)?.props.checked).toBe(false)
    ;(radio(harness.tree, 'image')?.props.onChange as () => void)()
    await harness.flush()
    expect(box(harness.tree)?.props.checked).toBe(true)
    expect(byText(harness.tree, '배경 이미지를 먼저 선택해 주세요.')).toBeDefined()
    expect(exportButton(harness.tree)?.props.disabled).toBe(true)
    expect(byText(harness.tree, '이미지 선택')).toBeDefined()
    ;(box(harness.tree)?.props.onChange as (event: { target: { checked: boolean } }) => void)({ target: { checked: false } })
    ;(radio(harness.tree, 'source')?.props.onChange as () => void)()
    await harness.flush()
    expect(box(harness.tree)?.props.checked).toBe(false)
    current = { ...current, background: { filename: 'background.png', original_name: '사진.png' } }
    ;(radio(harness.tree, 'image')?.props.onChange as () => void)()
    harness.rerender()
    await harness.flush()
    expect(byText(harness.tree, '배경 이미지를 먼저 선택해 주세요.')).toBeUndefined()
    expect(exportButton(harness.tree)?.props.disabled).toBe(false)
    ;(exportButton(harness.tree)?.props.onClick as () => void)()
    expect(request).toMatchObject({ background: 'image', box: false, formats: ['mp4'] })
    const fetchSpy = vi.fn(async () => new Response('{"job_id":"job-1"}', { status: 202 }))
    vi.stubGlobal('fetch', fetchSpy)
    await createApi({ baseUrl: 'http://127.0.0.1:8000', token: 'test' }).exportSong(base.id, request!)
    const [, sent] = fetchSpy.mock.calls[0] as unknown as [URL, RequestInit]
    expect(JSON.parse(String(sent.body))).toMatchObject({ background: 'image', box: false })
    harness.unmount()
  })
  it('오디오 원본에는 기존 이미지 컨트롤만 표시하고 MP4를 끄면 영상 설정을 비활성화한다', async () => {
    const song: Song = { ...base, source: { ...base.source, video: false }, export_defaults: { ...defaults, formats: ['mp3'] } }
    const harness = new HookHarness(() => ExportForm({ api: {} as Api, song, setSong: () => {}, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: () => {} }))
    await harness.flush()
    expect(radio(harness.tree, 'source')).toBeUndefined()
    expect(byText(harness.tree, '단색 배경')).toBeDefined()
    expect(byText(harness.tree, '이미지 선택')?.props.disabled).toBe(true)
    expect(box(harness.tree)?.props.checked).toBe(false)
    harness.unmount()
  })
  it('파일 선택과 끌어놓기는 같은 확장자 목록을 사용한다', () => {
    for (const extension of SOURCE_EXTENSIONS) expect(isSourceFile(`input.${extension.toUpperCase()}`)).toBe(true)
    expect(isSourceFile('input.txt')).toBe(false)
    expect(isSourceFile('mp4')).toBe(false)
  })
  it('오디오 곡에 저장된 원본 영상 선택은 자동 배경으로 돌린다', async () => {
    const song: Song = { ...base, source: { ...base.source, video: false }, export_defaults: { ...defaults, background: 'source' } }
    expect(exportProblem(song, song.export_defaults!, [ffmpeg])).toContain('원본 영상')
    expect(selectedBackground(song.export_defaults!, song)).toBe('solid')
    expect(selectedBackground(song.export_defaults!, { ...song, background: { filename: 'background.png', original_name: '사진.png' } })).toBe('image')
    let request: ExportSettings | undefined
    const harness = new HookHarness(() => ExportForm({ api: {} as Api, song, setSong: () => {}, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: (form) => { request = form } }))
    await harness.flush()
    expect(box(harness.tree)?.props.checked).toBe(false)
    expect(exportButton(harness.tree)?.props.disabled).toBe(false)
    ;(exportButton(harness.tree)?.props.onClick as () => void)()
    expect(request?.background).toBeUndefined()
    harness.unmount()
  })
})
