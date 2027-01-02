import { describe, expect, it } from 'vitest'
import { type Model, type Song } from '@/lib/api'
import { isSourceFile, SOURCE_EXTENSIONS } from '@/features/songs/songSetup'
import { exportProblem, initialExport, selectedBackground } from '@/features/songs/songLogic'
import { exportedDefaults, modelOf, songOf } from './fixtures'

const ffmpeg: Model = modelOf({ id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', details: null, license: '', size: 1, installed: true, supported: true })
const defaults = exportedDefaults({ formats: ['mp4'], variants: [{ key: 0, gender: null }], guide: false, guide_level_db: -6, mr_method: 'stems', save_vocals: false, output_dir: '/tmp', resolution: '1280x720', box: null, box_opacity: 60 })
const source = { filename: 'source.mp4', original_name: 'source.mp4', sha256: 'a'.repeat(64), size: 1, video: true }
const base: Song = songOf({
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null,
  background: null, source,
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' },
  has_lyrics_extra: false, export_defaults: defaults, last_job: null
})

describe('영상 원본 내보내기', () => {
  it('파일 선택과 끌어놓기는 같은 확장자 목록을 사용한다', () => {
    for (const extension of SOURCE_EXTENSIONS) expect(isSourceFile(`input.${extension.toUpperCase()}`)).toBe(true)
    expect(isSourceFile('input.txt')).toBe(false)
    expect(isSourceFile('mp4')).toBe(false)
  })
  it('오디오 곡의 원본 영상 선택은 자동 배경으로 돌린다', () => {
    const song: Song = songOf({ ...base, source: { ...source, video: false }, export_defaults: { ...defaults, background: 'source' } })
    expect(exportProblem(song, { ...initialExport(defaults), background: 'source' }, [ffmpeg])).toContain('원본 영상')
    expect(selectedBackground({ ...initialExport(defaults), background: 'source' }, song)).toBe('solid')
    expect(selectedBackground({ ...initialExport(defaults), background: 'source' }, { ...song, background: { filename: 'background.png', original_name: '사진.png' } })).toBe('image')
  })
})
