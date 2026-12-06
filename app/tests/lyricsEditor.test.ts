import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApi, type ParsedLyrics } from '@/lib/api'
import { moveBoundary } from '@/features/editor/timelineLogic'
import { initialChoices, saveBody, toggleRuby } from '@/features/songs/lyricsEditorLogic'

const parsed: ParsedLyrics = {
  removed_sections: 1, removed_notes: 1, format: 'three_line', ruby: true,
  blocks: [{ number: 1, original: '星ほしが', pronunciation: '호시가', translation: null, error: null,
    ruby: [{ kanji_start: 0, kanji_end: 1, start: 1, end: 4, candidates: [0, 1, 2, 3], selected: 2, uncertain: true, reading: 2 }], syllables: 3, pronunciation_syllables: 3 }]
}

const chars = [
  { text: '星', start: 1, end: 1.4 }, { text: 'が', start: 1.4, end: 1.8 }
]

afterEach(() => vi.unstubAllGlobals())

describe('가사 편집 단계', () => {
  it('불확실한 추정도 확정 표시 없이 선택값으로 시작하고, 누르면 경계만 바꾼다', () => {
    const [choice] = initialChoices(parsed)
    expect(choice).toEqual({ selected: [2] })
    expect(toggleRuby(choice, 0, 1)).toEqual({ selected: [1] })
    expect(toggleRuby(choice, 0, 2)).toEqual({ selected: [3] })
  })
  it('저장된 경계는 복원하고 범위가 틀린 값은 추정으로 되돌린다', () => {
    expect(initialChoices(parsed, { text: '', language: 'ja', ruby: true, format: 'auto', blocks: [{ ruby: [1] }] })[0]).toEqual({ selected: [1] })
    expect(initialChoices(parsed, { text: '', language: 'ja', ruby: true, format: 'auto', blocks: [{ ruby: [10] }] })[0]).toEqual({ selected: [2] })
  })
  it('예전 저장 형식(버전 1, 블록별 ruby 배열)을 그대로 읽는다', () => {
    // 확정 여부는 예전에도 저장하지 않았다 — 블록별 고른 경계만 있으므로 읽기 형식은 바뀌지 않는다
    const legacy = { version: 1, text: '星ほしが\n호시가', language: 'ja', ruby: true, format: 'three_line' as const, blocks: [{ ruby: [3] }] }
    expect(initialChoices(parsed, legacy)).toEqual([{ selected: [3] }])
    expect(saveBody(legacy.text, legacy.language, initialChoices(parsed, legacy), legacy.ruby, legacy.format)).toEqual({ text: legacy.text, language: 'ja', ruby: true, format: 'three_line', blocks: [{ ruby: [3] }] })
  })
  it('선택한 경계를 저장 요청의 블록별 ruby 배열로 보낸다', async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchSpy)
    const api = createApi({ baseUrl: 'http://127.0.0.1:1234', token: 'token' })
    await api.parseLyrics('星ほしが\n호시가', 'ja', true, 'three_line')
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toEqual({ text: '星ほしが\n호시가', language: 'ja', ruby: true, format: 'three_line' })
    const body = saveBody('星ほしが\n호시가', 'ja', [toggleRuby(initialChoices(parsed)[0], 0, 2)], true, 'three_line')
    await api.saveLyricsEditor('20261113-abcdef', body)
    expect(JSON.parse(String(fetchSpy.mock.calls[1][1]?.body))).toEqual({ text: '星ほしが\n호시가', language: 'ja', ruby: true, format: 'three_line', blocks: [{ ruby: [3] }] })
  })
})

describe('타이밍 경계 조정', () => {
  it('맞닿은 경계를 함께 이동하고 양쪽 20ms를 보장한다', () => {
    const moved = moveBoundary(chars, 0, 'end', 1.55, 0.5, 2)
    expect(moved[0].end).toBe(1.55)
    expect(moved[1].start).toBe(1.55)
    const clamped = moveBoundary(chars, 0, 'end', 5, 0.5, 2)
    expect(clamped[0].end).toBeCloseTo(1.78)
    expect(clamped[1].start).toBeCloseTo(1.78)
  })
  it('떨어진 경계는 겹침과 표시 범위를 막고 방향키 이동량을 적용한다', () => {
    const gap = [{ ...chars[0], end: 1.3 }, chars[1]]
    expect(moveBoundary(gap, 0, 'start', -3, 0.5, 2)[0].start).toBe(0.5)
    expect(moveBoundary(gap, 0, 'end', 1.35, 0.5, 2)[0].end).toBe(1.35)
    expect(moveBoundary(gap, 0, 'end', 3, 0.5, 2)[0].end).toBe(1.4)
    expect(moveBoundary(gap, 1, 'end', chars[1].end + 0.01, 0.5, 2)[1].end).toBeCloseTo(1.81)
  })
})
