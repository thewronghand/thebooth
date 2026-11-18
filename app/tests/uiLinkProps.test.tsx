import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Api, Song } from '@/lib/api'
import { findElement, HookHarness, type Element } from './hookHarness'

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  ...await import('./hookHarness')
}))
vi.mock('@/lib/modelsContext', () => ({ useModels: () => ({ models: [] }) }))
vi.mock('@/hooks/useJob', () => ({ useJob: () => ({ snapshot: null, error: null }) }))

import { ExportForm } from '@/features/songs/ExportForm'
import { SongDetail } from '@/features/songs/SongDetail'
import { SongList } from '@/features/songs/SongList'

const song: Song = {
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'none', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null,
  background: null, source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 },
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ko' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
}
const harnesses: HookHarness[] = []
afterEach(() => { for (const harness of harnesses.splice(0)) harness.unmount() })

function link(tree: ReactNode, text: string): Element {
  const result = findElement(tree, (item) => item.props.appearance === 'link' && item.props.children === text)
  if (!result) throw new Error(`링크 버튼이 없습니다: ${text}`)
  return result
}

describe('문장 안 링크 버튼', () => {
  it('다섯 버튼에 라이브러리 색 상속 옵션을 전달한다', async () => {
    const listApi = { listSongs: async () => { throw new Error('목록 오류') } } as unknown as Api
    const list = new HookHarness(() => SongList({ api: listApi, onOpen: () => {}, onPrepare: () => {} }))
    harnesses.push(list)
    await list.flush()

    const getSong = vi.fn().mockResolvedValueOnce(song).mockRejectedValueOnce(new Error('상세 오류'))
    const detailApi = { getSong } as unknown as Api
    const detail = new HookHarness(() => SongDetail({ api: detailApi, id: song.id, visible: true, onBack: () => {}, onPrepare: () => {}, onDeleted: () => {} }))
    harnesses.push(detail)
    await detail.flush()
    const editorElement = findElement(detail.tree, (item) => typeof item.type === 'function' && item.props.song === song)
    if (!editorElement || typeof editorElement.type !== 'function') throw new Error('곡 편집기가 없습니다.')
    const editor = new HookHarness(() => (editorElement.type as (props: Record<string, unknown>) => ReactNode)(editorElement.props))
    harnesses.push(editor)
    await editor.flush()
    await (editorElement.props.refresh as () => Promise<Song | null>)()
    await detail.flush()

    const exportForm = new HookHarness(() => ExportForm({ api: detailApi, song, setSong: () => {}, models: [], busy: false, onPrepare: () => {}, onExport: () => {}, onChange: () => {}, value: { formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box_opacity: 60 } }))
    harnesses.push(exportForm)
    await exportForm.flush()

    const links = [link(list.tree, '준비 화면에서 받기'), link(list.tree, '다시 불러오기'), link(detail.tree, '다시 불러오기'), link(editor.tree, '준비 화면'), link(exportForm.tree, '준비 화면')]
    for (const item of links) {
      expect(item.props.color).toBe('inherit')
      expect(item.props.className ?? '').not.toContain('text-inherit')
    }
    expect(links[0].props.className).toContain('font-semibold')
    expect(links[3].props.className).toContain('font-semibold')
  })
})
