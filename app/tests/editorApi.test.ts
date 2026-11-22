import { afterEach, expect, it, vi } from 'vitest'
import { createApi } from '@/lib/api'

const api = createApi({ baseUrl: 'http://127.0.0.1:12345', token: 'token' })
afterEach(() => vi.unstubAllGlobals())

it('일괄 타이밍과 구간 파형 요청을 전송하고 400의 블록 문제를 보존한다', async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(new Response('{"blocks":[],"problems":[]}'))
    .mockResolvedValueOnce(new Response('{"duration":10,"start":2,"end":3,"points":5,"values":[]}'))
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: '저장할 수 없습니다.', problems: [{ index: 1, level: 'error', code: 'invalid_timing', message: '2번째 블록을 확인해 주세요.' }] }), { status: 400 }))
  vi.stubGlobal('fetch', fetchMock)
  await api.saveTimingBlocks('song', [{ index: 0, span: [1, 2], chars: [[1, 2]] }, { index: 1 }])
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ blocks: [{ index: 0, span: [1, 2], chars: [[1, 2]] }, { index: 1 }] })
  await api.getWaveformRange('song', 2, 3, 5)
  expect(fetchMock.mock.calls[1][0].searchParams.toString()).toBe('start=2&end=3&points=5')
  await expect(api.saveTimingBlocks('song', [])).rejects.toMatchObject({ status: 400, problems: [{ index: 1, code: 'invalid_timing' }] })
})

it('편집기 타이밍을 조회한다', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response('{"blocks":[]}'))
  vi.stubGlobal('fetch', fetchMock)
  await api.getEditorTiming('song')
  expect(fetchMock.mock.calls[0][0].search).toBe('')
})

it('전체 파형을 캐시 기본 동작으로 요청한다', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response('{}'))
  vi.stubGlobal('fetch', fetchMock)
  await api.getWaveform('song', 10000)
  expect(fetchMock.mock.calls[0][0].search).toBe('?points=10000')
})
