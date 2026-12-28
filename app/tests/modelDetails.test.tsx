import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ModelDetailList } from '@/features/prepare/ModelDetails'
import { ExportForm } from '@/features/songs/ExportForm'
import { initialExport } from '@/features/songs/songLogic'
import type { Model, Song } from '@/lib/api'
import { exportDefaults, modelOf, songOf, songSource } from './fixtures'

const model: Model = modelOf({ id: 'htdemucs', arch: 'htdemucs', purpose: 'vocal-separation', description: '요약', details: { keeps: '보컬 전체를 빼요.', fits: '독창 위주 곡.', speed: '빠름' }, license: 'MIT', size: 84_025_461, installed: true, supported: true })
const song: Song = songOf({
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null,
  background: null,
  source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 }),
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
})

describe('모델 설명', () => {
  it('하는 일·어울리는 곡을 펼친 목록으로 보이고 설명이 없으면 그리지 않는다', () => {
    const html = renderToStaticMarkup(<ModelDetailList model={model} />)
    expect(html).toMatch(/^<dl\b/)
    expect(html).toContain('보컬 전체를 빼요.')
    expect(html).toContain('독창 위주 곡.')
    expect(renderToStaticMarkup(<ModelDetailList model={{ ...model, details: null }} />)).toBe('')
  })
})

describe('믹서 값과 내보내기 기본값', () => {
  it('내보내기 전 곡도 믹서에서 저장한 가이드 켜기·키로 시작한다', () => {
    const form = initialExport(exportDefaults({ guide: true, guide_level_db: -3, variants: [{ key: -2, gender: 'f2m' }] }))
    expect(form).toMatchObject({ guide: true, guide_level_db: -3, variants: [{ key: -2, gender: 'f2m' }] })
    expect(initialExport(exportDefaults({ guide: false, variants: null })).variants).toEqual([{ key: 0, gender: null }])
  })

  it('내보내기 설정에 MR 방식 설명을 보이고 첫 키 안내 문구는 두지 않는다', () => {
    const form = { ...initialExport(null), output_dir: '/tmp' }
    const html = renderToStaticMarkup(<ExportForm song={song} models={[]} busy={false} onPrepare={() => {}} onExport={() => {}} value={form} onChange={() => {}} />)
    expect(html).not.toContain('첫 번째 키는 편집기 믹서의 키예요.')
    expect(html).not.toContain('<details')
    expect(html).toContain('분리 모델이 만든 반주를 그대로 MR로 써요.')
    const subtract = renderToStaticMarkup(<ExportForm song={song} models={[]} busy={false} onPrepare={() => {}} onExport={() => {}} value={{ ...form, mr_method: 'subtract' }} onChange={() => {}} />)
    expect(subtract).toContain('원곡에서 분리한 보컬을 빼요.')
  })
})
