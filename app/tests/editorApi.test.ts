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

it('보컬 음표를 곡 아이디로 요청한다', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response('{"notes":[[1,1.5,60]]}'))
  vi.stubGlobal('fetch', fetchMock)
  expect(await api.getNotes('a/b')).toEqual({ notes: [[1, 1.5, 60]] })
  expect(fetchMock.mock.calls[0][0].pathname).toBe('/songs/a%2Fb/notes')
})

it('고친 음표와 자동 음정으로 되돌리기(null)를 같은 주소에 저장한다', async () => {
  const fetchMock = vi.fn().mockImplementation(async () => new Response('{"notes":[],"auto":[],"edited":false}'))
  vi.stubGlobal('fetch', fetchMock)
  await api.saveNotes('a/b', [[1, 1.5, 61]]); await api.saveNotes('a/b', null)
  expect(fetchMock.mock.calls.map(([url, init]) => [url.pathname, init.method, init.body])).toEqual([['/songs/a%2Fb/notes', 'PUT', '{"notes":[[1,1.5,61]]}'], ['/songs/a%2Fb/notes', 'PUT', '{"notes":null}']])
})

it('믹서 트랙 배율 헤더와 키 미리듣기 요청을 전송한다', async () => {
  const fetchMock = vi.fn().mockResolvedValueOnce(new Response(new Uint8Array([1]), { headers: { 'X-Thebooth-Gain': '1.75' } }))
    .mockResolvedValueOnce(new Response('{"reduction_db":-2.5}'))
    .mockResolvedValueOnce(new Response(new Uint8Array([2]), { headers: { 'X-Thebooth-Gain': '2.5', 'X-Thebooth-Reduction': '-0.8' } }))
  vi.stubGlobal('fetch', fetchMock)
  const track = await api.mixerTrack('song', 'vocals', 'subtract')
  expect(track.gain).toBe(1.75)
  expect(fetchMock.mock.calls[0][0].search).toBe('?kind=vocals&mr_method=subtract&scaled=true')
  expect(await api.previewPeak('song', 'subtract', true, -4)).toEqual({ reduction_db: -2.5 })
  expect(fetchMock.mock.calls[1][0].search).toBe('?mr_method=subtract&guide=true&guide_db=-4')
  const body = { semitones: 2, gender: 'm2f' as const, start: 9, duration: 20, mr_method: 'subtract' as const, guide: true, guide_db: -4 }
  expect(await api.previewKey('song', body)).toMatchObject({ gain: 2.5, reduction: -0.8 })
  expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual(body)
})

it('가이드가 꺼져 있으면 감소량 요청에 가이드 음량을 넣지 않는다', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response('{"reduction_db":0}'))
  vi.stubGlobal('fetch', fetchMock)
  await api.previewPeak('song', 'stems', false, -3)
  expect(fetchMock.mock.calls[0][0].search).toBe('?mr_method=stems&guide=false')
})
