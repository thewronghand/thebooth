import { afterEach, describe, expect, it, vi } from 'vitest'
import { Modal, Radio, Stepper } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { AlignmentIssues, Api, ExportSettings, Model, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))

import { AlignmentNotice } from '@/features/songs/AlignmentNotice'
import { ExportForm } from '@/features/songs/ExportForm'
import { ExportModal } from '@/features/songs/ExportModal'
import { LyricsEditor } from '@/features/songs/LyricsEditor'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { snapshot } from './fixtures'

const ffmpeg: Model = { id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', license: '', size: 1, installed: true, supported: true }
const song: Song = {
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null,
  background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 },
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
}
const defaults: ExportSettings = { formats: ['mp3', 'mp4'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box_opacity: 60 }
const issue: AlignmentIssues = { kind: 'alignment', reason: 'partial', message: '가사 정렬이 끝까지 되지 않았습니다.', suggestions: ['해당 줄을 확인하세요.'], failed_blocks: [1], suspects: [], resolved_blocks: [], log_path: '/tmp/align-20261118-120000-cli.log' }
let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })

function element(tree: ReactNode, predicate: (item: Element) => boolean): Element {
  const result = findElement(tree, predicate)
  if (!result) throw new Error('요소가 없습니다.')
  return result
}
function button(tree: ReactNode, label: string): Element {
  return element(tree, (item) => item.props.children === label && typeof item.props.onClick === 'function')
}
function modal(tree: ReactNode, title = '내보내기'): Element { return element(tree, (item) => item.type === Modal && item.props.title === title) }
function footerButton(tree: ReactNode, label: string, title = '내보내기'): Element { return button(modal(tree, title).props.footer as ReactNode, label) }
function click(item: Element): void { (item.props.onClick as () => void)() }
function radio(tree: ReactNode, value: string): Element { return element(tree, (item) => item.type === Radio.Item && item.props.value === value) }
function stepNames(tree: ReactNode): string[] { return (element(tree, (item) => item.type === Stepper).props.steps as { label: string }[]).map((step) => step.label) }
function form(tree: ReactNode): Element { return element(tree, (item) => item.type === ExportForm) }

async function mount(value: Song = song, models: Model[] | null = [ffmpeg]) {
  const onClose = vi.fn()
  const onExport = vi.fn(async () => true)
  harness = new HookHarness(() => ExportModal({ api: {} as Api, song: value, setSong: () => {}, models, busy: false, visible: true, error: null, job: { snapshot: null, lastSequence: 0, error: null }, snapshot: null, onClose, onPrepare: () => {}, onMake: async () => {}, onChanged: () => {}, onCancel: () => {}, onExport }))
  await harness.flush()
  return { onClose, onExport }
}

