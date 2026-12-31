import { afterEach, describe, expect, it, vi } from 'vitest'
import { Checkbox, Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { ExportSettings, Model, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'
import { alignmentIssues, exportDefaults, exportedDefaults, modelOf, snapshot, songOf, songSource } from './fixtures'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
const warn = vi.hoisted(() => vi.fn())
vi.mock('@/components/runningCloseToast', () => ({ warnCloseWhileRunning: warn, useRunningCloseToast: () => warn }))
vi.mock('@/lib/bridge', () => ({ bridge: () => ({ getFolderSettings: async () => ({ projectFolder: null, exportFolder: null }) }) }))
import { LockTip } from '@/components/LockTip'
import { ExportModal } from '@/features/songs/ExportModal'
import { ExportForm } from '@/features/songs/ExportForm'
import { SongJobProgress } from '@/features/songs/SongJobProgress'
import { initialExport } from '@/features/songs/songLogic'

const ffmpeg: Model = modelOf({ id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', details: null, license: '', size: 1, installed: true, supported: true })
const defaults = exportedDefaults({ formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1920x1080', background: 'solid', box: true, box_opacity: 75 })
const song: Song = songOf({ id: 'song', title: '곡', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: defaults, last_job: null })
let harness: HookHarness | undefined
afterEach(() => { harness?.unmount(); harness = undefined; vi.unstubAllGlobals() })
function element(tree: ReactNode, test: (item: Element) => boolean): Element { const value = findElement(tree, test); if (!value) throw new Error('요소가 없습니다.'); return value }
function button(tree: ReactNode, text: string): Element { return element(tree, (item) => item.props.children === text && typeof item.props.onClick === 'function') }
function modal(tree: ReactNode, title: string): Element { return element(tree, (item) => item.type === Modal && item.props.title === title) }
function click(item: Element): void { (item.props.onClick as () => void)() }
function footer(tree: ReactNode, label: string, title = '내보내기'): Element { return button(modal(tree, title).props.footer as ReactNode, label) }

describe('내보내기 흐름', () => {
  it('단계 없이 한 화면에서 형식·설정을 고르고 내보낸 뒤 창을 유지한다', async () => {
    const onClose = vi.fn(); const onCancel = vi.fn(); const onExport = vi.fn(async () => true)
    harness = new HookHarness(() => ExportModal({ song, models: [ffmpeg], busy: false, visible: true, error: null, job: { snapshot: null, lastSequence: 0, error: null }, snapshot: null, variants: [], onClose, onPrepare: () => {}, onCancel, onExport }))
    await harness.flush()
    expect(findElement(modal(harness.tree, '내보내기').props.footer as ReactNode, (item) => item.props.children === '다음')).toBeUndefined()
    expect(modal(harness.tree, '내보내기').props.widthPx).toBe(560)
    const form = element(harness.tree, (item) => item.type === ExportForm)
    expect(form.props.value).toMatchObject({ formats: ['mp4'], resolution: '1920x1080', box_opacity: 75, lyrics: true, file_name: '곡' })
    ;(form.props.onExport as (value: ExportSettings) => void)(form.props.value as ExportSettings); await harness.flush()
    expect(onExport).toHaveBeenCalledOnce(); expect(onClose).not.toHaveBeenCalled()
    expect(findElement(harness.tree, (item) => item.type === SongJobProgress)).toBeDefined()
    click(footer(harness.tree, '닫기')); expect(onClose).toHaveBeenCalledOnce(); expect(onCancel).not.toHaveBeenCalled()
  })
  it('진행 중 작업과 마지막 결과로 다시 열고 결과 뒤 새 내보내기를 시작한다', async () => {
    const done = snapshot({ kind: 'export', status: 'done', result: { variants: [{ label: '원키', paths: { mp3: '/tmp/a.mp3' } }] } })
    let current: Song = { ...song, job: { job_id: done.id, kind: 'export', status: 'running' } }
    let job = { ...done, status: 'running' as const }
    harness = new HookHarness(() => ExportModal({ song: current, models: [ffmpeg], busy: false, visible: true, error: null, job: { snapshot: job, lastSequence: 0, error: null }, snapshot: job, variants: [], onClose: () => {}, onPrepare: () => {}, onCancel: () => {}, onExport: async () => true }))
    await harness.flush()
    expect(findElement(harness.tree, (item) => item.type === SongJobProgress)).toBeDefined()
    expect(findElement(modal(harness.tree, '내보내기').props.footer as ReactNode, (item) => item.props.children === '새로 내보내기')).toBeUndefined()
    current = { ...song, last_job: done }; job = done as typeof job
    harness.rerender(); await harness.flush()
    click(footer(harness.tree, '새로 내보내기')); await harness.flush()
    expect(element(harness.tree, (item) => item.type === ExportForm)).toBeDefined()
  })
  it('내보내기 중에 닫으려 하면 바로 닫지 않고 경고 토스트로 닫기·취소를 고르게 한다', async () => {
    warn.mockClear()
    const running = snapshot({ kind: 'export', status: 'running' })
    const current: Song = { ...song, job: { job_id: running.id, kind: 'export', status: 'running' } }
    const onClose = vi.fn(); const onCancel = vi.fn()
    harness = new HookHarness(() => ExportModal({ song: current, models: [ffmpeg], busy: false, visible: true, error: null, job: { snapshot: running, lastSequence: 0, error: null }, snapshot: running, variants: [], onClose, onPrepare: () => {}, onCancel, onExport: async () => true }))
    await harness.flush()
    click(footer(harness.tree, '닫기'))
    ;(modal(harness.tree, '내보내기').props.onClose as () => void)()
    expect(onClose).not.toHaveBeenCalled(); expect(warn).toHaveBeenCalledTimes(2)
    expect(warn.mock.calls[0][0]).toMatchObject({ label: '내보내기', onClose, onCancelJob: onCancel })
  })
  it('내보내기 버튼은 모달 푸터 자리로 보낸다', async () => {
    harness = new HookHarness(() => ExportModal({ song, models: [ffmpeg], busy: false, visible: true, error: null, job: { snapshot: null, lastSequence: 0, error: null }, snapshot: null, variants: [], onClose: () => {}, onPrepare: () => {}, onCancel: () => {}, onExport: async () => true }))
    await harness.flush()
    expect(findElement(modal(harness.tree, '내보내기').props.footer as ReactNode, (item) => typeof item.props.ref === 'function')).toBeDefined()
    expect(element(harness.tree, (item) => item.type === ExportForm).props).toHaveProperty('actionsTarget')
  })
  it('proxy가 진행 중이어도 마지막 내보내기 결과를 다시 보여 준다', async () => {
    const done = snapshot({ id: 'export', kind: 'export', status: 'done' })
    const proxy = snapshot({ id: 'proxy', kind: 'proxy', status: 'running' })
    const current: Song = { ...song, job: { job_id: proxy.id, kind: 'proxy', status: 'running' }, last_job: done, last_proxy_job: proxy }
    harness = new HookHarness(() => ExportModal({ song: current, models: [ffmpeg], busy: false, visible: true, error: null, job: { snapshot: proxy, lastSequence: 0, error: null }, snapshot: proxy, variants: [], onClose: () => {}, onPrepare: () => {}, onCancel: () => {}, onExport: async () => true }))
    await harness.flush()
    expect(element(harness.tree, (item) => item.type === SongJobProgress).props.fallback).toEqual(done)
  })
  it('미해결 임시 타이밍은 가사 포함 시 확인하며 대상이 바뀌면 취소한다', async () => {
    let current: Song = { ...song, alignment_issues: alignmentIssues({ kind: 'alignment', reason: 'partial', message: '확인', suggestions: [], failed_blocks: [1], suspects: [], resolved_blocks: [], log_path: null }) }
    const onExport = vi.fn(async () => true)
    harness = new HookHarness(() => ExportModal({ song: current, models: [ffmpeg], busy: false, visible: true, error: null, job: { snapshot: null, lastSequence: 0, error: null }, snapshot: null, variants: [], onClose: () => {}, onPrepare: () => {}, onCancel: () => {}, onExport }))
    await harness.flush()
    const form = element(harness.tree, (item) => item.type === ExportForm)
    ;(form.props.onExport as (value: ExportSettings) => void)(form.props.value as ExportSettings); await harness.flush()
    expect(modal(harness.tree, '임시 타이밍 내보내기').props.open).toBe(true)
    current = { ...current, alignment_issues: { ...current.alignment_issues!, resolved_blocks: [1] } }
    harness.rerender(); await harness.flush()
    expect(modal(harness.tree, '임시 타이밍 내보내기').props.open).toBe(false)
    expect(onExport).not.toHaveBeenCalled()
  })
  it('가사가 준비되지 않으면 가사 포함을 꺼 두고 이유를 달며, 정렬된 곡은 화면 값을 요약한다', async () => {
    let current = song
    harness = new HookHarness(() => ExportForm({ song: current, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport: () => {}, value: initialExport(current.export_defaults), onChange: () => {} }))
    await harness.flush()
    const lyrics = () => {
      const lock = element(harness!.tree, (item) => item.type === LockTip && findElement(item.props.children as ReactNode, (child) => Array.isArray(child.props.children) && child.props.children.includes('가사 포함')) !== undefined)
      const { checked, disabled } = element(lock, (item) => item.type === Checkbox.Line).props
      return { checked, disabled, reason: lock.props.reason }
    }
    expect(lyrics()).toEqual({ checked: true, disabled: false, reason: null })
    expect(findElement(harness.tree, (item) => typeof item.props.children === 'string' && item.props.children.startsWith('1920×1080 · '))).toBeDefined()
    current = { ...song, has_lyrics: false, status: { ...song.status, alignment: 'none' } }
    harness.rerender(); await harness.flush()
    expect(lyrics()).toEqual({ checked: false, disabled: true, reason: "가사는 편집기 '가사' 탭에서 넣을 수 있습니다." })
    current = { ...song, status: { ...song.status, alignment: 'stale' } }
    harness.rerender(); await harness.flush()
    expect(lyrics()).toEqual({ checked: false, disabled: true, reason: "가사 정렬이 끝나지 않아 가사 없이 내보냅니다. 편집기 '가사' 탭에서 고칠 수 있습니다." })
  })
  it('화면 값만 저장된 곡도 나머지 내보내기 기본값을 유지한다', () => {
    expect(initialExport(exportDefaults({ resolution: '1920x1080', box_opacity: 80 }))).toMatchObject({ formats: ['mp3'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, output_dir: '', resolution: '1920x1080', box_opacity: 80 })
  })
  it.each([[null, true], [true, true], [false, false]] as const)('정렬된 곡에서 가사 기본값 %s를 %s로 복원한다', async (saved, expected) => {
    const current: Song = songOf({ ...song, export_defaults: { ...defaults, lyrics: saved } })
    harness = new HookHarness(() => ExportModal({ song: current, models: [ffmpeg], busy: false, visible: true, error: null, job: { snapshot: null, lastSequence: 0, error: null }, snapshot: null, variants: [], onClose: () => {}, onPrepare: () => {}, onCancel: () => {}, onExport: async () => true }))
    await harness.flush()
    expect((element(harness.tree, (item) => item.type === ExportForm).props.value as ExportSettings).lyrics).toBe(expected)
  })
  it.each(['mp3', 'mp4'] as const)('가사 정렬 전 %s 요청은 가사를 제외한다', async (format) => {
    const unaligned: Song = { ...song, status: { ...song.status, alignment: 'stale' } }
    const onExport = vi.fn()
    const form = { ...initialExport(unaligned.export_defaults), formats: [format], lyrics: true }
    harness = new HookHarness(() => ExportForm({ song: unaligned, models: [ffmpeg], busy: false, onPrepare: () => {}, onExport, value: form, onChange: () => {} }))
    await harness.flush(); const submit = button(harness.tree, '내보내기'); expect(submit.props.disabled).toBe(false)
    click(submit); expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ formats: [format], lyrics: false }))
  })
})
