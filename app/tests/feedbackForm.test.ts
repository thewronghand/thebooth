import { expect, it } from 'vitest'
import { errorReport, reportText } from '@shared/errorReport'
import { feedbackUrl, MAX_FEEDBACK_URL } from '@shared/feedbackForm'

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

it('예외에 든 경로와 곡 제목은 주소에 들어가지 않는다', () => {
  const error = new Error('비밀 노래.mp3를 열지 못했습니다: /Users/hong/음악/비밀 노래.mp3')
  error.stack = `Error: ${error.message}\n    at open (/Users/hong/비밀 노래/index.js:3:1)`
  const url = decodeURIComponent(feedbackUrl({ ...base, errors: [reportText(errorReport('main', 'error', error))] }).replaceAll('+', ' '))
  expect(url).toContain('index.js:3 open')
  for (const hidden of ['비밀', '노래', '음악', 'hong', 'Users', '열지 못']) expect(url).not.toContain(hidden)
})