describe('출력 형식 우선 내보내기', () => {
  it('음성은 가사 단계와 입력 없이 설정으로 가고 MP3를 요청한다', async () => {
    const { onExport } = await mount()
    expect(stepNames(harness!.tree)).toEqual(['형식', '설정'])
    expect(findElement(harness!.tree, (item) => item.type === LyricsEditor)).toBeUndefined()
    click(footerButton(harness!.tree, '다음')); await harness!.flush()
    const settings = form(harness!.tree)
    const body = settings.props.value as ExportSettings
    expect(body.formats).toEqual(['mp3'])
    ;(settings.props.onExport as (value: ExportSettings) => void)(body)
    await harness!.flush()
    expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ formats: ['mp3'] }))
  })

  it('영상에서 가사 없이 또는 넣기를 선택하고 정렬 전 다음을 막는다', async () => {
    await mount()
    ;(radio(harness!.tree, 'mp4').props.onChange as () => void)(); await harness!.flush()
    expect(stepNames(harness!.tree)).toEqual(['형식', '가사', '설정'])
    click(footerButton(harness!.tree, '다음')); await harness!.flush()
    ;(radio(harness!.tree, 'include').props.onChange as () => void)(); await harness!.flush()
    expect(footerButton(harness!.tree, '다음').props.disabled).toBe(true)
    expect(findElement(harness!.tree, (item) => item.type === LyricsEditor)).toBeDefined()
    ;(radio(harness!.tree, 'none').props.onChange as () => void)(); await harness!.flush()
    click(footerButton(harness!.tree, '다음')); await harness!.flush()
    expect(form(harness!.tree).props.value).toMatchObject({ formats: ['mp4'], lyrics: false })
  })

  it('옛 기본값의 MP3와 MP4는 영상 및 MP3 동시 출력으로 복원한다', async () => {
    await mount({ ...song, export_defaults: defaults })
    expect(stepNames(harness!.tree)).toEqual(['형식', '가사', '설정'])
    expect(form(harness!.tree).props.value).toMatchObject({ formats: ['mp3', 'mp4'] })
  })

  it('ffmpeg가 없으면 영상 선택을 막고 이유를 보여 준다', async () => {
    await mount(song, [])
    expect(radio(harness!.tree, 'mp4').props.disabled).toBe(true)
    expect(findElement(harness!.tree, (item) => item.props.children === '준비 화면')).toBeDefined()
  })

  it('미해결 실패 줄을 포함한 영상 출력 전에 확인한다', async () => {
    const { onExport } = await mount({ ...song, has_lyrics: true, status: { ...song.status, alignment: 'ready' }, alignment_issues: issue, export_defaults: { ...defaults, lyrics: true } })
    click(footerButton(harness!.tree, '다음')); await harness!.flush()
    click(footerButton(harness!.tree, '다음')); await harness!.flush()
    const settings = form(harness!.tree)
    ;(settings.props.onExport as (value: ExportSettings) => void)(settings.props.value as ExportSettings)
    await harness!.flush()
    expect(modal(harness!.tree, '임시 타이밍 내보내기').props.isOpen).toBe(true)
    expect(modal(harness!.tree, '임시 타이밍 내보내기').props.children).toMatchObject({ props: { children: '1줄이 임시 타이밍입니다. 그대로 내보낼까요?' } })
    expect(onExport).not.toHaveBeenCalled()
    click(footerButton(harness!.tree, '내보내기', '임시 타이밍 내보내기')); await harness!.flush()
    expect(onExport).toHaveBeenCalledOnce()
  })

  it('부분 정렬 상태를 표시하고 같은 곡의 갱신은 확인을 유지하며 해결 상태 변경은 취소한다', async () => {
    let current: Song = { ...song, has_lyrics: true, lyrics_block_count: 4, status: { ...song.status, alignment: 'ready' }, alignment_issues: issue, export_defaults: { ...defaults, lyrics: true } }
    const onExport = vi.fn(async () => true)
    const api = {} as Api
    harness = new HookHarness(() => ExportModal({ api, song: current, setSong: () => {}, models: [ffmpeg], busy: false, visible: true, error: null, job: { snapshot: null, lastSequence: 0, error: null }, snapshot: null, onClose: () => {}, onPrepare: () => {}, onMake: async () => {}, onChanged: () => {}, onCancel: () => {}, onExport }))
    await harness.flush()
    click(footerButton(harness.tree, '다음')); await harness.flush()
    expect(findElement(harness.tree, (item) => item.props.children === '가사 4줄 · 1줄 손으로 맞춰야 함')).toBeDefined()
    expect(element(harness.tree, (item) => item.type === AlignmentNotice).props.issue).toEqual(issue)
    click(footerButton(harness.tree, '다음')); await harness.flush()
    const settings = form(harness.tree)
    ;(settings.props.onExport as (value: ExportSettings) => void)(settings.props.value as ExportSettings)
    await harness.flush()
    current = { ...current, status: { ...current.status } }
    harness.rerender(); await harness.flush()
    expect(modal(harness.tree, '임시 타이밍 내보내기').props.isOpen).toBe(true)
    current = { ...current, alignment_issues: { ...issue, resolved_blocks: [1] } }
    harness.rerender(); await harness.flush()
    expect(modal(harness.tree, '임시 타이밍 내보내기').props.isOpen).toBe(false)
    expect(onExport).not.toHaveBeenCalled()
    click(footerButton(harness.tree, '이전')); await harness.flush()
    expect(findElement(harness.tree, (item) => item.props.children === '가사 4줄 · 정렬 완료')).toBeDefined()
    expect(element(harness.tree, (item) => item.type === AlignmentNotice).props.issue).toBeNull()
  })

  it('같은 줄 수의 가사가 서버에서 바뀌면 열린 확인을 취소한다', async () => {
    let current: Song = { ...song, has_lyrics: true, lyrics_block_count: 4, lyrics_revision: 'old', status: { ...song.status, alignment: 'ready' }, alignment_issues: issue, export_defaults: { ...defaults, lyrics: true } }
    const onExport = vi.fn(async () => true)
    const api = {} as Api
    harness = new HookHarness(() => ExportModal({ api, song: current, setSong: () => {}, models: [ffmpeg], busy: false, visible: true, error: null, job: { snapshot: null, lastSequence: 0, error: null }, snapshot: null, onClose: () => {}, onPrepare: () => {}, onMake: async () => {}, onChanged: () => {}, onCancel: () => {}, onExport }))
    await harness.flush()
    click(footerButton(harness.tree, '다음')); await harness.flush()
    click(footerButton(harness.tree, '다음')); await harness.flush()
    const settings = form(harness.tree)
    ;(settings.props.onExport as (value: ExportSettings) => void)(settings.props.value as ExportSettings)
    await harness.flush()
    expect(modal(harness.tree, '임시 타이밍 내보내기').props.isOpen).toBe(true)
    current = { ...current, lyrics_revision: 'new' }
    harness.rerender(); await harness.flush()
    expect(modal(harness.tree, '임시 타이밍 내보내기').props.isOpen).toBe(false)
    expect(onExport).not.toHaveBeenCalled()
  })

  it('저장하지 않은 가사가 있으면 닫기 전에 확인한다', async () => {
    const { onClose } = await mount({ ...song, export_defaults: { ...defaults, lyrics: true } })
    click(footerButton(harness!.tree, '다음')); await harness!.flush()
    const editor = element(harness!.tree, (item) => item.type === LyricsEditor)
    ;(editor.props.onDirtyChange as (dirty: boolean) => void)(true); await harness!.flush()
    click(footerButton(harness!.tree, '닫기')); await harness!.flush()
    expect(modal(harness!.tree, '가사 편집 닫기').props.isOpen).toBe(true)
    expect(modal(harness!.tree, '가사 편집 닫기').props.children).toMatchObject({ props: { children: '저장하지 않은 가사나 타이밍이 있습니다. 닫을까요?' } })
    expect(onClose).not.toHaveBeenCalled()
    click(footerButton(harness!.tree, '닫기', '가사 편집 닫기')); await harness!.flush()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it.each(['닫기 버튼', 'Esc', 'X'] as const)('저장하지 않은 타이밍이 있으면 %s에서 닫기 전에 확인한다', async (method) => {
    const { onClose } = await mount({ ...song, has_lyrics: true, status: { ...song.status, alignment: 'ready' }, export_defaults: { ...defaults, lyrics: true } })
    click(footerButton(harness!.tree, '다음')); await harness!.flush()
    click(button(harness!.tree, '가사 편집')); await harness!.flush()
    const editor = element(harness!.tree, (item) => item.type === LyricsEditor)
    ;(editor.props.onTimingDirtyChange as (dirty: boolean) => void)(true); await harness!.flush()
    if (method === '닫기 버튼') click(footerButton(harness!.tree, '닫기'))
    else (modal(harness!.tree).props.onClose as () => void)()
    await harness!.flush()
    expect(modal(harness!.tree, '가사 편집 닫기').props.children).toMatchObject({ props: { children: '저장하지 않은 가사나 타이밍이 있습니다. 닫을까요?' } })
    click(footerButton(harness!.tree, '취소', '가사 편집 닫기')); await harness!.flush()
    expect(onClose).not.toHaveBeenCalled()
    click(footerButton(harness!.tree, '닫기')); await harness!.flush()
    click(footerButton(harness!.tree, '닫기', '가사 편집 닫기')); await harness!.flush()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it.each(['가사', '타이밍'] as const)('가사 없이 내보낼 때 저장하지 않은 %s가 있으면 요청 전에 확인한다', async (kind) => {
    const { onClose, onExport } = await mount({ ...song, has_lyrics: true, status: { ...song.status, alignment: 'ready' }, export_defaults: { ...defaults, lyrics: true } })
    click(footerButton(harness!.tree, '다음')); await harness!.flush()
    click(button(harness!.tree, '가사 편집')); await harness!.flush()
    const editor = element(harness!.tree, (item) => item.type === LyricsEditor)
    ;(editor.props[kind === '가사' ? 'onDirtyChange' : 'onTimingDirtyChange'] as (dirty: boolean) => void)(true); await harness!.flush()
    ;(radio(harness!.tree, 'none').props.onChange as () => void)(); await harness!.flush()
    click(footerButton(harness!.tree, '다음')); await harness!.flush()
    const settings = form(harness!.tree)
    const value = settings.props.value as ExportSettings
    expect(value.lyrics).toBe(false)
    ;(settings.props.onExport as (value: ExportSettings) => void)(value); await harness!.flush()
    expect(modal(harness!.tree, '가사 편집 닫기').props.isOpen).toBe(true)
    click(footerButton(harness!.tree, '취소', '가사 편집 닫기')); await harness!.flush()
    expect(onExport).not.toHaveBeenCalled(); expect(onClose).not.toHaveBeenCalled()
    ;(settings.props.onExport as (value: ExportSettings) => void)(value); await harness!.flush()
    click(footerButton(harness!.tree, '내보내기', '가사 편집 닫기')); await harness!.flush()
    expect(onExport).toHaveBeenCalledOnce()
    expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ lyrics: false }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('미저장 타이밍과 임시 타이밍이 함께 있으면 두 확인을 순서대로 거친다', async () => {
    const { onExport } = await mount({ ...song, has_lyrics: true, status: { ...song.status, alignment: 'ready' }, alignment_issues: issue, export_defaults: { ...defaults, lyrics: true } })
    click(footerButton(harness!.tree, '다음')); await harness!.flush()
    click(button(harness!.tree, '가사 편집')); await harness!.flush()
    const editor = element(harness!.tree, (item) => item.type === LyricsEditor)
    ;(editor.props.onTimingDirtyChange as (dirty: boolean) => void)(true); await harness!.flush()
    click(footerButton(harness!.tree, '다음')); await harness!.flush()
    const settings = form(harness!.tree)
    ;(settings.props.onExport as (value: ExportSettings) => void)(settings.props.value as ExportSettings); await harness!.flush()
    click(footerButton(harness!.tree, '내보내기', '가사 편집 닫기')); await harness!.flush()
    expect(modal(harness!.tree, '임시 타이밍 내보내기').props.isOpen).toBe(true)
    click(footerButton(harness!.tree, '취소', '임시 타이밍 내보내기')); await harness!.flush()
    expect(onExport).not.toHaveBeenCalled()
  })

  it('타이밍을 저장해 수정 상태가 사라지면 확인 없이 닫는다', async () => {
    const { onClose } = await mount({ ...song, has_lyrics: true, status: { ...song.status, alignment: 'ready' }, export_defaults: { ...defaults, lyrics: true } })
    click(footerButton(harness!.tree, '다음')); await harness!.flush()
    click(button(harness!.tree, '가사 편집')); await harness!.flush()
    const editor = element(harness!.tree, (item) => item.type === LyricsEditor)
    ;(editor.props.onTimingDirtyChange as (dirty: boolean) => void)(true); await harness!.flush()
    ;(editor.props.onTimingDirtyChange as (dirty: boolean) => void)(false); await harness!.flush()
    click(footerButton(harness!.tree, '닫기')); await harness!.flush()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('실패 문구와 정렬 기록 열기를 표시한다', async () => {
    const showAlignmentLog = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', { thebooth: { showAlignmentLog } })
    harness = new HookHarness(() => AlignmentNotice({ issue }))
    await harness.flush()
    expect(findElement(harness.tree, (item) => item.props.children === issue.message)).toBeDefined()
    click(button(harness.tree, '정렬 기록 열기')); await harness.flush()
    expect(showAlignmentLog).toHaveBeenCalledWith(issue.log_path)
  })

  it('정렬 작업 실패 문구를 진행 영역에 중복 표시하지 않는다', async () => {
    const failed = snapshot({ status: 'failed', error: issue.message, detail: issue })
    harness = new HookHarness(() => SongJobProgress({ state: { snapshot: failed, lastSequence: 0, error: null }, fallback: null, onCancel: () => {} }))
    await harness.flush()
    expect(findElement(harness.tree, (item) => item.props.children === issue.message)).toBeUndefined()
    expect(element(harness.tree, (item) => item.type === AlignmentNotice).props.issue).toEqual(issue)
  })
})
