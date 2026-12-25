import { afterEach, expect, it, vi } from 'vitest'
import { createApi } from '@/lib/api'

afterEach(() => vi.unstubAllGlobals())

it('글꼴에 헤더 토큰을 보내고 미리보기 400의 블록 문제를 보존한다', async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ default_font: 'Korean', fonts: [{ key: 'kr', family: 'Korean' }] })))
    .mockResolvedValueOnce(new Response(Uint8Array.of(1, 2, 3)))
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: '배치 불가', problems: [{ index: 2, level: 'error', code: 'unplaceable', message: '문제' }] }), { status: 400 }))
  vi.stubGlobal('fetch', fetchMock)
  const api = createApi({ baseUrl: 'http://127.0.0.1:12345', token: 'secret' })
  expect((await api.getFonts()).default_font).toBe('Korean')
  expect(await api.getFont('kr')).toEqual(Uint8Array.of(1, 2, 3))
  expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer secret')
  await expect(api.previewSubtitles('song', { resolution: '1280x720', box: true, box_opacity: 60, draft: [{ index: 2 }], visualizer_style: 'rpg' })).rejects.toMatchObject({ status: 400, problems: [{ index: 2, code: 'unplaceable' }] })
  expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toMatchObject({ draft: [{ index: 2 }], visualizer_style: 'rpg' })
})
