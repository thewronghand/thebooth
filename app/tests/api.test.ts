import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createApi, NetworkError } from '@/lib/api'

const api = createApi({ baseUrl: 'http://127.0.0.1:12345', token: 'secret-token' })
afterEach(() => vi.unstubAllGlobals())

describe('사이드카 API', () => {
  it('모든 요청에 인증을 넣고 SSE URL에는 토큰을 넣는다', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response('{"ok":true,"version":"0.1.0"}'))
    vi.stubGlobal('fetch', fetchMock)
    await api.health()
    await api.makeJob({ input_path: '/tmp/input', output_path: '/tmp/output' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const [, options] of fetchMock.mock.calls) {
      expect(options.headers.Authorization).toBe('Bearer secret-token')
    }
    expect(fetchMock.mock.calls[1][1].headers['Content-Type']).toBe('application/json')
    const url = new URL(api.eventsUrl('job id'))
    expect(url.pathname).toBe('/jobs/job%20id/events')
    expect(url.searchParams.get('token')).toBe('secret-token')
  })
  it('오류 응답의 상태와 메시지를 그대로 전달한다', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: '모델이 준비되지 않았습니다.' }), { status: 400 })))
    await expect(api.listModels()).rejects.toMatchObject({ name: 'ApiError', status: 400, message: '모델이 준비되지 않았습니다.' })
    await expect(api.listModels()).rejects.toBeInstanceOf(ApiError)
  })
  it('네트워크 실패를 HTTP 오류와 구분한다', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')))
    await expect(api.health()).rejects.toBeInstanceOf(NetworkError)
  })
})
