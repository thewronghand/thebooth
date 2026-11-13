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
  return {
    addSong: vi.fn(async () => song),
    updateSong: vi.fn(async () => ({ ...song, make_settings: { ...song.make_settings, model_id: 'melband-roformer' } })),
    makeSong: vi.fn(async () => ({ job_id: 'job-1' }))
  }
}

describe('곡 추가와 만들기 설정', () => {
  it('파일 이름을 기본 제목으로 사용한다', () => {
    expect(defaultTitle('/tmp/음원.wav')).toBe('음원')
    expect(defaultTitle('C:\\음원\\이름.mp3')).toBe('이름')
    expect(initialSetup(null, '/tmp/음원.wav')).toMatchObject({ title: '음원', modelId: 'htdemucs', pitchExtractor: 'fcpe' })
  })
  it('곡과 바뀐 설정을 저장한 후 만들기를 시작한다', async () => {
    const api = mockApi()
    const result = await createAndMakeSong(api, { ...initialSetup(null, '/tmp/source.wav'), title: ' 제목 ', modelId: 'melband-roformer' })
    expect(api.addSong).toHaveBeenCalledWith('/tmp/source.wav', '제목')
    expect(api.updateSong).toHaveBeenCalledWith(song.id, { make_settings: { model_id: 'melband-roformer' } })
    expect(api.makeSong).toHaveBeenCalledWith(song.id)
    expect(result.error).toBeNull()
  })
  it('기본 설정에서는 불필요한 설정 요청을 생략한다', async () => {
    const api = mockApi()
    await createAndMakeSong(api, initialSetup(null, '/tmp/source.wav'))
    expect(api.updateSong).not.toHaveBeenCalled()
    expect(api.makeSong).toHaveBeenCalledOnce()
  })
  it('설정 저장에 실패하면 만든 곡을 돌려주고 작업을 시작하지 않는다', async () => {
    const api = mockApi()
    api.updateSong.mockRejectedValueOnce(new ApiError(400, '설정 오류'))
    const result = await createAndMakeSong(api, { ...initialSetup(null, '/tmp/source.wav'), modelId: 'melband-roformer' })
    expect(result.song).toEqual(song)
    expect(result.error).toContain('설정 오류')
    expect(api.makeSong).not.toHaveBeenCalled()
  })
  it('만들기 실패를 알리고 추가된 곡을 유지한다', async () => {
    const api = mockApi()
    api.makeSong.mockRejectedValueOnce(new ApiError(400, '모델 확인'))
    const result = await createAndMakeSong(api, initialSetup(null, '/tmp/source.wav'))
    expect(result.song).toEqual(song)
    expect(result.error).toContain('모델 확인')
  })
  it('기존 곡의 언어는 가사 탭에서 관리하므로 설정 변경에 포함하지 않는다', async () => {
    const api = mockApi()
    const korean = { ...song, make_settings: { ...song.make_settings, lyrics_lang: 'ko' } }
    await saveMakeSettings(api, korean, { ...initialSetup(korean), modelId: 'melband-roformer' })
    expect(api.updateSong).toHaveBeenCalledWith(song.id, { make_settings: { model_id: 'melband-roformer' } })
  })
})
