import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Modal } from '@thewrong/ui'
import type { ReactNode } from 'react'
import type { Api, ExportSettings, Model, Song } from '@/lib/api'
import type { WriteHelp } from '@/lib/folderCheck'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/components/runningCloseToast', () => ({ warnCloseWhileRunning: vi.fn(), useRunningCloseToast: () => vi.fn() }))
const folder = vi.hoisted(() => ({ answer: Promise.resolve(null) as Promise<WriteHelp | null> }))
vi.mock('@/lib/folderCheck', () => ({ checkFolder: () => folder.answer }))
vi.mock('@/lib/bridge', () => ({ bridge: () => ({ getFolderSettings: async () => ({ projectFolder: null, exportFolder: null }) }) }))
import { ExportModal } from '@/features/songs/ExportModal'
import { ExportForm } from '@/features/songs/ExportForm'
import { alignmentIssues, exportedDefaults, modelOf, songOf, songSource } from './fixtures'

const ffmpeg: Model = modelOf({ id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', details: null, license: '', size: 1, installed: true, supported: true })
const defaults = exportedDefaults({ formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1920x1080', background: 'solid', box: true, box_opacity: 75 })
const song: Song = songOf({ id: 'song', title: '곡', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: defaults, last_job: null, alignment_issues: alignmentIssues({ kind: 'alignment', reason: 'partial', message: '확인', suggestions: [], failed_blocks: [1], suspects: [], resolved_blocks: [], log_path: null }) })
function element(tree: ReactNode, test: (item: Element) => boolean): Element { const value = findElement(tree, test); if (!value) throw new Error('요소가 없습니다.'); return value }
const confirmOpen = (tree: ReactNode) => element(tree, (item) => item.type === Modal && item.props.title === '임시 타이밍 내보내기').props.open

let harness: HookHarness | undefined
let state: { visible: boolean; busy: boolean }
beforeEach(() => { state = { visible: true, busy: false }; folder.answer = Promise.resolve(null) })
afterEach(() => { harness?.unmount(); harness = undefined })

async function exportWithUnresolvedTiming(): Promise<void> {
  harness = new HookHarness(() => ExportModal({ song, models: [ffmpeg], busy: state.busy, visible: state.visible, error: null, job: { snapshot: null, lastSequence: 0, error: null }, snapshot: null, variants: [], onClose: () => {}, onPrepare: () => {}, onCancel: () => {}, onExport: async () => true, api: {} as Api }))
  await harness.flush()
  const form = element(harness.tree, (item) => item.type === ExportForm)
  ;(form.props.onExport as (value: ExportSettings) => void)(form.props.value as ExportSettings)
}
async function settle(): Promise<void> { for (let i = 0; i < 4; i += 1) await harness!.flush() }

describe('내보내기 확인 창과 창 열림 상태', () => {
  it.each(['visible', 'busy'] as const)('확인 창이 열린 채 %s 때문에 내보낼 수 없게 되면 확인 창을 닫는다', async (cause) => {
    await exportWithUnresolvedTiming(); await settle()
    expect(confirmOpen(harness!.tree)).toBe(true)
    if (cause === 'visible') state.visible = false; else state.busy = true
    harness!.rerender(); await settle()
    expect(confirmOpen(harness!.tree)).toBe(false)
  })

  it.each(['visible', 'busy'] as const)('내보낼 수 없는 동안 뜬 확인 창은 %s가 돌아와도 남는다', async (cause) => {
    let answerFolder: (value: WriteHelp | null) => void = () => {}
    folder.answer = new Promise((resolve) => { answerFolder = resolve })
    await exportWithUnresolvedTiming(); await settle()
    if (cause === 'visible') state.visible = false; else state.busy = true
    harness!.rerender(); await settle()
    answerFolder(null); await settle()
    expect(confirmOpen(harness!.tree)).toBe(true)
    if (cause === 'visible') state.visible = true; else state.busy = false
    harness!.rerender(); await settle()
    expect(confirmOpen(harness!.tree)).toBe(true)
  })
})
