import type { ReactNode } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Api, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (original) => ({ ...await original<typeof import('react')>(), ...await import('./hookHarness') }))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: [] }) }))
vi.mock('@/hooks/useJobs', () => ({ useJobs: () => ({}), useJobRestart: () => () => {} }))
import { StartScreen } from '@/features/start/StartScreen'
import { StartModelStatus } from '@/features/onboarding/StartModelStatus'
import { useInlineExportForm } from './fixtures/exportFormHarness'
import { initialExport } from '@/features/songs/songLogic'
import { songOf, songSource } from './fixtures'

const song = songOf({ id: 'song', title: '곡', unreadable: false, status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null, background: null, source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a', size: 1 }), make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' }, has_lyrics_extra: false, export_defaults: null, last_job: null }) as Song
const harnesses: HookHarness[] = []
afterEach(() => { for (const harness of harnesses.splice(0)) harness.unmount() })
function link(tree: ReactNode, text: string): Element { const result = findElement(tree, (item) => item.props.appearance === 'link' && item.props.children === text); if (!result) throw new Error(`링크가 없습니다: ${text}`); return result }
it('시작 화면과 내보내기의 링크는 문장 색을 상속한다', async () => {
  const api = { recentProjects: async () => { throw new Error('오류') }, legacySongs: async () => [] } as unknown as Api
  const list = new HookHarness(() => StartScreen({ api, busy: false, onNew: () => {}, onOpenDialog: () => {}, onOpenPath: () => {}, onSettings: () => {}, onPrepare: () => {}, legacyDeferred: false, onDeferLegacy: () => {}, onOpenSong: () => {}, onMigratingChange: () => {} }))
  const form = new HookHarness(() => useInlineExportForm({ song, models: [], busy: false, onPrepare: () => {}, onExport: () => {}, value: { ...initialExport(null), formats: ['mp4'] }, onChange: () => {} }))
  const status = new HookHarness(() => StartModelStatus({ onPrepare: () => {} }))
  harnesses.push(list, form, status); await list.flush(); await form.flush(); await status.flush()
  for (const item of [link(status.tree, '환경 설정에서 받기'), link(list.tree, '다시 불러오기'), link(form.tree, '환경 설정')]) expect(item.props.color).toBe('inherit')
})
it('내보내기의 [환경 설정] 링크는 환경 설정에서 해결할 이유(ffmpeg 미설치)에만 붙는다', async () => {
  const checking = new HookHarness(() => useInlineExportForm({ song, models: null, busy: false, onPrepare: () => {}, onExport: () => {}, value: { ...initialExport(null), formats: ['mp4'] }, onChange: () => {} }))
  harnesses.push(checking); await checking.flush()
  expect(findElement(checking.tree, (item) => item.props.appearance === 'link' && item.props.children === '환경 설정')).toBeUndefined()
})
