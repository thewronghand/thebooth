import { describe, expect, it } from 'vitest'
import type { ExportSettings, Model, Song, SongSummary, Variant } from '@/lib/api'
import { addVariant, boxEnabled, currentJobId, exportDisabledReason, exportProblem, exportRequest, initialExport, missingMakeModels, mp4Reason, previousRegularModel, removeVariant, songStatus, totalSemitones, variantLabel } from '@/features/songs/songLogic'
import { snapshot } from './fixtures'

const song: Song = {
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'none' }, has_lyrics: false, job: null,
  background: null,
  source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 },
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
}
const ffmpeg: Model = { id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', details: null, license: '', size: 1, installed: true, supported: true }

describe('곡 보관함 표시와 내보내기', () => {
  it('분리와 음표가 준비되면 정렬 전에도 내보내기를 열고 다른 작업은 기다린다', () => {
    for (const alignment of ['none', 'stale', 'ready'] as const) expect(exportDisabledReason({ ...song, has_lyrics: true, status: { ...song.status, alignment } })).toBeNull()
    expect(exportDisabledReason({ ...song, status: { ...song.status, notes: 'stale' } })).toContain('만들기')
    expect(exportDisabledReason({ ...song, job: { job_id: 'j', kind: 'make', status: 'running' } })).toContain('만드는 중')
    expect(exportDisabledReason({ ...song, job: { job_id: 'j', kind: 'export', status: 'running' } })).toBeNull()
    expect(exportDisabledReason({ ...song, job: { job_id: 'j', kind: 'proxy', status: 'running' } })).toBeNull()
  })
  it('없는 단계, 완료, 낡음과 진행 중 상태를 표시한다', () => {
    expect(songStatus({ ...song, unreadable: true }, null)).toBe('읽을 수 없는 곡')
    expect(songStatus({ ...song, status: { separation: 'none', notes: 'none', alignment: 'none' } }, null)).toBe('만들기 전')
    expect(songStatus(song, null)).toBe('만들기 완료')
    expect(songStatus({ ...song, status: { ...song.status, notes: 'stale' } }, null)).toBe('다시 만들기 필요')
    const working: SongSummary = { ...song, job: { job_id: 'job-1', kind: 'make', status: 'queued' } }
    expect(songStatus(working, null)).toBe('대기 중')
    expect(songStatus({ ...working, job: { job_id: 'job-1', kind: 'make', status: 'running' } }, null)).toBe('만드는 중')
    expect(songStatus(working, snapshot({ status: 'running', progress: 0.4 }))).toBe('만드는 중 40%')
    expect(songStatus({ ...working, job: { job_id: 'job-1', kind: 'export', status: 'running' } }, snapshot({ kind: 'export', status: 'running', progress: 0.5 }))).toBe('내보내는 중 50%')
  })
  it('키 칩의 중복, 개수와 최종 반음을 검사한다', () => {
    const origin: Variant[] = [{ key: 0, gender: null }]
    expect(addVariant(origin, { key: 0, gender: null }).error).toContain('이미')
    expect(addVariant(origin, { key: 8, gender: 'm2f' }).error).toContain('최종 반음')
    const added = addVariant(origin, { key: -1, gender: 'm2f' })
    expect(added.variants).toHaveLength(2)
    expect(totalSemitones(added.variants[1])).toBe(4)
    expect(variantLabel(added.variants[1])).toBe('남→여 +5 키 -1')
    expect(removeVariant(added.variants, added.variants[1])).toEqual(origin)
    const twelve = Array.from({ length: 12 }, (_, key) => ({ key: key - 6, gender: null }))
    expect(addVariant(twelve, { key: 8, gender: null }).error).toContain('12개')
  })
  it('지난 내보내기 설정을 복사해 요청 본문으로 만든다', () => {
    const defaults: ExportSettings = { formats: ['mp3', 'mp4'], variants: [{ key: 2, gender: 'f2m' }], guide: true, guide_level_db: -8, mr_method: 'subtract', save_vocals: true, output_dir: '/tmp/out', resolution: '1920x1080', box: false, box_opacity: 70 }
    const form = initialExport(defaults)
    expect(exportRequest(form)).toEqual(defaults)
    form.variants[0].key = 1
    expect(defaults.variants[0].key).toBe(2)
    expect(initialExport(null)).toMatchObject({ formats: ['mp3'], variants: [{ key: 0, gender: null }], output_dir: '' })
    expect(exportProblem(song, initialExport(null), [ffmpeg])).toContain('저장 폴더')
  })
  it('자동 박스는 배경 유무를 따르고 명시적 선택은 유지한다', () => {
    const form = initialExport(null)
    expect(form).toMatchObject({ resolution: '1280x720', box: null, box_opacity: 60 })
    expect(boxEnabled(form, false)).toBe(false)
    expect(boxEnabled(form, true)).toBe(true)
    expect(exportRequest(form)).not.toHaveProperty('box')
    expect(boxEnabled({ ...form, box: false }, true)).toBe(false)
    expect(boxEnabled({ ...form, box: true }, false)).toBe(true)
    expect(exportRequest({ ...form, box: true, resolution: '1920x1080', box_opacity: 75 })).toMatchObject({ box: true, resolution: '1920x1080', box_opacity: 75 })
  })
  it('MP4에 가사, 정렬과 설치된 ffmpeg를 요구한다', () => {
    expect(mp4Reason(song, [ffmpeg])).toContain('가사')
    const aligned = { ...song, has_lyrics: true, status: { ...song.status, alignment: 'ready' as const } }
    expect(mp4Reason(aligned, [])).toContain('ffmpeg')
    expect(mp4Reason(aligned, [{ ...ffmpeg, supported: false }])).toContain('ffmpeg')
    expect(mp4Reason(aligned, [ffmpeg])).toBeNull()
  })
  it('정렬이 낡아도 MP3는 가능하고 MP4만 비활성화한다', () => {
    const stale = { ...song, has_lyrics: true, status: { ...song.status, alignment: 'stale' as const, notes: 'stale' as const } }
    const mp3 = { ...initialExport(null), output_dir: '/tmp/out' }
    expect(exportProblem(stale, mp3, [ffmpeg])).toBeNull()
    expect(exportProblem(stale, { ...mp3, guide: true }, [ffmpeg])).toContain('음표')
    const mp4 = { ...mp3, formats: ['mp3', 'mp4'] as ('mp3' | 'mp4')[] }
    expect(exportProblem(stale, mp4, [ffmpeg])).toContain('가사')
    expect(exportProblem(stale, { ...mp4, lyrics: false }, [ffmpeg])).toBeNull()
    expect(exportProblem({ ...stale, status: { ...stale.status, separation: 'stale' } }, mp3, [ffmpeg])).toContain('분리')
  })
  it('다시 실행할 단계에 필요한 모델만 요구한다', () => {
    const alignment = { ...song, has_lyrics: true, status: { ...song.status, alignment: 'stale' as const } }
    const whisper = { ...ffmpeg, id: 'whisper-large-v3' }
    expect(missingMakeModels(alignment, [])).toBe(true)
    expect(missingMakeModels(alignment, [whisper])).toBe(false)
    expect(missingMakeModels({ ...alignment, status: { ...alignment.status, separation: 'stale' } }, [whisper])).toBe(true)
  })
  it('곡으로 돌아오면 실행 중 또는 마지막 작업을 다시 선택한다', () => {
    expect(currentJobId({ ...song, job: { job_id: 'active', kind: 'make', status: 'running' } }, null)).toBe('active')
    expect(currentJobId({ ...song, job: { job_id: 'active', kind: 'make', status: 'running' } }, 'old')).toBe('active')
    expect(currentJobId({ ...song, last_job: snapshot({ id: 'finished', status: 'failed' }) }, null)).toBe('finished')
    expect(currentJobId(song, 'new')).toBe('new')
  })
  it('모델 목록에서 가라오케를 선택해도 전환 전 모델을 기억한다', () => {
    const karaoke = 'melband-roformer-karaoke'
    expect(previousRegularModel('htdemucs', karaoke, 'htdemucs')).toBe('htdemucs')
    expect(previousRegularModel(karaoke, karaoke, 'melband-roformer')).toBe('melband-roformer')
    expect(previousRegularModel('htdemucs', 'melband-roformer', 'htdemucs')).toBe('melband-roformer')
  })
})
