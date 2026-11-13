import { describe, expect, it, vi } from 'vitest'
import { ApiError, type Song } from '@/lib/api'
import { createAndMakeSong, defaultTitle, initialSetup, saveMakeSettings } from '@/features/songs/songSetup'

const song: Song = {
  id: '20261113-abcdef', title: '곡', added_at: '2026-11-13T00:00:00Z', unreadable: false,
  status: { separation: 'none', notes: 'none', alignment: 'none' }, has_lyrics: false, job: null,
  background: null,
  source: { filename: 'source.wav', original_name: 'source.wav', sha256: 'a'.repeat(64), size: 1 },
  make_settings: { model_id: 'htdemucs', pitch_extractor: 'fcpe', lyrics_lang: 'ja' },
  has_lyrics_extra: false, export_defaults: null, last_job: null
}

function mockApi() {
  const calls: string[] = []
  const withLyrics: Song = { ...song, has_lyrics: true, has_lyrics_extra: true, make_settings: { ...song.make_settings, lyrics_lang: 'ko' } }
  const configured: Song = { ...withLyrics, make_settings: { model_id: 'melband-roformer', pitch_extractor: 'rmvpe', lyrics_lang: 'ko' } }
  const api = {
    addSong: vi.fn(async () => { calls.push('add'); return song }),
    setLyrics: vi.fn(async () => { calls.push('lyrics'); return withLyrics }),
    deleteLyrics: vi.fn(async () => { calls.push('delete lyrics'); return song }),
    updateSong: vi.fn(async () => { calls.push('settings'); return configured }),
    makeSong: vi.fn(async () => { calls.push('make'); return { job_id: 'job-1' } })
  }
  return { api, calls, withLyrics, configured }
}

