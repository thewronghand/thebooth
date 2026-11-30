import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ModelDetails, modelFacts } from '@/features/prepare/ModelDetails'
import { ExportForm } from '@/features/songs/ExportForm'
import { initialExport } from '@/features/songs/songLogic'
import type { Model, Song } from '@/lib/api'

const model: Model = { id: 'htdemucs', arch: 'htdemucs', purpose: 'vocal-separation', description: '요약', details: { keeps: '보컬 전체를 빼요.', fits: '독창 위주 곡.', speed: '빠름' }, license: 'MIT', size: 84_025_461, installed: true, supported: true }
const song: Song = {
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null,
  background: null,
  source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 },
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
}

describe('모델 설명', () => {
  it('크기와 잰 속도만 한 줄로 보이고 자세한 설명은 접어 둔다', () => {
    expect(modelFacts(model)).toBe('84MB · 속도 빠름')
    expect(modelFacts({ ...model, details: { ...model.details!, speed: null } })).toBe('84MB')
    expect(modelFacts({ ...model, details: null })).toBe('84MB')
    const html = renderToStaticMarkup(<ModelDetails model={model} />)
    expect(html).toMatch(/^<details\b(?![^>]*\bopen\b)/)
    expect(html).toContain('보컬 전체를 빼요.')
    expect(html).toContain('독창 위주 곡.')
    expect(renderToStaticMarkup(<ModelDetails model={{ ...model, details: null }} />)).toBe('')
  })
})

describe('믹서 값과 내보내기 기본값', () => {
  it('내보내기 전 곡도 믹서에서 저장한 가이드 켜기·키로 시작한다', () => {
    const form = initialExport({ guide: true, guide_level_db: -3, variants: [{ key: -2, gender: 'f2m' }] })
    expect(form).toMatchObject({ guide: true, guide_level_db: -3, variants: [{ key: -2, gender: 'f2m' }] })
    expect(initialExport({ guide: false, variants: null }).variants).toEqual([{ key: 0, gender: null }])
  })

  it('내보내기 설정에 첫 키 안내와 MR 방식 설명을 보인다', () => {
    const form = { ...initialExport(null), output_dir: '/tmp' }
    const html = renderToStaticMarkup(<ExportForm song={song} models={[]} busy={false} onPrepare={() => {}} onExport={() => {}} value={form} onChange={() => {}} />)
    expect(html).toContain('첫 번째 키는 편집기 믹서의 키예요.')
    expect(html).toContain('분리 모델이 만든 반주를 그대로 MR로 써요.')
    const subtract = renderToStaticMarkup(<ExportForm song={song} models={[]} busy={false} onPrepare={() => {}} onExport={() => {}} value={{ ...form, mr_method: 'subtract' }} onChange={() => {}} />)
    expect(subtract).toContain('원곡에서 분리한 보컬을 빼요.')
  })
})
