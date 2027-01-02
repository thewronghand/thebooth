import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ExportForm } from '@/features/songs/ExportForm'
import { outputGroups } from '@/features/songs/songOutput'
import { exportProblem, exportRequest, initialExport, toggleFormat } from '@/features/songs/songLogic'
import type { ExportSettings, JobSnapshot, Model, Orientation, Song } from '@/lib/api'
import { exportDefaults, modelOf, screenText, songOf, songSource } from './fixtures'

const song: Song = songOf({
  id: '20261216-abcdef', title: '종이배', added_at: '2026-12-16T00:00:00Z', unreadable: false,
  status: { separation: 'ready', notes: 'ready', alignment: 'ready' }, has_lyrics: true, job: null, background: null,
  source: songSource({ filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 }),
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
})
const ffmpeg: Model = modelOf({ id: 'ffmpeg', arch: 'ffmpeg', purpose: 'tool', description: '', details: null, license: '', size: 1, installed: true, supported: true })
const form = (patch: Partial<ExportSettings>): ExportSettings => ({ ...initialExport(null), output_dir: '/tmp', ...patch })
const draw = (value: ExportSettings, models: Model[] = [ffmpeg], orientation: Orientation = 'landscape') => renderToStaticMarkup(<ExportForm orientation={orientation} song={song} models={models} busy={false} onPrepare={() => {}} onExport={() => {}} value={value} onChange={() => {}} />)

describe('내보내기의 폰용 연습 파일', () => {
  it('형식으로 고르고 끌 수 있고 요청에 그대로 담긴다', () => {
    expect(toggleFormat(['mp3'], 'boothplay', true)).toEqual(['mp3', 'boothplay'])
    expect(toggleFormat(['mp3', 'boothplay'], 'mp3', false)).toEqual(['boothplay'])
    expect(exportRequest(form({ formats: ['boothplay'] }), 'smooth', 'landscape').formats).toEqual(['boothplay'])
    expect(initialExport(exportDefaults({ formats: ['boothplay'] })).formats).toEqual(['boothplay'])
    expect(screenText(draw(form({ formats: ['mp3'] })))).toContain('폰용 연습 파일')
  })
  it('이것만 고르면 화면 설정을 쓰고 파일 이름에 키를 붙이지 않는다', () => {
    const only = draw(form({ formats: ['boothplay'] }))
    expect(only).not.toContain('<fieldset disabled="" aria-label="화면"')
    expect(only).not.toContain('id="export-file-suffix"')
    const withSound = draw(form({ formats: ['mp3'] }))
    expect(withSound).toContain('<fieldset disabled="" aria-label="화면"')
    expect(withSound).toContain('id="export-file-suffix"')
  })
  it('만들 파일 이름에 고른 소리를 붙여 보인다', () => {
    const suffix = (tracks: ExportSettings['tracks'], keys = 1) => draw(form({ formats: ['mp3'], tracks, variants: [{ key: 0, gender: null }, { key: 2, gender: null }].slice(0, keys) })).match(/id="export-file-suffix"[^>]*>([^<]*)</)?.[1]
    expect([suffix(['mr']), suffix(['vocals']), suffix(['mr', 'vocals']), suffix(['vocals'], 2)]).toEqual(['- 원키', '- 원키 보컬', '- 원키 보컬+MR', '- 원키 보컬 외 1개'])
  })
  it('예상 시간을 알리는 자리는 값이 없을 때도 있다', () => {
    expect(draw(form({ formats: ['mp3'] }))).toMatch(/<span role="status"[^>]*><\/span>/)
  })
  it('세로 영상만 만들면 파일 이름에 세로를 붙여 보인다', () => {
    const suffix = (formats: ExportSettings['formats']) => draw(form({ formats, tracks: ['vocals'] }), [ffmpeg], 'portrait').match(/id="export-file-suffix"[^>]*>([^<]*)</)?.[1]
    expect([suffix(['mp4']), suffix(['mp3', 'mp4'])]).toEqual(['- 원키 - 세로 보컬', '- 원키 보컬'])
  })
  it('쓸 수 없는 이유를 이 파일 이름으로 말한다', () => {
    const only = form({ formats: ['boothplay'] })
    expect(exportProblem(song, only, [ffmpeg])).toBeNull()
    expect(exportProblem(song, only, [])).toBe('폰용 연습 파일을 사용하려면 환경 설정에서 ffmpeg를 받아 주세요.')
    expect(exportProblem({ ...song, has_lyrics: false }, only, [ffmpeg])).toBe('폰용 연습 파일은 가사를 추가하고 만들기를 마쳐야 합니다.')
    expect(exportProblem({ ...song, has_lyrics: false }, { ...only, lyrics: false }, [ffmpeg])).toBeNull()
    expect(draw(form({ formats: ['mp3'] }), [])).toContain('폰용 연습 파일을 사용하려면')
  })
  it('끝난 뒤와 취소한 뒤 키 이름 대신 파일 종류로 묶는다', () => {
    const snapshot = { status: 'done', result: { variants: [{ label: '폰용 연습 파일', paths: { boothplay: '/o/종이배.boothplay' } }] } } as unknown as JobSnapshot
    expect(outputGroups(snapshot, [{ key: 0, gender: null }])).toEqual([{ label: '폰용 연습 파일', paths: ['/o/종이배.boothplay'] }])
    const cancelled = { status: 'cancelled', result: null, partial: { export_1_mp3: '/o/a.mp3', export_2_boothplay: '/o/a.boothplay' } } as unknown as JobSnapshot
    expect(outputGroups(cancelled, [{ key: 0, gender: null }])).toEqual([{ label: '원키', paths: ['/o/a.mp3'] }, { label: '폰용 연습 파일', paths: ['/o/a.boothplay'] }])
  })
})