describe('곡 추가와 만들기 설정', () => {
  it('파일 이름을 기본 제목으로 사용하고 경로 구분자를 구별한다', () => {
    expect(defaultTitle('/tmp/음원.wav')).toBe('음원')
    expect(defaultTitle('C:\\음원\\이름.mp3')).toBe('이름')
    expect(defaultTitle('/tmp/.숨김')).toBe('.숨김')
    expect(initialSetup(null, '/tmp/음원.wav')).toMatchObject({ title: '음원', modelId: 'htdemucs', pitchExtractor: 'fcpe', lyricsLang: 'ja' })
  })
  it('제목, 가사, 설정을 차례로 저장하고 만들기를 시작한다', async () => {
    const { api, calls } = mockApi()
    const form = { ...initialSetup(null, '/tmp/source.wav'), title: ' 바꾼 제목 ', lyricsPath: '/tmp/lyrics.txt', lyricsExtraPath: '/tmp/extra.txt', lyricsLang: 'ko', modelId: 'melband-roformer', pitchExtractor: 'rmvpe' as const }
    const result = await createAndMakeSong(api, form)
    expect(calls).toEqual(['add', 'lyrics', 'settings', 'make'])
    expect(api.addSong).toHaveBeenCalledWith('/tmp/source.wav', '바꾼 제목')
    expect(api.setLyrics).toHaveBeenCalledWith(song.id, { lyrics_path: '/tmp/lyrics.txt', lyrics_extra_path: '/tmp/extra.txt', lyrics_lang: 'ko' })
    expect(api.updateSong).toHaveBeenCalledWith(song.id, { make_settings: { model_id: 'melband-roformer', pitch_extractor: 'rmvpe', lyrics_lang: 'ko' } })
    expect(result.error).toBeNull()
    expect(result.song.id).toBe(song.id)
  })
  it('기본 설정에서는 불필요한 가사와 설정 요청을 생략한다', async () => {
    const { api, calls } = mockApi()
    await createAndMakeSong(api, initialSetup(null, '/tmp/source.wav'))
    expect(calls).toEqual(['add', 'make'])
  })
  it('가사 저장이 실패해도 선택한 만들기 설정을 저장한다', async () => {
    const { api, calls } = mockApi()
    const configured = { ...song, make_settings: { ...song.make_settings, model_id: 'melband-roformer' } }
    api.setLyrics.mockRejectedValueOnce(new ApiError(400, '가사 오류'))
    api.updateSong.mockResolvedValueOnce(configured)
    const result = await createAndMakeSong(api, { ...initialSetup(null, '/tmp/source.wav'), lyricsPath: '/tmp/lyrics.txt', modelId: 'melband-roformer' })
    expect(calls).toEqual(['add'])
    expect(api.updateSong).toHaveBeenCalledWith(song.id, { make_settings: { model_id: 'melband-roformer', pitch_extractor: 'fcpe', lyrics_lang: 'ja' } })
    expect(result.song).toEqual(configured)
    expect(result.error).toContain('가사 저장에 실패')
    expect(result.error).not.toContain('설정 저장에 실패')
    expect(result.error).toContain('만들기는 시작하지 않았습니다')
    expect(api.makeSong).not.toHaveBeenCalled()
  })
  it('가사와 설정이 모두 실패하면 각각의 실패를 알린다', async () => {
    const { api } = mockApi()
    api.setLyrics.mockRejectedValueOnce(new ApiError(400, '가사 오류'))
    api.updateSong.mockRejectedValueOnce(new ApiError(400, '설정 오류'))
    const result = await createAndMakeSong(api, { ...initialSetup(null, '/tmp/source.wav'), lyricsPath: '/tmp/lyrics.txt', modelId: 'melband-roformer' })
    expect(result.error).toContain('가사 저장에 실패')
    expect(result.error).toContain('설정 저장에 실패')
    expect(result.error).toContain('가사 오류')
    expect(result.error).toContain('설정 오류')
    expect(api.makeSong).not.toHaveBeenCalled()
  })
  it.each([
    { failing: 'setLyrics' as const, stage: '가사 저장', expected: ['add'], form: { lyricsPath: '/tmp/lyrics.txt' } },
    { failing: 'updateSong' as const, stage: '만들기 설정 저장', expected: ['add'], form: { modelId: 'melband-roformer' } },
    { failing: 'makeSong' as const, stage: '만들기 시작', expected: ['add'], form: {} }
  ])('$stage 실패 때 만들어진 곡을 반환하고 만들기를 시작하지 않는다', async ({ failing, stage, expected, form: changes }) => {
    const { api, calls } = mockApi()
    api[failing].mockRejectedValueOnce(new ApiError(400, '확인이 필요합니다.'))
    const result = await createAndMakeSong(api, { ...initialSetup(null, '/tmp/source.wav'), ...changes })
    expect(calls).toEqual(expected)
    expect(result.song.id).toBe(song.id)
    expect(result.error).toContain('곡은 추가됐지만')
    expect(result.error).toContain(stage)
    expect(result.error).toContain('확인이 필요합니다.')
  })
  it('곡 자체를 추가하지 못하면 곡이 만들어졌다고 알리지 않는다', async () => {
    const { api } = mockApi()
    api.addSong.mockRejectedValueOnce(new ApiError(400, '음원을 찾을 수 없습니다.'))
    await expect(createAndMakeSong(api, initialSetup(null, '/tmp/source.wav'))).rejects.toThrow('음원을 찾을 수 없습니다.')
    expect(api.makeSong).not.toHaveBeenCalled()
  })
  it('가사가 저장된 뒤 설정에 실패하면 생성된 곡과 성공한 가사 상태를 반환한다', async () => {
    const { api, calls, withLyrics } = mockApi()
    api.updateSong.mockRejectedValueOnce(new ApiError(409, '설정을 저장하지 못했습니다.'))
    const result = await createAndMakeSong(api, { ...initialSetup(null, '/tmp/source.wav'), lyricsPath: '/tmp/lyrics.txt', lyricsLang: 'ko', modelId: 'melband-roformer' })
    expect(calls).toEqual(['add', 'lyrics'])
    expect(result.song).toEqual(withLyrics)
    expect(result.error).toContain('만들기 설정 저장')
    expect(api.makeSong).not.toHaveBeenCalled()
  })
  it('설정까지 저장한 뒤 만들기에 실패하면 해당 곡과 오류를 반환한다', async () => {
    const { api, calls, configured } = mockApi()
    api.makeSong.mockRejectedValueOnce(new ApiError(400, '모델을 확인해 주세요.'))
    const result = await createAndMakeSong(api, { ...initialSetup(null, '/tmp/source.wav'), lyricsPath: '/tmp/lyrics.txt', lyricsLang: 'ko', modelId: 'melband-roformer' })
    expect(calls).toEqual(['add', 'lyrics', 'settings'])
    expect(result.song).toEqual(configured)
    expect(result.error).toContain('만들기 시작')
    expect(result.error).toContain('모델을 확인해 주세요.')
  })
  it('편집 모드에서 가사와 바뀐 설정만 저장한다', async () => {
    const { api, calls, withLyrics, configured } = mockApi()
    const form = { ...initialSetup(song), lyricsPath: '/tmp/lyrics.txt', lyricsExtraPath: '/tmp/extra.txt', lyricsLang: 'ko', modelId: 'melband-roformer', pitchExtractor: 'rmvpe' as const }
    const result = await saveMakeSettings(api, song, form)
    expect(calls).toEqual(['lyrics', 'settings'])
    expect(api.updateSong).toHaveBeenCalledWith(song.id, { make_settings: { model_id: 'melband-roformer', pitch_extractor: 'rmvpe' } })
    expect(result).toEqual({ song: configured, error: null })
    expect(withLyrics.make_settings.lyrics_lang).toBe('ko')
    expect(api.makeSong).not.toHaveBeenCalled()
  })
  it('저장된 가사를 지우고, 변경이 없으면 요청하지 않는다', async () => {
    const { api, calls, withLyrics } = mockApi()
    expect(await saveMakeSettings(api, song, initialSetup(song))).toEqual({ song, error: null })
    expect(calls).toEqual([])
    const result = await saveMakeSettings(api, withLyrics, { ...initialSetup(withLyrics), removeLyrics: true, lyricsLang: 'ja' })
    expect(calls).toEqual(['delete lyrics'])
    expect(result.song).toEqual(song)
  })
  it('편집 중 가사 저장 후 설정 실패는 이미 저장된 가사를 반환한다', async () => {
    const { api, withLyrics } = mockApi()
    api.updateSong.mockRejectedValueOnce(new ApiError(409, '작업 중입니다.'))
    const result = await saveMakeSettings(api, song, { ...initialSetup(song), lyricsPath: '/tmp/lyrics.txt', lyricsLang: 'ko', modelId: 'melband-roformer' })
    expect(result.song).toEqual(withLyrics)
    expect(result.error).toContain('가사 변경은 저장됐지만')
    expect(result.error).toContain('작업 중입니다.')
  })
})
