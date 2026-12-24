import { expect, it } from 'vitest'
import { feedbackUrl, MAX_FEEDBACK_URL } from '@main/feedbackForm'

const base = { version: '1.2.3', os: 'macOS 26.5 · arm64' }
const field = (url: string, id: string) => new URL(url).searchParams.get(`entry.${id}`)

it('버전과 OS를 채우고, 오류가 없으면 종류는 비워 둔다', () => {
  const url = feedbackUrl({ ...base, errors: [] })
  expect(new URL(url).searchParams.get('usp')).toBe('pp_url')
  expect(field(url, '60616868')).toBe('1.2.3')
  expect(field(url, '1834811129')).toBe('macOS 26.5 · arm64')
  expect(field(url, '339924586')).toBeNull()
})

it('오류가 있으면 버그 제보로 두고 받은 순서대로 넣는다', () => {
  const url = feedbackUrl({ ...base, errors: ['최근 오류\n  a.ts:1', '이전 오류'] })
  expect(field(url, '339924586')).toBe('버그 제보')
  expect(field(url, '153848487')).toBe('최근 오류\n  a.ts:1\n\n이전 오류')
})

it('오류 정보가 길면 앞쪽부터 줄 단위로 넣어 주소 길이 제한을 지킨다', () => {
  const lines = Array.from({ length: 200 }, (_, index) => `  file.ts:${index} 함수`)
  const url = feedbackUrl({ ...base, errors: [lines.join('\n')] })
  expect(url.length).toBeLessThanOrEqual(MAX_FEEDBACK_URL)
  const kept = field(url, '153848487')!.split('\n')
  expect(kept.length).toBeGreaterThan(20)
  expect(kept).toEqual(lines.slice(0, kept.length))
})
