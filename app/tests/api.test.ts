import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createApi, NetworkError } from '@/lib/api'

const api = createApi({ baseUrl: 'http://127.0.0.1:12345', token: 'secret-token' })
afterEach(() => vi.unstubAllGlobals())

describe('사이드카 API', () => {
  it('모든 요청에 인증을 넣고 SSE URL에는 토큰을 넣는다', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response('{"ok":true,"version":"0.1.0"}'))
    vi.stubGlobal('fetch', fetchMock)
    await api.health()
    await api.addSong('/tmp/input.wav')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const [, options] of fetchMock.mock.calls) {
      expect(options.headers.Authorization).toBe('Bearer secret-token')
    }
    expect(fetchMock.mock.calls[1][1].headers['Content-Type']).toBe('application/json')
    const url = new URL(api.eventsUrl('job id'))
    expect(url.pathname).toBe('/jobs/job%20id/events')
    expect(url.searchParams.get('token')).toBe('secret-token')
  })
  it('가사 파일은 경로만 보내 사이드카가 읽는다', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"text":"첫 줄"}'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api.readLyricsFile('/docs/가사.txt')).resolves.toEqual({ text: '첫 줄' })
    expect(fetchMock.mock.calls[0][0].pathname).toBe('/lyrics/read')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer secret-token' }, body: JSON.stringify({ path: '/docs/가사.txt' }) })
  })
  it('오류 응답의 상태와 메시지를 그대로 전달한다', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: '모델이 준비되지 않았습니다.' }), { status: 400 })))
    await expect(api.listModels()).rejects.toMatchObject({ name: 'ApiError', status: 400, message: '모델이 준비되지 않았습니다.' })
    await expect(api.listModels()).rejects.toBeInstanceOf(ApiError)
  })
  it('곡을 추가할 때 편집한 제목을 함께 보낸다', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    await api.addSong('/tmp/input.wav', '새 제목')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ source_path: '/tmp/input.wav', title: '새 제목' })
  })
  it('가사를 넣는 동안 먼저 할 곡 처리를 요청한다', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"job_id":"job-1"}', { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(api.prepareSong('20261113-abcdef')).resolves.toEqual({ job_id: 'job-1' })
    expect(fetchMock.mock.calls[0][0].pathname).toBe('/songs/20261113-abcdef/prepare')
    expect(fetchMock.mock.calls[0][1].method).toBe('POST')
  })
  it('여러 변형과 기본값을 내보내기 요청 본문으로 전송한다', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"job_id":"job-1"}', { status: 202 }))
    vi.stubGlobal('fetch', fetchMock)
    const body = { formats: ['mp3', 'mp4'] as ('mp3' | 'mp4')[], variants: [{ key: 0, gender: null }, { key: -1, gender: 'm2f' as const }], guide: true, guide_level_db: -6, tracks: ['vocals' as const], output_dir: '/tmp/out', resolution: '1280x720' as const, box_opacity: 60, visualizer_style: 'rpg' as const, orientation: 'portrait' as const }
    await expect(api.exportSong('20261113-abcdef', body)).resolves.toEqual({ job_id: 'job-1' })
    expect(fetchMock.mock.calls[0][0].pathname).toBe('/songs/20261113-abcdef/export')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(body)
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ seconds: 42 }), { status: 200 }))
    await expect(api.estimateExport('20261113-abcdef', body)).resolves.toEqual({ seconds: 42 })
    expect(fetchMock.mock.calls[1][0].pathname).toBe('/songs/20261113-abcdef/export/estimate')
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual(body)
  })
  it('네트워크 실패를 HTTP 오류와 구분한다', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')))
    await expect(api.health()).rejects.toBeInstanceOf(NetworkError)
  })
  it('화면 설정 부분 변경을 전송한다', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    await api.updateSong('20261113-abcdef', { export_defaults: { resolution: '1920x1080', box_opacity: 75 } })
    expect(fetchMock.mock.calls[0][0].pathname).toBe('/songs/20261113-abcdef')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ export_defaults: { resolution: '1920x1080', box_opacity: 75 } })
  })
})
